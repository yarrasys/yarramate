import type React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import cytoscape from 'cytoscape'
import type { Core, CollectionReturnValue, EdgeSingular, ElementDefinition, NodeCollection, NodeSingular } from 'cytoscape'
import { spansNesting } from '../nesting-span.js'
import { canvasSceneInput, drawnCanvasEdges, resolveCanvasScene } from '../canvas-scene.js'
import type {
  CanvasGraph,
  CanvasNode,
  CanvasEdge,
} from '../graph-projection.js'
import { DEFAULT_NESTING, type NestingKind } from '../nesting.js'
import {
  nestingTree,
  type FoldMembership,
  type FoldTree,
} from '../fold-tree.js'
import { DEFAULT_DIRECTION, type LayoutDirection } from '../layout-direction.js'
import { DEFAULT_LAYOUT, routesEdges, type LayoutMode } from '../layout-mode.js'
import { DEFAULT_STYLE_PRESET, presetBlocks, stylePresetOf, type StylePresetId } from './style-presets.js'
import type {
  VisualLayoutPositions,
  VisualLayoutRoutes,
} from '../adapters/visual/protocol-contract.js'
import {
  EVIDENCE_BADGE_URI,
  LIFECYCLE_BADGE_URI,
  foldChipUri,
  isLifecycleStatus,
  openQuestionsBadgeUri,
  ownerBadgeUri,
  ownerInitialsOf,
} from './badges.js'
import { ICON_SIZE, kindIconUriOf } from './kind-icons.js'
import { KIND_MIME } from './kind-palette.js'
// The one substring judgement the canvas pass, the shell's empty-state
// honesty, and the rail's tree filter share, so what hides and what is
// reported can never drift (#307, #317).
import { subjectMatchesQuickFilter } from '../subject-filter.js'
import { ASPECT_SHAPES, LAYER_COLORS, RELATIONSHIP_NOTATION } from '../notation/archimate.js'
import {
  CONTAINER_PADDING,
  EDGE_LABEL_FONT_SIZE,
  EDGE_LABEL_MAX_TEXT_WIDTH,
  buildElkGraph,
  edgeLabelText,
  layoutWithElk,
  readElkLayout,
  type EdgeLabelData,
} from './elk-layout.js'
import {
  viewsThatLeft,
  type Arrangements,
  type BoxInfo,
  type Folds,
  type Picture,
} from './arrangements.js'
import { UNPLACED, UNPLACED_OPACITY, mergePlaces, parkedAt, withPlaces, type Parkable, type Places } from './places.js'
import {
  applyEdgeRoutes,
  applySavedRoutes,
  buildRouteMap,
  clearEdgeRoutes,
  placedByElk,
  registerRouteInvalidation,
} from './edge-routes.js'

// Paint withheld for an incoming view, not a box whose place is unknown (#727).
const PICTURE_WAITING = 'picture-waiting'

// Re-exported so `badges.test.ts` (and any other existing consumer of this
// module's `LAYER_COLORS`) keeps working - the palette itself now lives in
// `src/notation/archimate.ts`, the single source of truth shared with any
// future standalone notation consumer.
export { LAYER_COLORS }

// Base node fill/border, used when a node has no `layer` attribute at all
// (falls through every `node[layer = "…"]` rule below) and reused as the
// passive-structure gradient's two stop colors further down. `physical` and
// `composite` resolve through `LAYER_COLORS` to these same values now, not
// through this fallback - they carry an explicit neutral row of their own.
const DEFAULT_FILL = '#F0F0F0'
const DEFAULT_BORDER = '#999999'

// `width: 'label'` / `height: 'label'` are deprecated in cytoscape.js (and, at this
// graph's scale with wrapped text, crash inside cytoscape's style-hint pool during
// `elements().remove()`). Every node gets the same fixed box regardless of label
// length - wrapped text that doesn't fit the box simply overflows it, the standard
// tradeoff diagram tools make for uniform node sizing.
const NODE_WIDTH = 170
const NODE_HEIGHT = 50
const LABEL_MAX_TEXT_WIDTH = 150

// Cytoscape's `text-wrap: 'wrap'` only breaks lines on whitespace (or an
// explicit zero-width space - `separatorRegex` in cytoscape's own text-layout
// code matches `[\s\u200b]+`). Identifiers with no whitespace - repo-relative
// file paths, dotted schema names, hyphenated ids - have no break opportunity
// at all, so instead of wrapping at `text-max-width` they render as one
// unbroken line that overflows the fixed node box into neighboring nodes.
// Inserting a zero-width space after each path/word separator gives the wrap
// engine somewhere to break without changing a single visible character, so
// it stays a rendering-only concern - the underlying `label`/`name` used for
// quick-filter substring matching is never touched.
const WRAP_POINT = '\u200b'
function withWrapPoints(text: string): string {
  return text.replace(/([/._-])/g, `$1${WRAP_POINT}`)
}

// The padding every layout fits with, and the padding a resize-driven refit
// reframes with, so the two land on the same framing.
const FIT_PADDING = 20

// One press of the on-canvas zoom buttons (#308). Wheel zoom stands at
// `wheelSensitivity: 0.1` - roughly ten notches per usual step, and the only
// zoom the canvas offered at all, so a mouse-only reviewer over a
// register-scale fit (zoom ~0.10) had no discoverable way in. A button press
// is a deliberate act, so it takes a full step. The clamp only stops runaway
// repeat-presses: 0.02 still frames a graph far larger than any field model,
// and 10 is past any label-reading close-up.
const BUTTON_ZOOM_STEP = 1.25
const MIN_BUTTON_ZOOM = 0.02
const MAX_BUTTON_ZOOM = 10

// The zoom one button press lands on. Exported so the step and its clamp are
// facts a test can state without a viewport to press against.
export function steppedZoom(current: number, direction: 1 | -1): number {
  const level =
    direction === 1 ? current * BUTTON_ZOOM_STEP : current / BUTTON_ZOOM_STEP
  return Math.min(MAX_BUTTON_ZOOM, Math.max(MIN_BUTTON_ZOOM, level))
}

// Badge layer geometry: cytoscape has no single "layer" style value - each
// `background-*` property below takes its own same-length array, and index
// `i` across all of them describes one badge. `badgeLayersFor` is the one
// place that decides which badges exist and in what order, so the seven
// mapper functions in the `node` rule below can never disagree on length.
interface BadgeLayer {
  readonly image: string
  readonly positionX: string
  readonly positionY: string
  readonly size: number
}

// One node's seven badge style values, pre-split into the parallel arrays
// cytoscape wants. Held together so the seven mappers can never disagree on
// length even though each is asked for its own property separately.
interface BadgeStyleArrays {
  readonly images: string[]
  readonly positionsX: string[]
  readonly positionsY: string[]
  readonly sizes: number[]
  readonly containments: 'over'[]
  readonly clips: 'none'[]
}

const BADGE_SIZE = 12
// Kind icon top-left, lifecycle top-right, evidence
// bottom-left, ownership bottom-right - each corner gets at most one image on
// it, so none ever overlap on a single node. The open-questions chip (#292)
// also lives bottom-right but inset from the corner, and steps aside when
// the ownership chip is drawn. Plan Task 10 named the top-right slot for
// the icon, but Task 5 had already spent that corner on the lifecycle chip
// (on by default), so the icon takes the one free corner rather than stacking.
// Each layer is gated by its own presentation flag *and* the data it needs, so
// `showEvidence: true` on a concept with no attestations draws nothing - the
// same binary presence/absence rule `applyFilter` uses for hide/show, never a
// dimmed "maybe" state. Ownership requires both owner (non-null) and derived
// ownerInitials (non-null), since ownerInitialsOf filters out malformed local
// ids that leave no words (e.g., "###" or a bare document prefix). The kind
// icon draws for any kind the catalogue maps - an unmapped kind leaves the
// slot empty.
function badgeLayersFor(
  ele: NodeSingular,
  showLifecycle: boolean,
  showEvidence: boolean,
  showOwnership: boolean,
  showNudges: boolean,
  glyphInk?: string,
): BadgeLayer[] {
  const layers: BadgeLayer[] = []
  // Label first, then the core kind it descends from - the same two-step
  // the palette takes. A profile-declared kind is named by its author and
  // drawn as what it IS. The stroke is the style's: a dark ground asks for a
  // light glyph (ADR 0148).
  const icon =
    kindIconUriOf(String(ele.data('kindLabel')), glyphInk) ??
    kindIconUriOf(String(ele.data('coreKindLabel')), glyphInk)
  if (icon !== null) {
    layers.push({ image: icon, positionX: '0%', positionY: '0%', size: ICON_SIZE })
  }
  const status: unknown = ele.data('status')
  if (showLifecycle && isLifecycleStatus(status)) {
    layers.push({
      image: LIFECYCLE_BADGE_URI[status],
      positionX: '100%',
      positionY: '0%',
      size: BADGE_SIZE,
    })
  }
  if (showEvidence && ele.data('hasAttestations') === true) {
    layers.push({
      image: EVIDENCE_BADGE_URI,
      positionX: '0%',
      positionY: '100%',
      size: BADGE_SIZE,
    })
  }
  const owner = ele.data('owner')
  const ownerInitials = ele.data('ownerInitials')
  const ownershipDrawn =
    showOwnership && owner !== null && ownerInitials !== null
  if (ownershipDrawn) {
    layers.push({
      image: ownerBadgeUri(owner, ownerInitials),
      positionX: '100%',
      positionY: '100%',
      size: BADGE_SIZE,
    })
  }
  // Bottom-right, inset from the corner (percent positioning: 96%/88% is a
  // ~6px pad on the default node size). The ownership chip owns the corner
  // itself, so when it is drawn the count chip steps left to sit beside it
  // rather than under it. Gated on count > 0 - a bare node is how "nothing
  // open" is drawn, never a zero chip (#292).
  const openQuestions: unknown = ele.data('openQuestions')
  if (
    showNudges &&
    typeof openQuestions === 'number' &&
    openQuestions > 0
  ) {
    layers.push({
      image: openQuestionsBadgeUri(openQuestions, ele.data('nextQuestion') === true),
      positionX: ownershipDrawn ? '84%' : '96%',
      positionY: ownershipDrawn ? '100%' : '88%',
      size: BADGE_SIZE,
    })
  }
  return layers
}

// Build the cytoscape stylesheet with base node style, layer-specific overrides,
// edge style, and selected-state highlight class.
// Stylesheet entries match StylesheetStyle shape (selector + style properties)
// `showLifecycle`/`showEvidence`/`showOwnership` are parameters, not module
// state, so the mount effect that builds a fresh cytoscape instance and a
// future toggle effect (Task 7 wires the checkboxes to `GraphCanvasProps`)
// both call this with whatever is current instead of racing a shared mutable
// stylesheet.
/**
 * The closed mark vocabulary a host may hand the mounted viewer (#314,
 * ADR 0119). Three marks, because three is what comparison against another
 * model needs and a fourth waits for the demand that names it. What a mark
 * MEANS - added relative to what, changed since when - lives entirely on the
 * host's side of the seam: this canvas renders marks, it never diffs.
 */
export type DecorationMark = 'added' | 'removed' | 'changed'

/**
 * Subject id (concepts and relationships alike) to mark. The whole map is the
 * unit of exchange: each hand-over REPLACES the previous marks wholesale,
 * never merges into them, and an id the current model does not name marks
 * nothing, silently - the host may be describing subjects this model has not
 * gained (or has already lost).
 */
export type DecorationMap = Readonly<Record<string, DecorationMark>>

const DECORATION_MARKS: readonly DecorationMark[] = [
  'added',
  'removed',
  'changed',
]

const decorationClass = (mark: DecorationMark): string => `deco-${mark}`

const ALL_DECORATION_CLASSES = DECORATION_MARKS.map(decorationClass).join(' ')

// The decoration lane's colours (#314, ADR 0119), restated from styles.css as
// hex because cytoscape styles are not CSS and cannot read tokens - the same
// restatement the fault rule makes of the failure red. Never that red: faults
// own it (ADR 0102), and a comparison mark that borrowed it would report a
// difference as a defect.
const DECORATION_COLORS: Readonly<Record<DecorationMark, string>> = {
  /** `--eucalyptus`: present in this model, not in the host's other one. */
  added: '#416F65',
  /** `--quiet` (its oklab color-mix resolved): an outline of an absence. */
  removed: '#677074',
  /** `--ochre`: the same subject, not the same content. */
  changed: '#8C4D18',
}

/**
 * Marks every subject the host's decoration map names, the exact class
 * mechanism faults use: previous `deco-*` classes come off every element
 * first (replacement is wholesale, the map is the unit), then each id that
 * names a drawn node or edge gains its mark's class. Unknown ids are
 * silently inert. The `faulted` class is never touched here, and the
 * stylesheet orders the fault rule after the decoration rules, so a subject
 * both decorated and refused reads as refused.
 */
export function applyDecorations(cy: Core, decorations: DecorationMap): void {
  cy.elements().removeClass(ALL_DECORATION_CLASSES)
  for (const [id, mark] of Object.entries(decorations)) {
    const element = cy.getElementById(id)
    if (element.nonempty()) element.addClass(decorationClass(mark))
  }
}

export function buildStylesheet(
  showLifecycle: boolean,
  showEvidence: boolean,
  showOwnership: boolean,
  showNudges: boolean,
  showKindLabels: boolean = true,
  layout: LayoutMode = DEFAULT_LAYOUT,
  stylePreset: StylePresetId = DEFAULT_STYLE_PRESET,
): cytoscape.StylesheetJsonBlock[] {
  const glyphInk = stylePresetOf(stylePreset).glyph
  // What an edge says is decided in one place (ADR 0147): the relationship's
  // name, or its reading in this layout's voice - "serves" in a layout that
  // draws the server above, "served by" in one that draws it below - or
  // nothing when kind labels are off. A mapper, so a toggle repaints in place.
  const edgeText = (edge: EdgeSingular): string =>
    withWrapPoints(edgeLabelText(edge.data() as EdgeLabelData, layout, showKindLabels))
  // Cytoscape re-evaluates every mapper on each style recalculation - a single
  // selection change re-runs all seven over every node - and rebuilding the
  // percent-encoded SVG payloads that often is pure waste. Which images a node
  // gets is a pure function of five data fields (the three toggles are fixed
  // for this stylesheet's lifetime), so keying on those
  // per recalculation into one per distinct badge combination on the graph.
  // Cytoscape only reads these arrays, so nodes sharing a combination share
  // one set.
  const badgeStyleCache = new Map<string, BadgeStyleArrays>()
  const badgeStyleFor = (ele: NodeSingular): BadgeStyleArrays => {
    const key =
      `${String(ele.data('status'))}\u0000${String(ele.data('hasAttestations'))}` +
      `\u0000${String(ele.data('owner'))}\u0000${String(ele.data('ownerInitials'))}` +
      `\u0000${String(ele.data('kindLabel'))}\u0000${String(ele.data('openQuestions'))}`
    const cached = badgeStyleCache.get(key)
    if (cached !== undefined) return cached
    const layers = badgeLayersFor(ele, showLifecycle, showEvidence, showOwnership, showNudges, glyphInk)
    const built: BadgeStyleArrays = {
      images: layers.map((layer) => layer.image),
      positionsX: layers.map((layer) => layer.positionX),
      positionsY: layers.map((layer) => layer.positionY),
      sizes: layers.map((layer) => layer.size),
      containments: layers.map((): 'over' => 'over'),
      clips: layers.map((): 'none' => 'none'),
    }
    badgeStyleCache.set(key, built)
    return built
  }

  const baseStylesheet: cytoscape.StylesheetJsonBlock[] = [
    {
      selector: 'node',
      style: {
        'background-color': DEFAULT_FILL,
        'border-color': DEFAULT_BORDER,
        'border-width': 2,
        shape: 'roundrectangle',
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        padding: '8px',
        label: 'data(wrapLabel)',
        'font-size': 12,
        'text-wrap': 'wrap',
        'text-max-width': `${LABEL_MAX_TEXT_WIDTH}px`,
        'text-halign': 'center',
        'text-valign': 'center',
        color: '#333333',
      },
    },
    {
      // Multi-value `background-image` family (verified present on the
      // installed cytoscape version): each property is a same-length array,
      // one entry per badge, composited over the shape fill rather than
      // clipped to it (`containment: 'over'`, `clip: 'none'`) so a badge can
      // sit right on a node's corner instead of being cropped by its border.
      selector: 'node',
      style: {
        'background-image': (ele: NodeSingular) => badgeStyleFor(ele).images,
        'background-position-x': (ele: NodeSingular) => badgeStyleFor(ele).positionsX,
        'background-position-y': (ele: NodeSingular) => badgeStyleFor(ele).positionsY,
        'background-width': (ele: NodeSingular) => badgeStyleFor(ele).sizes,
        'background-height': (ele: NodeSingular) => badgeStyleFor(ele).sizes,
        'background-image-containment': (ele: NodeSingular) => badgeStyleFor(ele).containments,
        'background-clip': (ele: NodeSingular) => badgeStyleFor(ele).clips,
      },
    },
    // One rule per `LAYER_COLORS` entry (8, including `physical` and
    // `composite`'s explicit neutral row) instead of six hand-written
    // blocks - coverage tracks the notation module's palette automatically.
    ...Object.entries(LAYER_COLORS).map(
      ([layer, colors]): cytoscape.StylesheetJsonBlock => ({
        selector: `node[layer = "${layer}"]`,
        style: {
          'background-color': colors.fill,
          'border-color': colors.border,
        },
      }),
    ),
    {
      // Compound container (see resolveCompositionParents below): keeps its own
      // layer fill/border from the rules above but at low opacity with a dashed
      // border, so its ArchiMate type stays legible while still reading as a
      // grouping box rather than a plain node. The label is drawn above the box
      // entirely, in the `CONTAINER_LABEL_GAP` band ELK reserves but cytoscape
      // does not draw into, so it clears both the children and its own border.
      // The low `background-opacity` fades only the shape fill, never the badge
      // layers: cytoscape passes it to its own fill colour and computes image
      // alpha from `background-image-opacity` alone, which already defaults to
      // 1. So a container's kind glyph and its lifecycle/evidence/ownership
      // badges are drawn at full strength here with nothing pinned, and an
      // applicationComponent shown as a group still reads as one.
      selector: 'node:parent',
      style: {
        shape: 'roundrectangle',
        'background-opacity': 0.25,
        'border-width': 2,
        'border-style': 'dashed',
        padding: `${CONTAINER_PADDING}px`,
        label: 'data(wrapLabel)',
        'font-size': 13,
        'font-weight': 'bold',
        'text-halign': 'center',
        'text-valign': 'top',
        'text-margin-y': -8,
        color: '#333333',
        // The title sits in the band ELK reserves above the children, and an
        // edge entering the box from above crosses that band on its way in.
        // The same opaque ground the edge labels use keeps the title legible
        // where a route passes under it; the route reads as interrupted by a
        // label, which is what it is.
        'text-background-color': '#FFFFFF',
        'text-background-opacity': 1,
        'text-background-padding': '3px',
      },
    },
    {
      selector: 'node.selected',
      style: {
        'border-color': '#FF6B6B',
        'border-width': 4,
      },
    },
    // A FOLDED box (#473): a stacked outline saying there is more behind it,
    // and a chip saying how much. `ghost` is cytoscape's own offset copy, so
    // the stack costs no extra element and cannot drift out of step with the
    // node it shadows.
    {
      selector: 'node.folded',
      style: {
        ghost: 'yes',
        'ghost-offset-x': 4,
        'ghost-offset-y': 4,
        'ghost-opacity': 0.35,
        'border-width': 2,
      },
    },
    {
      // Drawn only when there is something inside to open, so a box the view
      // has emptied says nothing rather than claiming zero.
      selector: 'node.folded[insideCount > 0]',
      style: {
        'background-image': (node: NodeSingular) =>
          foldChipUri(Number(node.data('insideCount') ?? 0)),
        'background-image-containment': 'over',
        'background-clip': 'none',
        'background-fit': 'none',
        'background-width': 26,
        'background-height': 12,
        'background-position-x': '100%',
        'background-position-y': '100%',
        'background-offset-x': -4,
        'background-offset-y': -4,
      },
    },
    // A LIFTED edge stands for relationships hidden inside a box. Dashed,
    // because it is not a relationship the model states between these two
    // subjects - it is a summary of ones it states further in.
    {
      selector: 'edge.lifted',
      style: {
        'line-style': 'dashed',
        'line-dash-pattern': [6, 3],
        width: 2,
      },
    },
    {
      selector: 'edge',
      style: {
        'line-color': '#999999',
        width: 1.5,
        // What an edge draws as when nothing routes it: every edge under
        // `layered`, and any edge whose route a moved endpoint invalidated. A
        // routed edge carries its own geometry as a bypass over this. Square
        // corners in both cases, by looking: rounded bends read as edges
        // swerving where they meet a container's border.
        'curve-style': 'taxi',
        'target-arrow-shape': 'triangle',
        'target-arrow-color': '#999999',
        label: edgeText,
        'font-size': EDGE_LABEL_FONT_SIZE,
        // Under `layered` nothing reserves space for edge text, so a long
        // relationship name renders as one wide banner across the midpoint
        // and collides with whatever else routes through there. Wrapping caps
        // how far that text can reach sideways.
        'text-wrap': 'wrap',
        'text-max-width': `${EDGE_LABEL_MAX_TEXT_WIDTH}px`,
        'text-background-color': '#FFFFFF',
        'text-background-padding': '3px',
        // Fully opaque: labels that still overlap occlude cleanly instead of
        // interleaving into unreadable text.
        'text-background-opacity': 1,
      },
    },
    {
      // Two or more relationships between the same pair of endpoints. Taxi
      // routing is deterministic from the endpoints alone, so parallel edges
      // route identically and draw as one line - the second relationship
      // exists but cannot be seen or tapped (#306). Bezier is the one curve
      // family cytoscape separates automatically for multi-edges:
      // `control-point-step-size` fans them out, so each stays visible and
      // individually selectable. Single edges keep `taxi` untouched.
      selector: 'edge.parallel',
      style: {
        'curve-style': 'bezier',
        'control-point-step-size': 40,
      },
    },
    {
      // A ROUTED edge (ADR 0147) says its text where ELK reserved room for it:
      // as a source label at the arc position the route applier sets per
      // edge, with the midpoint label blanked. Blanked HERE, in the
      // stylesheet, because an empty bypass value removes the bypass rather
      // than setting it, and the midpoint label would show through beside the
      // routed one.
      selector: 'edge.routed',
      style: {
        label: '',
        'source-label': edgeText,
        'text-wrap': 'wrap',
        'text-max-width': `${EDGE_LABEL_MAX_TEXT_WIDTH}px`,
      },
    },
    {
      selector: 'edge.selected',
      style: {
        'line-color': '#FF6B6B',
        'target-arrow-color': '#FF6B6B',
        width: 2.5,
      },
    },
  ]

  // ArchiMate is the notation this canvas draws in, so what follows is not a
  // mode: node shape by `aspect` and relationship line/arrow treatment by
  // `coreKindLabel` - the edge's resolved core-vocabulary kind, not its raw
  // `kindLabel`, so a derived kind (e.g. `implements` -> `realization`)
  // renders through its lineage identically to the core kind it inherits
  // from. Kept appended to `baseStylesheet` rather than folded into it: the
  // base carries what any notation would need (labels, selection, compound
  // containers) and these rules carry what ArchiMate specifically says, which
  // is the seam a second notation would attach at.
  // Node shapes: one rule per `ASPECT_SHAPES` entry, translating the
  // notation module's ShapeMeta into cytoscape node style. Passive
  // structure's top accent band and composite's dashed border are decoded
  // from `accent`/`borderStyle` here, using the same DEFAULT_BORDER /
  // DEFAULT_FILL gradient stops as before - only the table's source moved.
  const archimateNodeShapes: cytoscape.StylesheetJsonBlock[] = Object.entries(ASPECT_SHAPES).map(
    ([aspect, meta]): cytoscape.StylesheetJsonBlock => {
      const style: cytoscape.Css.Node = { shape: meta.shape }
      if (meta.accent === 'top-band') {
        style['background-fill'] = 'linear-gradient'
        style['background-gradient-direction'] = 'to-bottom'
        style['background-gradient-stop-colors'] = [DEFAULT_BORDER, DEFAULT_FILL]
        style['background-gradient-stop-positions'] = ['0%', '20%']
      }
      if (meta.borderStyle === 'dashed') {
        style['border-style'] = 'dashed'
      }
      // `:childless` confines this to leaf nodes: these rules run after
      // `node:parent` in the array below, so without it an aspect's shape
      // (e.g. active-structure's plain `rectangle`) would win the cascade
      // and silently undo the container's own `roundrectangle` + dashed
      // border - a compound box would look like whatever aspect its own
      // kind happens to be, not like a container.
      return { selector: `node[aspect = "${aspect}"]:childless`, style }
    },
  )

  // Edges: one rule per `RELATIONSHIP_NOTATION` row, translating
  // lineStyle/sourceArrow/targetArrow into cytoscape's edge style keys. An
  // arrow fill is only emitted when the notation row declares one (a
  // `'none'` shape never carries a fill), matching the arrow mappings
  // exactly - only the table's source moved, arrows unchanged.
  const archimateEdgeStyles: cytoscape.StylesheetJsonBlock[] = RELATIONSHIP_NOTATION.map(
    (rel): cytoscape.StylesheetJsonBlock => {
      const style: cytoscape.Css.Edge = {
        'line-style': rel.lineStyle,
        'source-arrow-shape': rel.sourceArrow.shape,
        'target-arrow-shape': rel.targetArrow.shape,
      }
      if (rel.sourceArrow.fill !== undefined) style['source-arrow-fill'] = rel.sourceArrow.fill
      if (rel.targetArrow.fill !== undefined) style['target-arrow-fill'] = rel.targetArrow.fill
      return { selector: `edge[coreKindLabel = "${rel.id}"]`, style }
    },
  )

  // The marking lanes, last on purpose. Cytoscape resolves its stylesheet by
  // order alone - no CSS-style specificity, later rules win per property - so
  // a mark's colour only holds if its rule lands after the base `node`/`edge`
  // rules AND after the notation's per-kind edge treatments above. Precedence
  // within the lanes, made by declaration order and stated once (ADR 0119):
  // a fault outranks a decoration outranks selection - the reviewer can move
  // the selection, and a mark is the thing that has to stay visible, with a
  // refusal the loudest fact of all.
  const markStylesheet: cytoscape.StylesheetJsonBlock[] = [
    {
      // The host's marks (#314, ADR 0119): a comparison the HOST computed,
      // rendered here and never derived here. Cytoscape styles are not CSS,
      // so the styles.css tokens are restated as hex the way the failure red
      // is below. Added wears the eucalyptus token: present here, not there.
      selector: 'node.deco-added, edge.deco-added',
      style: {
        'border-color': DECORATION_COLORS.added,
        'border-width': 3,
        'line-color': DECORATION_COLORS.added,
        'target-arrow-color': DECORATION_COLORS.added,
      },
    },
    {
      // Removed is the quiet ink-grey with a dash: an outline of what is not
      // in this model, deliberately nothing like the failure red - absence in
      // a comparison is a fact, not a defect. The dash overrides the
      // notation's per-kind line style for exactly this mark and no other.
      selector: 'node.deco-removed, edge.deco-removed',
      style: {
        'border-color': DECORATION_COLORS.removed,
        'border-width': 3,
        'border-style': 'dashed',
        'line-color': DECORATION_COLORS.removed,
        'target-arrow-color': DECORATION_COLORS.removed,
        'line-style': 'dashed',
      },
    },
    {
      // Changed wears the ochre: the same subject, not the same content.
      selector: 'node.deco-changed, edge.deco-changed',
      style: {
        'border-color': DECORATION_COLORS.changed,
        'border-width': 3,
        'line-color': DECORATION_COLORS.changed,
        'target-arrow-color': DECORATION_COLORS.changed,
      },
    },
    {
      // A subject a diagnostic named. Declared after every other mark so an
      // element that is also refused still reads as refused (ADR 0102): the
      // reviewer can move the selection, the host can hand a decoration, and
      // the fault outranks both. Landing after the base `edge` rule is what
      // makes the line colour real for edges - order is the whole cascade.
      selector: 'node.faulted, edge.faulted',
      style: {
        'border-color': '#A3403A',
        'border-width': 4,
        'line-color': '#A3403A',
        'target-arrow-color': '#A3403A',
      },
    },
  ]

  return [
    ...baseStylesheet,
    ...archimateNodeShapes,
    ...archimateEdgeStyles,
    // The style preset dresses the notation (ADR 0148); the marks still win last.
    ...presetBlocks(stylePreset),
    ...markStylesheet,
    {
      // A box with no place yet (#726): added by a rebuild or a first open
      // before any layout has answered, parked out of the way. Not painted, label
      // and edges included (not at an opacity of 0: see `UNPLACED_OPACITY`),
      // and deaf to the pointer so a click where it is parked reaches what is
      // underneath. The run that places it removes the class in the task that
      // places it.
      selector: `.${UNPLACED}, .${PICTURE_WAITING}`,
      style: { opacity: UNPLACED_OPACITY, events: 'no' },
    },
    {
      // The same for a box: at that opacity a browser still leaves a few
      // faint pixels of fill, border, label and icon, so each is switched off.
      selector: `node.${UNPLACED}, node.${PICTURE_WAITING}`,
      style: {
        'background-opacity': 0,
        'border-opacity': 0,
        'background-image-opacity': 0,
        'text-opacity': 0,
        'text-background-opacity': 0,
        'text-border-opacity': 0,
        'underlay-opacity': 0,
      },
    },
    {
      // An edge at that opacity still left a pixel of its line behind in a
      // browser, so its line, arrowheads and label are switched off outright:
      // the edge stays visible to cytoscape, and so in the layout's input.
      selector: `edge.${UNPLACED}, edge.${PICTURE_WAITING}`,
      style: {
        'line-opacity': 0,
        'source-arrow-shape': 'none',
        'target-arrow-shape': 'none',
        'text-opacity': 0,
        'text-background-opacity': 0,
        'text-border-opacity': 0,
      },
    },
  ]
}

// Containment moved to `src/fold-tree.ts` (#473), which imports nothing and is
// published on the runtime-neutral `yarramate/adapter/visual-graph` subpath: a
// host that never renders still needs to know what contains what. This wrapper
// keeps the signature the canvas and its tests already use, and does the one
// thing the pure module deliberately will not — talk to the console.
//
// Composition expresses exclusive whole-part structure (ADR 0004) and maps 1:1
// onto cytoscape's compound `parent`. Aggregation is deliberately excluded: it
// allows a part to belong to several wholes at once, which a single `parent`
// field cannot represent.
export function resolveNestingParents(
  edges: readonly CanvasEdge[],
  nesting: readonly NestingKind[],
  coreKindOf: (id: string) => string
): {
  readonly parentOf: ReadonlyMap<string, string>
  readonly consumedEdgeIds: ReadonlySet<string>
} {
  const tree = nestingTree(edges, nesting, coreKindOf)
  warnAboutNesting(tree)
  return { parentOf: tree.parentOf, consumedEdgeIds: tree.consumedEdgeIds }
}

/**
 * The one thing the pure module deliberately will not do. Both callers route
 * through here so a conflict is reported once, in one wording.
 */
function warnAboutNesting(tree: FoldTree): void {
  for (const conflict of tree.conflicts) {
    const parents = new Set(conflict.claims.map((claim) => claim.from))
    console.warn(
      `Nesting conflict: "${conflict.child}" is claimed by ${parents.size} different parents at the same precedence (${conflict.claims.map((claim) => `${kindLabelOfId(claim.kind)} from ${claim.from}`).join(', ')}) - rendering it unnested; every claim stays drawn as a regular edge.`
    )
  }
  if (tree.cycleMembers.length > 0) {
    console.warn(
      `Nesting cycle detected among: ${tree.cycleMembers.join(', ')} - rendering them unnested.`
    )
  }
}

/** `yarramate/core@0.1#composition` -> `composition`, for a warning only. */
const kindLabelOfId = (kind: string) => kind.split('#')[1] ?? kind

// Convert CanvasGraph nodes and edges to cytoscape ElementDefinition format.
// Exported for the headless tests: the parallel-edge class assignment below is
// a rendering guarantee (#306) that has to be assertable without a DOM.
// What a lifted edge says: its kind, and how many relationships it stands for
// when that is more than one. Shared by the build below and by `applyFilter`,
// which restates the count against the view's selection (#584).
export const liftLabel = (kindLabel: string, count: number): string =>
  count > 1 ? `${kindLabel} \u00d7${count}` : kindLabel

/**
 * Every id that is a container under ANY nesting a view can ask for
 * (composition, assignment, or both) and under the pattern memberships, whether
 * or not the open view draws it as one. The damage rule uses this to tell a
 * container from a leaf in a copy of a view's layout that may belong to a view
 * other than the open one, which nests differently (#657). It can only name
 * more boxes than the open view shows, so it fails towards keeping entries.
 */
export function containersUnderAnyNesting(
  graph: CanvasGraph,
  openQuestionCounts: ReadonlyMap<string, number>,
  fold: {
    readonly memberships?: readonly FoldMembership[] | undefined
    readonly nextQuestionSubjectId?: string | null | undefined
    readonly showResponsibility?: boolean | undefined
  },
): ReadonlySet<string> {
  const parents = new Set<string>()
  // One kind at a time as well as together: with both, a part nests under one
  // parent only, and the container that lost it would not be named.
  for (const nesting of [
    ['composition'],
    ['assignment'],
    ['composition', 'assignment'],
  ] as const) {
    for (const element of graphToElements(graph, nesting, openQuestionCounts, {
      folded: new Set(),
      ...(fold.memberships === undefined ? {} : { memberships: fold.memberships }),
      ...(fold.nextQuestionSubjectId === undefined
        ? {}
        : { nextQuestionSubjectId: fold.nextQuestionSubjectId }),
      ...(fold.showResponsibility === undefined
        ? {}
        : { showResponsibility: fold.showResponsibility }),
    })) {
      if (typeof element.data.parent === 'string') parents.add(element.data.parent)
    }
  }
  return parents
}

export function graphToElements(
  graph: CanvasGraph,
  nesting: readonly NestingKind[],
  openQuestionCounts: ReadonlyMap<string, number>,
  fold?: {
    /** Which instances draw folded. Empty or absent draws everything. */
    readonly folded: ReadonlySet<string>
    /** The query's explicit veto, shared with exporters of this scene. */
    readonly excluded?: ReadonlySet<string>
    /** From the model frame; without them only view nesting contains anything. */
    readonly memberships?: readonly FoldMembership[]
    /**
     * The subject the next question is open for (#534), from the overlay;
     * the node wears its count chip ringed. A folded box answers for a
     * member the way it does for counts.
     */
    readonly nextQuestionSubjectId?: string | null
    /**
     * Whether responsibility edges are drawn (#557, ADR 0159). Off, an R, C
     * or I edge stays out of the elements entirely: it is read in the
     * subject's properties, and eight lines out of one person box is not a
     * diagram.
     */
    readonly showResponsibility?: boolean
  }
): ElementDefinition[] {
  // The structure - who nests in what, what a folded box stands for, which
  // edges draw, what lifts onto a fold - is the pure scene every host shares
  // (#577); this function only dresses it as cytoscape elements.
  const scene = canvasSceneInput(graph, nesting, {
    ...(fold?.folded === undefined ? {} : { folded: fold.folded }),
    ...(fold?.excluded === undefined ? {} : { excluded: fold.excluded }),
    ...(fold?.memberships === undefined ? {} : { memberships: fold.memberships }),
    ...(fold?.showResponsibility === undefined ? {} : { showResponsibility: fold.showResponsibility }),
  })
  warnAboutNesting(scene.tree)
  const sceneNodeById = new Map(scene.nodes.map((node) => [node.id, node]))
  // Only an explicit cut can turn a former ancestor's saved centre into an
  // overlapping standalone pin. Keep those relationships beside the cut
  // scene, so a landing can compare the boxes actually drawn (#734).
  const cutAway = new Map<string, string[]>()
  if (fold?.excluded !== undefined && fold.excluded.size > 0) {
    const parents = canvasSceneInput(graph, nesting, {
      ...(fold.memberships === undefined ? {} : { memberships: fold.memberships }),
    }).tree.parentOf
    for (const node of scene.nodes) {
      let parent = parents.get(node.id)
      let crossed = false
      const seen = new Set([node.id])
      while (parent !== undefined && !seen.has(parent)) {
        seen.add(parent)
        if (fold.excluded.has(parent)) crossed = true
        else if (crossed) {
          const ids = cutAway.get(parent) ?? []
          ids.push(node.id)
          cutAway.set(parent, ids)
        }
        parent = parents.get(parent)
      }
    }
  }

  const nodeElements = graph.nodes.filter(node => sceneNodeById.has(node.id)).map((node): ElementDefinition => {
    const sceneNode = sceneNodeById.get(node.id)!
    const parent = sceneNode.parent
    const inside = sceneNode.insideIds
    const isFolded = sceneNode.folded
    return {
      data: {
        id: node.id,
        label: node.name,
        wrapLabel: withWrapPoints(node.name),
        kind: node.kind,
        kindLabel: node.kindLabel,
        // The node's resolved core-vocabulary kind, carried for the same
        // reason an edge already carries it: an extension kind has no glyph
        // of its own, and the honest fallback is its ancestor's. Without it
        // the icon slot for `rest-api` is simply empty.
        coreKindLabel: node.coreKindLabel,
        aspect: node.aspect,
        layer: node.layer,
        status: node.status,
        hasAttestations: node.attestations.length > 0,
        owner: node.owner,
        // Derived here, not drawn here - Task 6's owner-initials chip
        // consumes this same field rather than recomputing it from `owner`.
        ownerInitials: ownerInitialsOf(node.owner),
        // From the interrogation overlay, not the node: the overlay ships
        // beside the graph in the same model frame, so both refresh
        // together (#292). Zero draws nothing.
        // A FOLDED box answers for everything it stands in for: an open
        // question inside a shut box is still open, and a reader who cannot
        // see the member must still see that something in there is unanswered.
        openQuestions: isFolded
          ? [node.id, ...inside].reduce(
              (total, id) => total + (openQuestionCounts.get(id) ?? 0),
              0
            )
          : (openQuestionCounts.get(node.id) ?? 0),
        nextQuestion:
          fold?.nextQuestionSubjectId !== undefined &&
          fold.nextQuestionSubjectId !== null &&
          (isFolded
            ? [node.id, ...inside].includes(fold.nextQuestionSubjectId)
            : node.id === fold.nextQuestionSubjectId),
        // What the box is standing in for. Drawn as a chip only when folded,
        // and `applyFilter` narrows it to what this VIEW shows - a box with
        // nothing inside it in this view draws no chip at all.
        insideCount: inside.length,
        insideIds: inside,
        ...(cutAway.has(node.id) ? { cutAwayIds: cutAway.get(node.id) } : {}),
        // `parent` is cytoscape's live nesting pointer and `applyFilter` moves
        // it as views come and go, so the model's own claim is kept alongside
        // it under a key cytoscape does not interpret. Without this the
        // canonical parent would be unrecoverable after the first detach.
        ...(parent === undefined ? {} : { parent, compositionParent: parent }),
      },
      group: 'nodes',
      // `folded` drives the stacked outline and the chip. A class rather than
      // a data flag because cytoscape selects on it in the stylesheet.
      ...(isFolded ? { classes: 'folded' } : {}),
    }
  })

  const sceneEdgeIds = new Set(scene.edges.map(edge => edge.id))
  const drawnEdges = drawnCanvasEdges(graph, scene.tree, fold?.showResponsibility === true)
    .filter(edge => sceneEdgeIds.has(edge.id))

  // How many drawn edges share each unordered endpoint pair. Members of a
  // multiple get the `parallel` class, which swaps their curve style to one
  // cytoscape separates automatically - under the default taxi routing they
  // draw exactly on top of each other and read as one relationship (#306).
  // Unordered, because an A->B over a B->A occludes just the same. Counted
  // over drawn edges only: an edge consumed into nesting is not on screen to
  // collide with.
  const drawnPerPair = new Map<string, number>()
  const pairKey = (edge: CanvasEdge): string =>
    edge.from < edge.to
      ? `${edge.from}\u0000${edge.to}`
      : `${edge.to}\u0000${edge.from}`
  for (const edge of drawnEdges) {
    const key = pairKey(edge)
    drawnPerPair.set(key, (drawnPerPair.get(key) ?? 0) + 1)
  }

  const edgeElements = drawnEdges.map(
    (edge): ElementDefinition => ({
      data: {
        id: edge.id,
        source: edge.from,
        target: edge.to,
        // What the stylesheet's label mapper reads (ADR 0147): the name when
        // there is one, else the kind - the authored one and its core - so the
        // label can say a reading for a core kind and spell out an extension.
        name: edge.name ?? null,
        kindLabel: edge.kindLabel,
        label: edge.name ?? edge.kindLabel,
        wrapLabel: withWrapPoints(edge.name ?? edge.kindLabel),
        coreKindLabel: edge.coreKindLabel,
        // The kind whose reading the label speaks (ADR 0159): without it the
        // mapper humanises the authored kind, "responsible" rather than "is
        // responsible for". The letter rides along for a stylesheet to read.
        ...(edge.readingKind === undefined ? {} : { readingKind: edge.readingKind }),
        ...(edge.responsibility === undefined ? {} : { responsibility: edge.responsibility }),
        ...(edge.reading === undefined ? {} : { reading: edge.reading }),
      },
      group: 'edges',
      ...(drawnPerPair.get(pairKey(edge))! > 1
        ? { classes: 'parallel' }
        : {}),
    })
  )

  // Every relationship with an end inside a shut box, lifted onto the box
  // (#473). Synthetic: `lift:` ids, never saved, never in the model. The
  // ORIGINALS stay in the element list and are hidden by `applyFilter`
  // instead of being removed, so a fold that is later opened has nothing to
  // rebuild and `layout.save` still knows where every member sits (review F4).
  const liftedElements = scene.edges
    .filter((edge) => edge.relationshipIds !== undefined)
    .map((edge): ElementDefinition => {
      const kindLabel = kindLabelOfId(edge.liftedKind ?? '')
      const count = edge.relationshipIds!.length
      return {
        data: {
          id: edge.id,
          source: edge.from,
          target: edge.to,
          // "kind xN" rather than a name: a lifted edge stands for
          // several relationships and has no name of its own.
          label: liftLabel(kindLabel, count),
          wrapLabel: withWrapPoints(kindLabel),
          name: null,
          kindLabel,
          coreKindLabel: kindLabel,
          lifted: true,
          liftedCount: count,
          relationshipIds: edge.relationshipIds,
        },
        group: 'edges',
        classes: 'lifted',
      }
    })

  return [...nodeElements, ...edgeElements, ...liftedElements]
}

// How many of the graph's subjects the standing filter and the quick-filter
// text leave drawn: the same narrowing `applyFilter` performs, restated as a
// pure function of render data so the shell can say "nothing matches" with no
// canvas mounted (#307). Container ancestors pulled in for nesting are not
// counted, and need not be: they are only ever added alongside at least one
// matching subject, so zero here is exactly the blank canvas. A `matchedIds`
// entry naming a relationship (a view's match set may) draws no subject and
// counts none.
export function filteredSubjectCount(
  nodes: readonly Pick<CanvasNode, 'id' | 'name' | 'kindLabel'>[],
  matchedIds: readonly string[] | null,
  quickFilterText: string,
): number {
  const trimmed = quickFilterText.trim().toLowerCase()
  const matched = matchedIds === null ? null : new Set(matchedIds)
  return nodes.filter(
    (node) =>
      (matched === null || matched.has(node.id)) &&
      subjectMatchesQuickFilter(trimmed, node.id, node.name, node.kindLabel),
  ).length
}

// Recompute which elements cytoscape shows from the structural (server-matched)
// `matchedIds` filter and the client-side `quickFilterText` narrowing, then
// hide/show elements in one pass. `matchedIds === null` means "no structural
// filter" (all nodes eligible); an empty/whitespace `quickFilterText` means "no
// quick-filter narrowing". An edge is visible iff the view selected it AND both
// its endpoints are visible nodes (#579, ADR 0164) - an edge's own label never
// keeps it visible independently, and neither does having two visible ends.
// Binary hide/show only, mirroring the "no partial/dimmed state" principle
// used for selection highlighting below - never CSS opacity/dimming.
//
// Quick-filter narrows by substring match (case-insensitive) against a node's
// own id, name (`data('label')`), or kind label (`data('kindLabel')`) - the
// design doc's "name/id substring", extended to the kind label so filtering by
// e.g. "applicationComponent" also works.
export function applyFilter(
  cy: Core,
  matchedIds: readonly string[] | null,
  quickFilterText: string
): void {
  // Every decision is the pure scene's (#577), read off the elements as they
  // stand; what is left here is applying it to cytoscape. Read before any
  // `move`, since moving re-creates elements and invalidates live lookups.
  // `compositionParent` rather than the live `parent`: a node detached by an
  // earlier pass has no live parent left to read.
  const scene = resolveCanvasScene(
    {
      nodes: cy.nodes().map((node) => {
        const claimed = node.data('compositionParent') as unknown
        const inside = node.data('insideIds') as unknown
        return {
          id: node.id(),
          name: node.data('label') as string | undefined,
          kindLabel: node.data('kindLabel') as string | undefined,
          ...(typeof claimed === 'string' ? { parent: claimed } : {}),
          folded: node.hasClass('folded'),
          insideIds: Array.isArray(inside) ? (inside as string[]) : [],
        }
      }),
      edges: cy.edges().map((edge) => {
        const stands = edge.data('relationshipIds') as unknown
        return {
          id: edge.id(),
          from: edge.data('source') as string,
          to: edge.data('target') as string,
          ...(Array.isArray(stands) ? { relationshipIds: stands as string[] } : {}),
        }
      }),
    },
    matchedIds,
    quickFilterText,
  )
  cy.scratch(VIEW_NODE_IDS, scene.viewNodeIds)

  // Containment as drawn. Detaching a hidden child leaves its box an ordinary
  // node the layout can place; a box whose parts are all filtered out would
  // otherwise be dragged back to where its hidden children last sat.
  const reparents: { readonly node: string; readonly parent: string | null }[] = []
  for (const node of cy.nodes()) {
    if (typeof node.data('compositionParent') !== 'string') continue
    const desired = scene.parentOf.get(node.id()) ?? null
    const current = node.parent().nonempty() ? node.parent().first().id() : null
    if (current !== desired) reparents.push({ node: node.id(), parent: desired })
  }
  // `move` carries data and classes across but drops inline style, so it has to
  // land before the display pass below rather than after it.
  for (const { node, parent } of reparents) cy.getElementById(node).move({ parent })

  for (const [id, count] of scene.insideCount) cy.getElementById(id).data('insideCount', count)

  // Restated to the view (#584); the stylesheet's edge label is a mapper over
  // this data, so the visible label follows without a rebuild.
  for (const [id, count] of scene.liftedCount) {
    const edge = cy.getElementById(id)
    if (edge.data('liftedCount') === count) continue
    edge.data({
      liftedCount: count,
      label: liftLabel(String(edge.data('kindLabel') ?? ''), count),
    })
  }

  cy.elements().style('display', 'none')
  cy.elements()
    .filter((ele) =>
      ele.isNode() ? scene.visibleNodeIds.has(ele.id()) : scene.visibleEdgeIds.has(ele.id()),
    )
    .style('display', 'element')
}

// The scratch key `applyFilter` records the active view's own subjects under
// (#578), null for the unfiltered canvas, which draws the whole model.
const VIEW_NODE_IDS = '_viewNodeIds'

/** The subjects the active view draws, or null when it is the whole model. */
export function viewNodeIds(cy: Core): ReadonlySet<string> | null {
  return (cy.scratch(VIEW_NODE_IDS) as ReadonlySet<string> | null | undefined) ?? null
}

// The scratch key a layout run stamps its generation under, so a run that
// resolves after a later one was requested applies nothing.
const LAYOUT_GENERATION = '_layoutGeneration'
// What a rebuild left behind until its layout lands (`Rebuilt`): a filter answer
// that arrives while the layout is out can show a box the rebuild hid.
const REBUILT = '_rebuilt'

// The band at the top of the canvas the toolbar overlays (#533), in CSS px,
// kept in cytoscape's scratch so every fit - the first placement, the Fit
// button, a filter's reframe, a resize - reads the same number without each
// call site being handed it. Zero means no band.
const RESERVED_TOP = '_reservedTop'

// The band at the bottom of the canvas the "Saved layout in force" notice
// overlays while it shows (#666), kept the same way and read by the same fits.
// A box fitted under the notice cannot be grabbed: the press lands on the
// notice. Zero means no notice.
const RESERVED_BOTTOM = '_reservedBottom'

/** Records the band the saved-layout notice holds, for every fit from here on (#666). */
export function reserveBottom(cy: Core, band: number): void {
  cy.scratch(RESERVED_BOTTOM, band)
}

/**
 * The band the saved-layout notice holds at the bottom of the canvas (#666),
 * measured as the toolbar's is (#533): from the canvas's lower edge up to the
 * notice's upper edge, plus the same 8 px of air. Zero where no notice shows.
 */
export function noticeBand(canvasBottom: number, noticeTop: number | null): number {
  if (noticeTop === null) return 0
  return Math.max(0, Math.round(canvasBottom - noticeTop + 8))
}

/** A rectangle in the canvas's own pixels, as `renderedBoundingBox` gives. */
export interface CanvasRect {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

/** The air kept round the notice, the toolbar's own (#533), for the band and for what counts as under it. */
const NOTICE_AIR = 8

/**
 * Whether some box on screen is under the saved-layout notice (#666): a visible
 * box, not a group around other boxes (a group's frame encloses its members, so
 * it would be "under" any notice in the drawing), whose rendered bounding box
 * meets the notice's rectangle widened by the same 8 px of air the band has.
 * `notice` is in the canvas's own pixels.
 */
export function noticeHoldsABox(cy: Core, notice: CanvasRect): boolean {
  const x1 = notice.x1 - NOTICE_AIR
  const y1 = notice.y1 - NOTICE_AIR
  const x2 = notice.x2 + NOTICE_AIR
  const y2 = notice.y2 + NOTICE_AIR
  return cy
    .nodes(':visible')
    .toArray()
    .some((node) => {
      if (node.isParent()) return false
      const box = node.renderedBoundingBox({ includeLabels: false, includeOverlays: false })
      return box.x1 < x2 && box.x2 > x1 && box.y1 < y2 && box.y2 > y1
    })
}

/**
 * The saved-layout notice came or went (#666). Its band is recorded either way,
 * so every later fit (Fit, `fit()`, a layout's own fit, a resize refit) keeps
 * clear of it. The viewport itself is moved only when the notice APPEARS over a
 * box, and only where the framing on screen is still the canvas's own: the first
 * drag in a view shows the notice, and a drawing that is nowhere near it must
 * not jump for that. When the notice goes nothing is refitted; the box it was
 * clear of stays where it is, and the next fit uses the whole canvas.
 * `container` and `notice` are client rectangles, as `getBoundingClientRect` gives.
 */
export function holdNoticeBand(
  cy: Core,
  framing: FramingTracker | null,
  container: { readonly left: number; readonly top: number; readonly bottom: number },
  notice: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null,
): void {
  reserveBottom(cy, noticeBand(container.bottom, notice === null ? null : notice.top))
  if (notice === null || framing === null) return
  const held = noticeHoldsABox(cy, {
    x1: notice.left - container.left,
    y1: notice.top - container.top,
    x2: notice.right - container.left,
    y2: notice.bottom - container.top,
  })
  if (held) framing.refitIfOurs()
}

/**
 * The viewport that fits `box` into a canvas of `width` x `height` below a
 * reserved band at the top (#533): cytoscape's own fit arithmetic, with the
 * band subtracted from the height and the result pushed down by it, so the
 * top row of a fitted graph lands under the toolbar's lower edge rather than
 * under the toolbar. A band reserved at the bottom (#666, the saved-layout
 * notice) is taken off the height as well, so the bottom row lands above it.
 * Null when the box has no area; the caller falls back to cytoscape's fit,
 * which handles a single node the way it always has.
 */
export function fitViewport(
  box: { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number },
  width: number,
  height: number,
  padding: number,
  reservedTop: number,
  limits: { readonly minZoom: number; readonly maxZoom: number },
  reservedBottom = 0,
): { readonly zoom: number; readonly pan: { readonly x: number; readonly y: number } } | null {
  const w = box.x2 - box.x1
  const h = box.y2 - box.y1
  if (!(w > 0) || !(h > 0)) return null
  const band = Math.max(0, Math.min(reservedTop, height))
  const usableHeight = height - band - Math.max(0, Math.min(reservedBottom, height - band))
  const zoomRaw = Math.min((width - 2 * padding) / w, (usableHeight - 2 * padding) / h)
  const zoom = Math.max(limits.minZoom, Math.min(limits.maxZoom, zoomRaw))
  return {
    zoom,
    pan: {
      x: (width - zoom * (box.x1 + box.x2)) / 2,
      y: band + (usableHeight - zoom * (box.y1 + box.y2)) / 2,
    },
  }
}

/** A viewport: what a fit leaves, and what the canvas remembers of it. */
export interface Framing {
  readonly zoom: number
  readonly pan: { readonly x: number; readonly y: number }
}

/**
 * Whether the framing on screen is still the one the canvas itself last left
 * (a layout's fit, a refit, the Fit button) rather than the reviewer's own
 * pan or zoom (#619). Only a framing that is ours may be refitted when the
 * canvas changes size or the toolbar band moves; a reviewer's viewport is
 * their answer and stays. Nothing remembered means nothing is ours.
 */
export function framingIsOurs(current: Framing, remembered: Framing | null): boolean {
  if (remembered === null) return false
  return (
    Math.abs(current.zoom - remembered.zoom) < 1e-6 &&
    Math.abs(current.pan.x - remembered.pan.x) < 0.5 &&
    Math.abs(current.pan.y - remembered.pan.y) < 0.5
  )
}

/**
 * The event a layout run emits once its fit has landed (#619). The framing
 * worth remembering is the one standing after that fit, which `layoutstop`
 * cannot give: the `preset` layout fires it inside `run()`, and the fit comes
 * after (#533 moved it there to honour the toolbar band). Remembering at
 * `layoutstop` recorded the framing before the fit, so the framing on screen
 * never counted as the layout's and no resize ever refitted it.
 */
export const LAYOUT_FRAMED = 'layoutframed'

/**
 * The event an anchored fold emits once it has moved the viewport to put the
 * folded box back under the reader's eye (#473, #619). The viewport then belongs to the anchor, not
 * to a fit, so the canvas forgets the framing it remembered: no resize or band
 * change reframes it until the next layout or Fit.
 */
export const FRAMING_RELEASED = 'framingreleased'

/** What {@link trackFraming} gives the canvas. */
export interface FramingTracker {
  /** Refits what is visible if the framing on screen is still ours, and remembers it. */
  readonly refitIfOurs: () => void
  /** The Fit button and a host's `fit()`: fits what is visible and remembers it. */
  readonly fitAndRemember: () => void
  /** Forgets the remembered framing, so nothing on screen is ours. */
  readonly forget: () => void
  /** The framing remembered as ours, or null. */
  readonly remembered: () => Framing | null
  /**
   * Whether the viewport on screen is still the framing the canvas itself last
   * left (#636): what a layout that lands later may re-frame without
   * overwriting the reviewer's own pan or zoom. Nothing remembered is not ours.
   */
  readonly isOurs: () => boolean
  /** Stops listening. */
  readonly dispose: () => void
}

/**
 * The one place the canvas decides whether a framing is its own (#619). It
 * remembers the framing a layout leaves (on `LAYOUT_FRAMED`, after the
 * layout's fit) and the one a Fit leaves, forgets it when an anchored fold
 * hands the viewport to its anchor (`FRAMING_RELEASED`), and refits only a
 * framing that is still the remembered one. A pan or a zoom is the reviewer's
 * and is kept. Dragging or selecting a subject moves no viewport, so it does
 * not hold the framing: the next refit frames the whole drawing, the dragged
 * node included, as the canvas did before #538.
 */
export function trackFraming(cy: Core): FramingTracker {
  let remembered: Framing | null = null
  const remember = (): void => {
    remembered = { zoom: cy.zoom(), pan: { ...cy.pan() } }
  }
  const forget = (): void => {
    remembered = null
  }
  const fitAndRemember = (): void => {
    if (cy.destroyed()) return
    // A fit that did not happen (nothing visible) remembers nothing.
    if (fitVisible(cy)) remember()
  }
  cy.on(LAYOUT_FRAMED, remember)
  cy.on(FRAMING_RELEASED, forget)
  return {
    refitIfOurs: () => {
      if (cy.destroyed()) return
      if (!framingIsOurs({ zoom: cy.zoom(), pan: cy.pan() }, remembered)) return
      fitAndRemember()
    },
    fitAndRemember,
    forget,
    remembered: () => remembered,
    isOurs: () =>
      !cy.destroyed() &&
      framingIsOurs({ zoom: cy.zoom(), pan: cy.pan() }, remembered),
    dispose: () => {
      cy.removeListener(LAYOUT_FRAMED, remember)
      cy.removeListener(FRAMING_RELEASED, forget)
    },
  }
}

/** Fits `eles` below the toolbar band the canvas has recorded (#533). */
function fitReserved(cy: Core, eles: CollectionReturnValue, padding: number): void {
  const reservedTop = (cy.scratch(RESERVED_TOP) as number | undefined) ?? 0
  const reservedBottom = (cy.scratch(RESERVED_BOTTOM) as number | undefined) ?? 0
  const viewport = fitViewport(
    eles.boundingBox(),
    cy.width(),
    cy.height(),
    padding,
    reservedTop,
    { minZoom: cy.minZoom(), maxZoom: cy.maxZoom() },
    reservedBottom,
  )
  if (viewport === null) {
    cy.fit(eles, padding)
    return
  }
  cy.viewport(viewport)
}

/**
 * One layout run (ADR 0147): build the ELK graph for the collection, wait for
 * ELK, place the nodes through cytoscape's own `preset` layout - which fits
 * the collection and emits `layoutstop` exactly as the extension used to, so
 * the mount handler pins saved positions and records the framing unchanged -
 * and then, in a routed mode, draw ELK's routes on every edge whose two ends
 * are still where ELK put them. Saved positions have landed by then, so an
 * edge on a pinned node keeps the stylesheet's straight line.
 *
 * Every run first hands every edge back to the stylesheet: a route belongs to
 * the placement it was computed for, and the placement is about to change.
 *
 * Runs resolve in the order ELK finishes them, which is not the order they
 * were requested in when a view switch lands during a slow layout. The last
 * request wins: a run that finds a newer generation stamped on the instance
 * drops its answer, positions, routes and fit alike, rather than laying a
 * previous view's geometry over the current one's ids.
 */
/**
 * What a layout run is told about the arrangement record (ADR 0170): the pins
 * it must leave where they are, and where to report what it placed. Both are
 * read when the run LANDS, not when it started, so a run that began before a
 * drop still leaves the dropped box where it was dropped, and a run that lands
 * after a view switch reports to the view it was started for.
 */
export interface LayoutTicket {
  /** The standing pins, subject only to the explicit-cut overlap exception (#734). */
  readonly pins: () => {
    readonly positions: VisualLayoutPositions
    readonly routes: VisualLayoutRoutes
  } | null
  /** The run finished; `released` pins take their new place at a whole landing. */
  readonly landed: (placed: CollectionReturnValue, ids: ReadonlySet<string>, released?: ReadonlySet<string>) => void
}

/**
 * What a layout does to the viewport once its answer has landed (#636).
 * `frame` fits what is visible and says so (`LAYOUT_FRAMED`), which is what a
 * first open, a view switch, Direction, Layout mode, Discard and a filter
 * cleared on an unlaid view want: they replace what is drawn. `rescue` leaves
 * the viewport as the reviewer has it unless the result would be entirely off
 * screen, and then fits it with the rescue's margin; `keep` leaves it alone.
 */
export type LandingFraming = 'frame' | 'keep' | 'rescue'

/**
 * Asked once, when a layout's answer lands, so a pan or zoom made while ELK
 * was working counts (#636). A run with no answer always frames. A refresh
 * asks whether the framing on screen is still the canvas's own and frames only
 * then; a reviewer's viewport stays, rescued if it would show nothing.
 */
export type MayFit = () => LandingFraming

/** The answer a refresh gives: frame what is ours, rescue what is not. */
export const framesWhileOurs =
  (framing: { current: FramingTracker | null }): MayFit =>
  () =>
    framing.current?.isOurs() === true ? 'frame' : 'rescue'

/**
 * What the canvas remembers between the layouts that land (#636): the view its
 * viewport was last framed for. A first paint and a view that has just opened
 * frame whatever the reviewer's viewport was, because they replace what is
 * drawn; the same view's graph or answer arriving again keeps it.
 */
export interface LandingMemory {
  readonly framedView: string | null
}

export const NO_LANDING_MEMORY: LandingMemory = { framedView: null }

/**
 * A layout is about to land because of one of these, with the view of the
 * picture on screen (ADR 0170: the view whose boxes are drawn, which is not the
 * active view while a newly opened view's answer is on its way).
 */
export type LandingEvent =
  /** The graph was rebuilt: a first paint, or a refresh or commit's model. */
  | { readonly kind: 'graph'; readonly pictureView: string }
  /**
   * The filter effect relaid out: a view, Direction or Layout change armed it
   * (`viewChanged`), or a structural answer landed. `queryKey` and
   * `previousQueryKey` are the query it answers and the one answered before.
   */
  | {
      readonly kind: 'matched'
      readonly pictureView: string
      readonly previousPictureView: string
      readonly queryKey: string | undefined
      readonly previousQueryKey: string | undefined
      readonly viewChanged: boolean
    }

export interface LandingDecision {
  /** True: leave a reviewer's viewport alone (`framesWhileOurs`); false: frame. */
  readonly keeps: boolean
  readonly memory: LandingMemory
}

/**
 * The one place that says whether a layout that is landing may leave the
 * reviewer's viewport (#636), called by both effects so they cannot disagree.
 * A refresh's model and its filter answer reach the canvas in either order and
 * in different renders, and each asks the same thing: has this view been
 * framed already? The memory is stamped at the first landing for a view (the
 * first paint, the open of a view, a Direction or Layout change), not when the
 * graph happens to be rebuilt, so the first refresh after a view opens is a
 * refresh and not a first paint.
 */
export const decideLanding = (
  memory: LandingMemory,
  event: LandingEvent,
): LandingDecision => {
  if (event.kind === 'graph') {
    const keeps = memory.framedView !== null && memory.framedView === event.pictureView
    return { keeps, memory: keeps ? memory : { framedView: event.pictureView } }
  }
  const keeps =
    memory.framedView !== null &&
    !event.viewChanged &&
    event.queryKey !== undefined &&
    event.queryKey === event.previousQueryKey &&
    event.pictureView === event.previousPictureView
  return { keeps, memory: keeps ? memory : { framedView: event.pictureView } }
}

/**
 * What a rebuild left behind while its layout is out (#726), kept on the canvas
 * until a run lands or finds nothing to lay out: where every box was before
 * (the record's pins, then the places on screen, read once, before the
 * rebuild), the boxes that have no place anywhere, and the boxes the standing
 * filter answer hid, which wait on the origin as a rebuild has always left
 * them.
 */
interface Rebuilt {
  /** The incoming picture is withheld; its boxes still have their carried places. */
  readonly picture?: true
  readonly places: Places
  readonly unplaced: ReadonlySet<string>
  readonly held: Set<string>
  /**
   * True while the view the host asked for has not answered (#726): a layout
   * that lands now is the previous view's or the whole model's, and the boxes
   * stay unpainted for the view's own landing.
   */
  readonly hold: () => boolean
  /** The one timer of the wait: it reveals what is there when no layout has ended the wait. */
  readonly timer: ReturnType<typeof setTimeout>
  /** Clears the timer when the canvas is destroyed, so no wait outlives its instance. */
  readonly onDestroy: () => void
}

// The scratch key the canvas keeps its one answer to "has the view the host
// asked for answered yet?" under (#726), set once when the canvas is made.
const VIEW_PENDING = '_viewPending'
const FIRST_OPEN_ENDED = '_firstOpenEnded'

/** Named views and unfiltered All subjects are destinations; an unowned query is not. */
export const viewIdentity = (viewId: string, filtered: boolean): string | null =>
  viewId !== '' ? `view:${viewId}` : filtered ? null : 'all'

/** A same-view answer or query edit is not a switch, nor is the first open. */
export const isViewSwitch = (before: string | null, after: string | null, firstOpenEnded: boolean): boolean =>
  firstOpenEnded && after !== null && before !== after

/**
 * Whether the view the host asked for has yet to answer (#726): a view is
 * asked for, and the picture on screen is not its own yet. `activeViewId` moves
 * when the view is opened; the picture's view moves a commit or more later,
 * with the view's own filter answer.
 */
export function viewPending(activeViewId: string, pictureViewId: string): boolean {
  return activeViewId !== '' && pictureViewId !== activeViewId
}

/**
 * Records, once, how this canvas asks whether the view it was opened for has
 * answered (#726). Every wait reads it from here, so no call site passes it on
 * and none can forget to. The predicate is read when a layout lands, never when
 * the wait starts, because the host opens its view a commit after the canvas
 * has its model.
 */
export function setViewPending(cy: Core, pending: () => boolean): void {
  cy.scratch(VIEW_PENDING, pending)
}

/**
 * How long boxes wait for a layout before they are drawn where they are (#726).
 * One bound for every run, first open included, counted from the rebuild that
 * made them wait. The slowest layout measured working is 1500 ms (ELK slowed in
 * tests; a 200-box model takes 113 to 174 ms), so a bound of 3000 ms does not
 * cut a slow layout short, and shows a boxes-at-the-origin stack for a layout
 * that never answers no later than 3 s after it was asked for.
 */
export const REVEAL_AFTER_MS = 3000

/**
 * Starts the wait a rebuild or a first open leaves (#726), ending the one a
 * newer rebuild replaces. The timer reveals the boxes where they stand when no
 * run has ended the wait, and a layout that answers later lands as usual.
 */
function startWait(cy: Core, rebuilt: Omit<Rebuilt, 'timer' | 'onDestroy' | 'hold'>): void {
  const firstOpenEnded = cy.scratch(FIRST_OPEN_ENDED) === true
  const picture = rebuilt.picture ?? (cy.scratch(REBUILT) as Rebuilt | undefined)?.picture
  endWait(cy)
  // Replacing a wait has not revealed its picture, including on the first open.
  cy.scratch(FIRST_OPEN_ENDED, firstOpenEnded)
  const timer = setTimeout(() => stripUnplaced(cy), REVEAL_AFTER_MS)
  // A canvas that is destroyed takes its wait with it: nothing outside has to
  // remember to end it.
  const onDestroy = () => clearTimeout(timer)
  cy.one('destroy', onDestroy)
  const hold = (cy.scratch(VIEW_PENDING) as (() => boolean) | undefined) ?? (() => false)
  cy.scratch(REBUILT, { ...rebuilt, ...(picture ? { picture } : {}), hold, timer, onDestroy } satisfies Rebuilt)
  if (picture) cy.elements().addClass(PICTURE_WAITING)
}

/** Withholds paint only, sharing the current rebuild's places and the one wait. */
export function startPictureWait(cy: Core): void {
  const waiting = cy.scratch(REBUILT) as Rebuilt | undefined
  startWait(cy, {
    places: waiting?.places ?? new Map(),
    unplaced: waiting?.unplaced ?? new Set(),
    held: waiting?.held ?? new Set(),
    picture: true,
  })
}

/**
 * A first open: no box has a place, so none is drawn until a layout has placed
 * it (#726). While the view the host asked for has yet to answer (the canvas's
 * `viewPending`), the landing of the whole model's layout positions and frames
 * as it always did and keeps the boxes unpainted for the view's own landing.
 */
export function startFirstOpenWait(cy: Core): void {
  const everyone = new Set(cy.nodes().map((node) => node.id()))
  startWait(cy, { places: new Map(), unplaced: everyone, held: new Set() })
  markUnplaced(cy, everyone)
}

/** Ends the timer and any paint-only withhold; stripUnplaced reveals unplaced boxes. */
export function endWait(cy: Core): void {
  const waiting = cy.scratch(REBUILT) as Rebuilt | undefined
  if (waiting !== undefined) {
    clearTimeout(waiting.timer)
    cy.off('destroy', waiting.onDestroy)
    if (waiting.picture) cy.elements().removeClass(PICTURE_WAITING)
  }
  cy.scratch(FIRST_OPEN_ENDED, true)
  cy.removeScratch(REBUILT)
}

/**
 * Every box and edge a layout has just placed is drawn from here on (#726).
 * Called by the run that landed, in the task that placed the boxes, by a run
 * that failed (a class that nothing removes is a box nobody sees) and by the
 * timer of the wait.
 */
export function stripUnplaced(cy: Core): void {
  cy.elements().removeClass(UNPLACED)
  endWait(cy)
}

/**
 * Marks these boxes, where they are visible, and the visible edges that touch
 * them, as having no place yet (#726). Called after the filter has been
 * applied: a box the filter hides is not part of any frame, and is left as it
 * always was, so nothing can be left unpainted by a filter that clears later.
 */
export function markUnplaced(cy: Core, ids: ReadonlySet<string>): void {
  if (ids.size === 0) return
  const boxes = cy.nodes().filter((node) => ids.has(node.id()) && node.visible())
  boxes.addClass(UNPLACED)
  boxes.connectedEdges().filter((edge) => edge.visible()).addClass(UNPLACED)
}

/**
 * A filter answer that arrives while a rebuild's layout is out (#726). Called
 * only where a layout is asked for right after, so the class has a run to end it.
 *
 * A box the answer shows that the rebuild hid is put where the rebuild's own
 * record of places says (the pin, or where it stood on screen); with no place
 * there it is parked as `withPlaces` parks a box with no place (among its
 * placed siblings, else at its container's place, else at the mean of the
 * drawing) and marked, and the layout that answer asks for places it. Nothing
 * else is moved, and nothing is read from a live position the rebuild touched.
 *
 * Outside such a window (no rebuild waiting on its layout) it does nothing.
 */
export function markWaiting(cy: Core): void {
  const rebuilt = cy.scratch(REBUILT) as Rebuilt | undefined
  if (rebuilt === undefined) return
  const shown = cy.nodes().filter((node) => rebuilt.held.has(node.id()) && node.visible())
  if (shown.nonempty()) {
    const boxes: Parkable[] = []
    cy.nodes()
      .filter((node) => node.visible())
      .forEach((node) => {
        const parent = node.parent()
        boxes.push({ id: node.id(), parent: parent.nonempty() ? parent.first().id() : null })
      })
    const showing = new Set(shown.map((node) => node.id()))
    // Every spot is worked out before any box moves.
    const spots = boxes
      .filter((box) => showing.has(box.id))
      .map((box) => [box.id, rebuilt.places.get(box.id) ?? parkedAt(box, boxes, rebuilt.places)] as const)
    for (const [id, at] of spots) {
      cy.getElementById(id).position({ x: at.x, y: at.y })
      rebuilt.held.delete(id)
    }
  }
  markUnplaced(cy, rebuilt.unplaced)
}

/**
 * Runs `read` with the boxes that have no place left out of the drawing, the
 * way `display: none` leaves them out (#726): a photograph of the canvas takes
 * the bounds of every element that is not display-none, and an invisible box
 * parked at the origin would put a blank margin round the picture. Only the
 * elements that are drawn when it starts are touched (a drawn element has the
 * display `element`, which is what it is given back, and a `read` that throws
 * gives them back too); a box the filter hides keeps the display it has.
 */
export function withoutUnplaced<T>(cy: Core, read: () => T): T {
  const parked = cy.elements(`.${UNPLACED}, .${PICTURE_WAITING}`).filter((ele) => ele.visible())
  if (parked.empty()) return read()
  parked.style('display', 'none')
  try {
    return read()
  } finally {
    parked.style('display', 'element')
  }
}

/**
 * The photograph of what is drawn: with the boxes still waiting left out of its
 * bounds, and `null` when nothing is drawn, so the menu writes no file (a canvas
 * with nothing in it gives a 0-byte image) (#726).
 */
export function drawnPicture(cy: Core, take: () => string): string | null {
  return withoutUnplaced(cy, () =>
    cy.elements().filter((ele) => ele.visible()).empty() ? null : take(),
  )
}

/**
 * Where the boxes the reviewer can see are, read before a rebuild takes them
 * away (#726). Only boxes that are visible and have a place: a hidden box keeps
 * whatever coordinate an earlier picture left it, and a parked one has none.
 */
export function placesOnScreen(cy: Core): Places {
  const places = new Map<string, { x: number; y: number }>()
  cy.nodes()
    .filter((node) => node.visible() && !node.hasClass(UNPLACED))
    .forEach((node) => {
      const { x, y } = node.position()
      places.set(node.id(), { x, y })
    })
  return places
}

/**
 * The element rebuild of a refresh, a commit and a fold (#726): the same
 * remove and add as ever, except that each box is added where it stood (the
 * record's pin first, the canvas's place second), the routes the edges had are
 * drawn again on the edges whose two ends have not moved, and a box with no
 * place anywhere is parked and not painted until a layout places it. The
 * places it read are kept in `Rebuilt`, for the filter answer that may show a
 * box the filter hides now.
 * `filter` applies the standing filter to the rebuilt elements, and runs
 * before the boxes are marked so that only a visible box can wear the mark.
 */
export function rebuildElements(
  cy: Core,
  definitions: readonly ElementDefinition[],
  pins: Readonly<Record<string, { readonly x: number; readonly y: number }>> | undefined,
  filter: () => void,
): void {
  const onScreen = placesOnScreen(cy)
  const routes = buildRouteMap(cy.edges())
  const merged = mergePlaces(onScreen, pins)
  const { elements, unplaced } = withPlaces(definitions, merged)
  cy.elements().remove()
  cy.add(elements)
  filter()
  // A box the filter hides is no part of any frame, and stays on the origin as
  // a rebuild has always left it: a place it was only carried to would let an
  // edge to it take a route, and the record save one nobody draws.
  const held = new Set<string>()
  cy.nodes()
    .filter((node) => !node.visible() && !node.isParent())
    .forEach((node) => {
      node.position({ x: 0, y: 0 })
      held.add(node.id())
    })
  startWait(cy, { places: merged, unplaced, held })
  markUnplaced(cy, unplaced)
  if (Object.keys(routes).length === 0) return
  // Eligible where both ends are where the route was computed for: a box the
  // record moved is on its pinned place and its edges stay straight until the
  // layout draws them.
  applySavedRoutes(cy, routes, Object.fromEntries(onScreen))
}

async function runLayout(
  eles: Core | CollectionReturnValue,
  direction: LayoutDirection,
  mode: LayoutMode,
  showKindLabels: boolean,
  ticket?: LayoutTicket,
  mayFit?: MayFit,
): Promise<void> {
  const cy: Core = 'elements' in eles ? eles : eles.cy()
  const collection = 'elements' in eles ? eles.elements() : eles
  if (collection.nodes().empty()) {
    // An empty intermediate picture is not an empty destination (#727): its
    // answer may still be out, or the quick filter may hide its members.
    const waiting = cy.scratch(REBUILT) as Rebuilt | undefined
    const members = viewNodeIds(cy)
    if (waiting?.picture && (waiting.hold() || (members === null ? cy.nodes().nonempty() : members.size > 0))) return
    // Outside a switch, or for a settled empty destination, no run follows (#726).
    endWait(cy)
    return
  }
  // Withhold ancestor-descendant edges from ELK; see `nestedPairEdges`.
  const degenerate = nestedPairEdges(collection)
  const forLayout = degenerate.empty()
    ? collection
    : collection.difference(degenerate)
  const generation =
    ((cy.scratch(LAYOUT_GENERATION) as number | undefined) ?? 0) + 1
  cy.scratch(LAYOUT_GENERATION, generation)
  // Reported in a `finally`: a layout that threw after it had placed the boxes
  // (routing refusing a graph) still placed them, and what is on screen is what
  // the record is told. A run that was superseded, or that failed before it
  // placed anything, reports nothing.
  let ids: ReadonlySet<string> | null = null
  let released: ReadonlySet<string> | undefined
  try {
    const { graph, reversed } = buildElkGraph(forLayout, {
      direction,
      mode,
      showKindLabels,
    })
    const laid = await layoutWithElk(graph)
    if (cy.destroyed() || cy.scratch(LAYOUT_GENERATION) !== generation) return
    const placement = readElkLayout(laid, reversed)
    // Every run first hands every edge back to the stylesheet: a route belongs
    // to the placement it was computed for, and the placement changes now.
    clearEdgeRoutes(cy.edges())
    forLayout
      .layout({
        name: 'preset',
        // A node ELK did not place (a container, whose box cytoscape derives
        // from its children) is left alone: `preset` skips a null.
        positions: (node: NodeSingular) => placement.nodes.get(node.id()) ?? null,
        // Fitted below, not here: the layout's own fit knows nothing of the
        // toolbar band (#533).
        fit: false,
        animate: false,
      } as unknown as cytoscape.LayoutOptions)
      .run()
    // The record's pins, read now: a box dropped while this run waited for ELK
    // is where it was dropped, and a pinned box is never moved by a layout
    // (ADR 0170, rule 4). The run fits after this, around the pinned positions
    // too, and says so with `LAYOUT_FRAMED` (#619).
    const pins = ticket?.pins() ?? null
    if (pins !== null) released = applySavedPositions(cy, pins.positions)
    ids = new Set(
      forLayout
        .nodes()
        .filter((node: NodeSingular) => node.isParent() || placement.nodes.has(node.id()))
        .map((node: NodeSingular) => node.id()),
    )
    // The nodes are placed either way. Without the fit the viewport is left
    // exactly as the reviewer has it, and `LAYOUT_FRAMED` is not said, so the
    // canvas does not come to think the framing on screen is its own (#636).
    const landing = mayFit === undefined ? 'frame' : mayFit()
    if (landing === 'frame') {
      fitReserved(cy, forLayout, FIT_PADDING)
      cy.emit(LAYOUT_FRAMED)
    } else if (landing === 'rescue') {
      rescueIfOffScreen(cy)
    }
    if (!routesEdges(mode)) return
    // A compound's own position refreshes lazily; every endpoint offset below is
    // measured against the box that will actually be drawn.
    ;(cy.nodes() as unknown as { updateCompoundBounds(force: boolean): void })
      .updateCompoundBounds(true)
    applyEdgeRoutes(
      cy,
      placement,
      (edge) => placedByElk(edge.source(), placement) && placedByElk(edge.target(), placement),
    )
    // Then the routes the saved layout kept, on the edges the pin left
    // unrouted: an edge between two pinned subjects draws the route it was
    // saved with, and only an edge touching a subject the reader has since
    // moved stays on the straight line (ADR 0147).
    if (pins !== null) applySavedRoutes(cy, pins.routes, pins.positions)
  } finally {
    // A run that failed, or landed with its boxes hidden, must not leave a box
    // unpainted for good (#726). A superseded run leaves it to the newer one. A
    // first open's landing over the whole model, while the view the host asked
    // for has not answered, leaves them for the view's own landing: the wait's
    // timer is what ends it if that never comes.
    if (!cy.destroyed() && cy.scratch(LAYOUT_GENERATION) === generation) {
      const waiting = cy.scratch(REBUILT) as Rebuilt | undefined
      if (!(ids !== null && waiting?.hold() === true)) stripUnplaced(cy)
    }
    if (ids !== null && !cy.destroyed()) ticket?.landed(forLayout, ids, released)
  }
}

/**
 * Edges whose two ends are nested one inside the other (#439).
 *
 * Composition maps onto cytoscape's compound `parent`, so a pair that also
 * carries any OTHER relationship produces an edge from a container to its own
 * child. ELK cannot lay that out: measured on a five-concept model, the
 * container and its child render and **every unrelated node loses its
 * geometry** - 543 painted samples in a 124x64 box against 10,612 in 832x452
 * for the same model with the second edge removed. Nothing warns, because the
 * model is legal and compiles clean.
 *
 * It is not about which kind the second edge is. `realization` was the
 * field report; `serving` on the same pair reproduces byte-identically.
 * Anything drawn between an ancestor and its descendant does it.
 *
 * These edges are withheld from the layout AND from the picture (ADR 0147,
 * superseding ADR 0139's "never from the graph"): ADR 0139 believed cytoscape
 * drew them between their endpoints, and it does not - it files a
 * parent-to-member edge as a compound loop and computes no geometry, so they
 * had been vanishing silently. `applyFilter` now hides them on purpose. The
 * relationship stays in the model and the fact panel; the nesting stays too,
 * which is the point, since both claims are legitimate and the alternative
 * was to throw the nesting away like the anomalies `resolveNestingParents`
 * handles.
 */
const nestedPairEdges = (
  collection: CollectionReturnValue,
): CollectionReturnValue => {
  const parentOf = new Map<string, string>()
  collection.nodes().forEach((node) => {
    const parent = node.parent()
    if (parent.length > 0) parentOf.set(node.id(), parent.first().id())
  })
  if (parentOf.size === 0) return collection.edges().filter(() => false)
  return collection
    .edges()
    .filter((edge) =>
      spansNesting(edge.source().id(), edge.target().id(), parentOf),
    )
}


// Positions come from whatever layout last ran, which packed a different set
// of nodes into one shared coordinate space. Reusing those positions for a
// disjoint visible subset leaves it scattered across the old span - relaying
// out just the visible collection gives each view a fresh, compact layout
// instead. The run's own fit re-frames the viewport to the result, and an
// empty visible collection resolves at once without asking ELK anything, so
// callers never need to guard against "the new view matched nothing".
export function relayoutVisible(
  cy: Core,
  direction: LayoutDirection,
  mode: LayoutMode = DEFAULT_LAYOUT,
  showKindLabels: boolean = true,
  ticket?: LayoutTicket,
  mayFit?: MayFit,
): Promise<void> {
  return runLayout(
    cy.elements(':visible'),
    direction,
    mode,
    showKindLabels,
    ticket,
    mayFit,
  )
}

/**
 * Relayout after a fold change, keeping the toggled box where the reader last
 * saw it (#473).
 *
 * A fold changes the element set, so a fit alone will not do — the graph has to
 * be placed again. But the reader's eye is on the box they just clicked, and a
 * layout that moves it across the screen costs them their place. So: lay out,
 * then move the VIEWPORT so the toggled node is under the screen position it
 * had, and re-frame ONLY if that leaves the changed region off-viewport. No box
 * is moved after the layout placed it, so a position the canvas holds or saves
 * afterwards is in the layout's own coordinate frame (ADR 0170); sliding the
 * boxes put the anchor at its old place in the drawing, which is not its old
 * place on screen once the layout's fit has moved the viewport, and left the
 * folded box off the canvas.
 *
 * The layout itself is the ORDINARY one (ADR 0121's NETWORK_SIMPLEX). ELK's
 * INTERACTIVE placement was proposed for this and MEASURED AND REJECTED: on the
 * reference Landscape it moved untouched nodes a median of 1156px on a fold and
 * 2799px on an unfold, against a gate of one node width, and raised crossings
 * where network simplex lowered them. Anchoring is what actually keeps the
 * reader's place; the placement strategy did not help. Table in ADR 0143.
 *
 * `anchorScreen` is where the toggled box was on screen before the caller
 * rebuilt the elements (a rebuilt box has no place yet to be read from). Left
 * out, the anchor is read from the canvas as it stands at the call.
 *
 * A run that a newer layout superseded while it waited moves nothing: the
 * newer run framed the canvas itself, and a pan on top of that frame is not the
 * reader's place.
 *
 * Returns whether it re-framed, so a caller can record a framing this actually
 * produced rather than one it assumed.
 */
export async function relayoutAfterFold(
  cy: Core,
  direction: LayoutDirection,
  mode: LayoutMode,
  showKindLabels: boolean,
  anchorId: string | null,
  ticket?: LayoutTicket,
  anchorScreen?: { readonly x: number; readonly y: number } | null,
  mayFitUnanchored?: MayFit,
): Promise<boolean> {
  const found = anchorId === null ? null : cy.getElementById(anchorId)
  // A parked box, or a withheld incoming picture, has no screen place to anchor.
  const anchor = found !== null && (found.hasClass(UNPLACED) || found.hasClass(PICTURE_WAITING)) ? null : found
  const before =
    anchorScreen !== undefined
      ? anchorScreen
      : anchor !== null && anchor.nonempty()
        ? { ...anchor.renderedPosition() }
        : null
  // Awaited, so the anchor is read from the finished layout. Layout has
  // always resolved asynchronously, and before ADR 0147 this read it before
  // ELK had run: the pan below never fired.
  // An anchored fold never fits (#636): the pan below is its framing, and the
  // scale the reviewer has stays. A fold with no anchor (fold all, unfold all)
  // frames as the caller says, which the canvas answers with "only while the
  // framing is still ours".
  const mayFit: MayFit | undefined =
    anchorId !== null && anchor !== null && anchor.nonempty()
      ? () => 'keep'
      : mayFitUnanchored
  const run = relayoutVisible(cy, direction, mode, showKindLabels, ticket, mayFit)
  // Stamped by the call above, before it first waited.
  const generation = cy.destroyed() ? undefined : cy.scratch(LAYOUT_GENERATION)
  await run
  if (cy.destroyed() || cy.scratch(LAYOUT_GENERATION) !== generation) return false
  const anchored = before !== null && anchor !== null && anchor.nonempty()
  if (anchored) {
    const after = anchor.renderedPosition()
    const dx = before.x - after.x
    const dy = before.y - after.y
    // The viewport moves, never a box: nothing moves relative to anything
    // else, the layout ELK produced is kept exactly, and the positions the
    // canvas holds stay the ones the layout (or a drop) gave them. Routes are
    // untouched.
    if (dx !== 0 || dy !== 0) cy.panBy({ x: dx, y: dy })
  }
  const rescued = rescueIfOffScreen(cy)
  // The anchor's viewport, rescued or not, is no fit of what is drawn: the
  // layout's fit was remembered before the slide, so forget it (#619).
  if (anchored) cy.emit(FRAMING_RELEASED)
  return rescued
}

/** A rectangle in model coordinates, as Cytoscape's `boundingBox` and `extent` give. */
export interface ViewBox {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

/**
 * Whether none of these boxes meets the viewport (#636). A box that touches it
 * by a pixel is in view; no boxes at all is nothing in view.
 */
export const nothingInView = (boxes: readonly ViewBox[], extent: ViewBox): boolean =>
  !boxes.some(
    (box) =>
      box.x2 >= extent.x1 &&
      box.x1 <= extent.x2 &&
      box.y2 >= extent.y1 &&
      box.y1 <= extent.y2,
  )

/**
 * The boxes a reader can be looking at: every visible node that is drawn as a
 * box of its own, the body without its label. An expanded compound is not one:
 * its box spans the gaps between its children, so a reviewer zoomed into an
 * empty gap is inside it and sees nothing, which is what this is asked about. A
 * folded compound, and a compound whose children are all hidden, is a box. An
 * edge is not: a stub of one in view shows the reviewer nothing to read.
 */
function boxesInDrawing(cy: Core): ViewBox[] {
  return cy
    .nodes(':visible')
    .filter((node: NodeSingular) => node.children(':visible').empty())
    .map((node: NodeSingular) =>
      node.boundingBox({ includeLabels: false, includeOverlays: false }),
    )
}

// Fit only when what the reader can see is gone: no box of the drawing meets
// the viewport. A reader who can still see a box, or who is looking at what
// they changed, does not want the viewport moved. The test is each box, not the
// drawing's bounding box, which contains the viewport of a reviewer zoomed into
// a gap or onto a box that was removed. The 40 is this rescue's own margin
// since #474 (no reason recorded); it is not the Fit button's, which pads like a
// layout does.
export function rescueIfOffScreen(cy: Core): boolean {
  const visible = cy.elements(':visible')
  if (visible.empty()) return false
  const boxes = boxesInDrawing(cy)
  if (!nothingInView(boxes.length > 0 ? boxes : [visible.boundingBox()], cy.extent())) {
    return false
  }
  fitReserved(cy, visible, 40)
  return true
}

// Re-frames the viewport around what is visible without moving a single node.
// A quick-filter keystroke changes visibility only: the survivors keep the
// positions the last layout (or the reviewer's own drag) gave them, but at
// register scale those positions can sit anywhere in the old framing, off the
// viewport or a few pixels tall, indistinguishable from an empty canvas
// (#307). A FIT is the least destructive operation that brings them into
// view: deliberately not `relayoutVisible`, which would repack the graph and
// discard dragged positions on every keystroke. Returns whether it fitted, so
// the caller records only a framing this function actually produced; nothing
// visible means nothing to frame, and the shell's empty-state pill is what
// explains a blank canvas.
export function fitVisible(cy: Core): boolean {
  // A box with no place yet (#726) is not there to frame; at a first open
  // nothing is, and a Fit then does nothing rather than frame the origin.
  // A withheld incoming picture likewise has no drawing to fit (#727).
  const visible = cy.elements(':visible').not(`.${UNPLACED}, .${PICTURE_WAITING}`)
  if (visible.empty()) return false
  fitReserved(cy, visible, FIT_PADDING)
  return true
}

// `dragfree` fires once per drag (unlike `position`, which fires on every
// intermediate frame), so it is the natural trigger for a layout save - but a
// reviewer repositioning several nodes in quick succession should still
// coalesce into one save carrying the final layout, not one write per node.
export const DRAG_SAVE_DEBOUNCE_MS = 500

// Where a collection of nodes is right now, keyed by subject id. Read for the
// boxes a DROP moved and for the boxes a finished layout placed, which are
// facts about those boxes at that moment; a save never reads the canvas (ADR
// 0170), it writes the record those two fill.
export function positionsOf(nodes: NodeCollection): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {}
  nodes.forEach((node) => {
    const { x, y } = node.position()
    positions[node.id()] = { x, y }
  })
  return positions
}

// Pins every drawn node the sidecar names to its saved position; a node the
// sidecar doesn't mention keeps wherever the layout run that just finished
// placed it. Runs after layout completes - there is no per-node "leave this
// one alone" hook in `nodeLayoutOptions`, so overriding the finished result
// is the only way to keep a subset fixed while ELK freely places the rest.
//
// Only drawn nodes: a sidecar entry for a subject the active view does not
// currently draw is inert (#273). A hidden node keeps coordinates from
// whatever full-graph layout last placed it, so re-pinning it to a sidecar
// written against a canvas sized for the whole model plants stale positions
// that the next whole-canvas drag-save would immortalise. `visible()` is the
// same judgement `relayoutVisible` scopes by (and returns true wholesale on a
// style-disabled instance, where nothing is ever hidden).
//
// Leaves only (#507). A box's centre is derived from its members, and cytoscape
// answers a box being positioned by translating every member by the difference
// between the derived centre and the asked one. The sidecar's box entry was
// read off the canvas at save time, when the drag had already changed the
// box's extent, so it differs from the centre the pinned members derive by a
// few pixels; pinning the box then moved every member by exactly that, off
// their saved places and out of their routes: 7.8 px and 28 routes on the
// reference API tiers. Pinning the members pins the box. A folded box is not a
// parent by the time this runs, `applyFilter` having detached its hidden
// members, so it is pinned like the leaf it is drawn as.
// A cut-away descendant can leave an old derived centre looking like a leaf
// pin. Only the overlap exception in ADR 0170 releases it; no file role is
// inferred, and a whole landing records the resulting place (#734).
export function applySavedPositions(cy: Core, saved: VisualLayoutPositions | undefined): ReadonlySet<string> {
  const released = new Set<string>()
  if (saved === undefined) return released
  const candidates = new Map<string, NodeSingular[]>()
  cy.nodes().forEach((node) => {
    if (!node.visible() || node.isParent()) return
    const position = saved[node.id()]
    if (position === undefined) return
    const cut = node.data('cutAwayIds') as readonly string[] | undefined
    const descendants = node.hasClass('folded') ? [] : (cut ?? []).flatMap(id => {
      const descendant = cy.getElementById(id)
      return descendant.nonempty() && descendant.visible() ? [descendant as NodeSingular] : []
    })
    if (descendants.length > 0) candidates.set(node.id(), descendants)
    else node.position(position)
  })
  const bounds = (node: NodeSingular) => node.boundingBox({ includeLabels: false, includeOverlays: false })
  const overlaps = (a: cytoscape.BoundingBox12, b: cytoscape.BoundingBox12): boolean =>
    Math.min(a.x2, b.x2) > Math.max(a.x1, b.x1) &&
    Math.min(a.y2, b.y2) > Math.max(a.y1, b.y1)
  // Stage every pin before resolving releases: a later candidate may keep its
  // pin, and an earlier release must clear that final shape too.
  const automaticPlaces = new Map([...candidates.keys()].map(id =>
    [id, { ...cy.getElementById(id).position() }] as const))
  for (const id of candidates.keys()) cy.getElementById(id).position(saved[id]!)
  // Descendants first, including detached containers whose bounds derive from
  // their pinned leaves. Then an ancestor is tested against their final boxes.
  for (const [id, descendants] of [...candidates].sort((a, b) => a[1].length - b[1].length)) {
    const node = cy.getElementById(id) as NodeSingular
    const automatic = automaticPlaces.get(id)!
    if (!descendants.some(part => overlaps(bounds(node), bounds(part)))) continue
    released.add(id)
    node.position(automatic)
    const others = cy.nodes(':visible').difference(node.union(node.ancestors()))
    if (others.nodes().map(part => bounds(part)).some(box => overlaps(bounds(node), box))) {
      // Only released pins move. Clear unrelated shapes as well as cut-away
      // descendants, using all retained pins and earlier releases' final boxes.
      const right = Math.max(...others.nodes().map(part => bounds(part).x2))
      node.position({ x: automatic.x + right + FIT_PADDING - bounds(node).x1, y: automatic.y })
    }
  }
  return released
}

// Whether a saved layout is actually in force for what is on screen: the
// sidecar names at least one subject the active view draws. Derived from the
// view's own match set (`matchedIds ?? every node` - the same base
// `applyFilter` starts from) rather than from cytoscape's live visibility, so
// the indicator is a pure function of rendered state: computable with no
// canvas mounted, and never a stale flag some effect forgot to clear. The
// match set may also name relationships; the sidecar only ever names
// subjects, so those entries simply never intersect.
export function savedLayoutInForce(
  saved: VisualLayoutPositions | undefined,
  graphNodeIds: readonly string[],
  matchedIds: readonly string[] | null,
): boolean {
  if (saved === undefined) return false
  const drawn = matchedIds ?? graphNodeIds
  return drawn.some((id) => saved[id] !== undefined)
}

// A drop lands in the container's own coordinates; the graph lives in model
// coordinates under whatever pan and zoom are standing. One conversion,
// cytoscape's own rendered-to-model arithmetic, exported so the sum is a fact
// a test can state without a canvas to drop on.
export function modelPositionOf(
  rendered: { readonly x: number; readonly y: number },
  pan: { readonly x: number; readonly y: number },
  zoom: number,
): { readonly x: number; readonly y: number } {
  return { x: (rendered.x - pan.x) / zoom, y: (rendered.y - pan.y) / zoom }
}

export interface DragSaveHandle {
  /** Forgets a queued save for one view, without unbinding the drag listener. */
  readonly forget: (viewId: string) => void
  /** Cancels every queued save without unbinding the drag listener. */
  readonly cancelPending: () => void
  /**
   * Sends every queued save now, for a view switch or an unmount (#641). There
   * is nothing to check first: a drop is recorded the moment it happens, for
   * the view whose picture it was dropped on, and what is sent is that record
   * (ADR 0170), not whatever the canvas has become since. Does nothing when no
   * save is queued, so a switch or an unmount with no drag behind it writes
   * nothing.
   */
  readonly flush: () => void
  /** Unbinds the drag listener and cancels any queued save. */
  readonly dispose: () => void
}

// A host's callback or a save that fails is reported, never thrown. The delay
// used to throw inside a timer, which is a console error; a flush runs inside a
// React effect, where a throw removes the whole editor and the staged changes
// in it. Presentation never fails a session. Shared by the drag save and the
// view report (#655): `reportError` where the page has it, else the console.
export const reportHostFailure = (error: unknown): void => {
  if (typeof globalThis.reportError === 'function') globalThis.reportError(error)
  else console.error(error)
}

// Wires cytoscape's `dragfree` to a debounced save of the arrangement record.
// `drop` records the drop and answers which view's record it went into, or ''
// when it went into none (no picture of a view on screen yet, the unfiltered
// pseudo-view, a read-only editor); `send` writes that view's record. Both are
// read through functions so the component keeps this registration alive for its
// whole life and still acts on the current picture and the current prop.
//
// A burst of drops is one save per view, sent half a second after the last.
// A send that answers `false` or throws did not go (#660): the view stays
// queued, and the next flush sends it.
export function registerDragSave(
  cy: Core,
  drop: (node: NodeSingular) => string,
  send: (viewId: string) => boolean | void,
): DragSaveHandle {
  let timer: NodeJS.Timeout | null = null
  const queued = new Set<string>()
  const stop = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  const flush = () => {
    stop()
    for (const view of [...queued]) {
      try {
        if (send(view) !== false) queued.delete(view)
      } catch (error) {
        reportHostFailure(error)
      }
    }
  }
  const handler = (event: cytoscape.EventObject) => {
    const view = drop(event.target as NodeSingular)
    if (view === '') return
    queued.add(view)
    stop()
    timer = setTimeout(flush, DRAG_SAVE_DEBOUNCE_MS)
  }
  cy.on('dragfree', 'node', handler)
  return {
    forget: (view) => {
      queued.delete(view)
    },
    cancelPending: () => {
      stop()
      queued.clear()
    },
    flush,
    dispose: () => {
      cy.off('dragfree', 'node', handler)
      stop()
      queued.clear()
    },
  }
}

/**
 * A view that left the list takes its arrangement record and its queued save
 * with it (#668): the host would only refuse a save for a view it no longer
 * lists, and a later view with the same id must not start from a dead view's
 * drops. Answers the list now in force, to be handed back at the next frame.
 */
export const forgetViewsThatLeft = (
  known: ReadonlySet<string>,
  listed: readonly string[],
  arrangements: Arrangements,
  handle: Pick<DragSaveHandle, 'forget'> | null,
): { readonly left: readonly string[]; readonly known: ReadonlySet<string> } => {
  const next = viewsThatLeft(known, listed)
  for (const id of next.left) {
    // Forgotten whole, what was shown and sent included (#674).
    arrangements.forget(id)
    handle?.forget(id)
  }
  return next
}

// What the canvas knows about its boxes that the record needs and cannot know:
// which box is folded and what it stands for, and which is a container.
export const boxInfoOf = (cy: Core): BoxInfo => ({
  members: (id) => {
    const node = cy.getElementById(id)
    if (node.empty() || !node.hasClass('folded')) return []
    const inside = node.data('insideIds') as unknown
    return Array.isArray(inside) ? (inside as string[]) : []
  },
  isBox: (id) => cy.getElementById(id).isParent(),
})

/**
 * A layout run's ticket (ADR 0170). The pins are the record's for the view the
 * run was started for, read when the run lands. What the run placed is reported
 * to that same view, and only when it laid out the view's WHOLE OWN picture:
 * its own query and Responsibility setting, with no quick filter. A narrowed
 * picture, another view's picture or a filtered one places nothing in the
 * record, because the boxes it left out were not placed by it.
 */
export function arrangementTicket(
  cy: Core,
  arrangements: Arrangements,
  picture: Picture,
  quickFilterText: string,
): LayoutTicket {
  // A quick filter that says nothing hides nothing (`applyFilter` trims it), so
  // it is no narrowing for the record either (#662).
  const whole = picture.own && quickFilterText.trim() === ''
  // The view's own subjects, read as the picture is built, not when it lands.
  const inView = viewNodeIds(cy)
  return {
    pins: () => (picture.viewId === '' ? null : arrangements.pins(picture.viewId)),
    landed: (placed, ids, released) => {
      if (!whole || picture.viewId === '') return
      // A released pin moved an endpoint, and can resize its drawn ancestors.
      // Their saved routes have the old endpoints, just as after a drag.
      const edges = new Set<string>()
      for (const id of released ?? []) {
        const node = cy.getElementById(id)
        node.union(node.ancestors()).connectedEdges().forEach(edge => { edges.add(edge.id()) })
      }
      arrangements.placed(
        picture.viewId,
        positionsOf(placed.nodes().filter((node) => ids.has(node.id()))),
        inView,
        buildRouteMap(cy.edges()),
        boxInfoOf(cy),
        released === undefined || released.size === 0 ? undefined : { ids: released, edges },
      )
    },
  }
}

/**
 * Whether clearing the quick filter lays the view out (#662). A layout run
 * under a filter places nothing in the record (it did not draw the whole
 * view), and a filter keystroke never relayouts (#307), so a view first opened
 * under a filter is left with the boxes the filter hid at the stack positions
 * of an earlier picture and a record with no layout in it. Clearing the filter
 * is the moment the whole view is on screen again: one layout then, over its
 * own picture, only where this editor has not yet laid the view out. A view
 * that has a layout is never moved by a filter, typed or cleared.
 *
 * `laid` is the record's, and `picture` the one on screen: a panel or chat
 * picture is no view's own and its layout would place nothing.
 */
export function layOutOnFilterCleared(
  before: string,
  after: string,
  picture: Picture,
  laid: boolean,
): boolean {
  return (
    before.trim() !== '' &&
    after.trim() === '' &&
    picture.viewId !== '' &&
    picture.own &&
    !laid
  )
}

/**
 * A box was dropped: record it, and what its move moved, in the record of the
 * view whose picture is on screen. Returns that view, or '' when the drop is
 * recorded nowhere (no view's picture yet, the unfiltered pseudo-view, a
 * read-only editor, which records no drops).
 */
export function recordDrop(
  cy: Core,
  arrangements: Arrangements,
  picture: Picture,
  keepsDrops: boolean,
  node: NodeSingular,
): string {
  if (picture.viewId === '' || !keepsDrops) return ''
  // A dropped container moves its parts, and a part's drop moves its
  // container's derived centre: all of them are where the drop left them.
  const touched = node.union(node.ancestors()).union(node.descendants())
  arrangements.dropped(
    picture.viewId,
    positionsOf(touched.nodes()),
    new Set(touched.connectedEdges().map((edge) => edge.id())),
    boxInfoOf(cy),
  )
  return picture.viewId
}

/**
 * `MountedEditor.saveLayout()` (#642): save the record of the view whose
 * picture is on screen now, as a drop's save would. Answers whether a save went
 * to the host; it never asks the canvas whether it may (ADR 0170), so a layout
 * still running cannot spoil it and decides nothing here.
 *
 *  - A host connection that is down answers false FIRST, before anything in
 *    the record is touched: a frame sent into a dropped socket goes nowhere,
 *    and `save` marks the record as sent and clears the drops not yet in the
 *    file, so saving without sending would let a later host copy overwrite a
 *    drop that never reached it. A refusal changes nothing, queued drag save
 *    included.
 *  - No view's picture on screen (the unfiltered pseudo-view, a panel or chat
 *    filter, before the first answer) and a read-only editor answer false and
 *    write nothing. A picture that is a view's but not its own (an edited
 *    query) saves: the record is the view's whole arrangement whatever the
 *    canvas shows, and a narrowed layout never reaches it.
 *  - The record pins the view whole (`pinWhole`) and then goes out. A drag save
 *    still waiting out its delay for this view is taken out of the queue only
 *    AFTER the send has gone, so a send that throws or is refused leaves it
 *    queued and the drop is not lost; once sent the timer has nothing to say.
 *  - Every `false` leaves the record exactly as it was before the call: it is
 *    snapshotted first and put back when the send throws or goes nowhere, since
 *    the send marks it sent and clears the drops not yet in the file.
 *  - A send that throws is reported, never thrown, as a drag's is.
 */
export function saveRecordNow(
  arrangements: Arrangements,
  picture: Picture,
  keepsDrops: boolean,
  connected: boolean,
  handle: DragSaveHandle,
  send: (viewId: string) => boolean,
): boolean {
  if (!connected) return false
  const view = picture.viewId
  if (view === '' || !keepsDrops) return false
  // Taken before anything changes: a `false` from here on leaves the record as
  // it was, because the send below marks it sent and clears the unsent drops.
  const before = arrangements.snapshot(view)
  if (!arrangements.pinWhole(view)) return false
  let sent = false
  try {
    sent = send(view)
  } catch (error) {
    reportHostFailure(error)
  }
  if (!sent) {
    arrangements.restore(view, before)
    return false
  }
  handle.forget(view)
  return true
}

/**
 * A drop's save, sent (#660). `send` answers `false` where nothing went to a
 * host (the connection is down, or the view has no record), and may throw.
 * Either way the record is put back exactly as it was, as `saveRecordNow` puts
 * it back: sending marks the record as sent and takes its drops for sent, so a
 * save that went nowhere would let a later host copy replace a drop no file
 * ever held. Answers whether the save went; a throw is the caller's to report.
 */
export function sendDragSave(
  arrangements: Arrangements,
  view: string,
  send: (viewId: string) => boolean | void,
): boolean {
  const before = arrangements.snapshot(view)
  let sent = false
  try {
    sent = send(view) !== false
  } finally {
    if (!sent) arrangements.restore(view, before)
  }
  return sent
}

/** Where `watchHold` listens for a release the canvas itself never hears. */
export type HoldEnds = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

/**
 * What ends a hold besides the canvas saying `free`, and whether it is heard
 * on the way down (capture). The pointer ones are heard on the way down so
 * nothing on the page can swallow them. `blur` is not: heard on the way down,
 * the window would also be told of every field inside it losing focus.
 */
const HOLD_ENDS: ReadonlyArray<readonly [type: string, capture: boolean]> = [
  ['pointerup', true],
  ['pointercancel', true],
  ['blur', false],
  ['visibilitychange', false],
]

/**
 * Reports when a box is taken hold of and when it is let go (#667). Held is
 * reported at once. Let go is reported after the release has finished: the
 * canvas says `free` first and `dragfree` after it, in one go, and the drop is
 * recorded on `dragfree`, so whatever waited for the release finds the drop
 * already in the record. Answers a function that stops the watching.
 *
 * A release the canvas never hears (a cancelled touch, the window losing focus
 * with the button still down, the page hidden) would leave the hold on for
 * good and nothing would be drawn again, so `ends` (the window) ends it too.
 * Those are reported one task later, not one microtask: a real release reaches
 * the window as `pointerup` before the canvas has said `free` and `dragfree`,
 * in the same task, and a microtask would run between the two and draw before
 * the drop was recorded.
 */
export function watchHold(
  cy: Core,
  report: (held: boolean) => void,
  ends: HoldEnds | undefined = typeof window === 'undefined' ? undefined : window,
): () => void {
  let held = false
  let stopped = false
  let ending: ReturnType<typeof setTimeout> | undefined
  const say = (next: boolean): void => {
    if (stopped || next === held) return
    held = next
    report(next)
  }
  const notEnding = (): void => {
    if (ending !== undefined) clearTimeout(ending)
    ending = undefined
  }
  // A hold taken before the last one's end was reported is not ended by it.
  const grab = (): void => {
    notEnding()
    say(true)
  }
  const free = (): void => queueMicrotask(() => say(false))
  const end = (): void => {
    if (!held || ending !== undefined) return
    ending = setTimeout(() => {
      ending = undefined
      say(false)
    }, 0)
  }
  cy.on('grab', 'node', grab)
  cy.on('free', 'node', free)
  for (const [type, capture] of HOLD_ENDS) ends?.addEventListener(type, end, capture)
  return () => {
    stopped = true
    notEnding()
    cy.off('grab', 'node', grab)
    cy.off('free', 'node', free)
    for (const [type, capture] of HOLD_ENDS) ends?.removeEventListener(type, end, capture)
  }
}

/**
 * What the canvas is given to draw (#667). While a box is held it is what was
 * drawn when the hold began: a model change that arrives during the hold would
 * clear the boxes and build them again under the pointer, the held one
 * included, and the release would then record a box that is gone. The newest
 * props are drawn whole on the first render after the release, once, so
 * nothing that arrived is lost and nothing is applied twice. The callbacks are
 * never held back: they are the shell's, and the shell has moved on.
 */
export function drawnWhileHeld<P extends object>(held: boolean, latest: P, drawn: P): P {
  if (!held) return latest
  const kept = { ...drawn } as Record<string, unknown>
  const now = latest as Record<string, unknown>
  for (const key of new Set([...Object.keys(kept), ...Object.keys(now)])) {
    if (typeof kept[key] === 'function' || typeof now[key] === 'function') {
      if (key in now) kept[key] = now[key]
      else delete kept[key]
    }
  }
  return kept as P
}

const NO_HELD_FOLDS: Folds = { folded: [], unfolded: [] }

interface GraphCanvasProps {
  readonly graph: CanvasGraph
  readonly selectedId: string | null
  readonly onSelect: (id: string, type: 'node' | 'edge') => void
  /**
   * A right-click on the canvas, reported in VIEWPORT coordinates because the
   * menu is positioned against the window rather than against this container.
   * `id` is null for the background.
   */
  readonly onContextMenu: (
    target: { readonly type: 'node' | 'edge' | 'canvas'; readonly id: string | null },
    position: { readonly x: number; readonly y: number },
  ) => void
  readonly matchedIds: readonly string[] | null
  readonly excludedIds?: readonly string[]
  /**
   * The query `matchedIds` answers, as text (#636). An answer to the same query
   * for the same view is a re-delivery, which is what a host `refresh()` and a
   * commit cause; a different query is the reviewer's edit. Only the first
   * keeps a viewport the reviewer has moved.
   */
  readonly matchedQueryKey?: string
  readonly quickFilterText: string
  /** What draws as nesting in this view, in precedence order (ADR 0101). */
  readonly nesting: readonly NestingKind[]
  /** Subjects a diagnostic named, marked so a failure is visible where it is. */
  readonly faultedIds: ReadonlySet<string>
  /**
   * The host's per-subject marks (#314, ADR 0119), rendered as `deco-*`
   * classes the way faults are rendered. The map replaces wholesale on every
   * change; an empty map draws nothing, an unknown id marks nothing, and a
   * subject that is also faulted reads as faulted.
   */
  readonly decorations: DecorationMap
  readonly showLifecycle: boolean
  readonly showEvidence: boolean
  readonly showOwnership: boolean
  /** Whether responsibility edges draw (#557, ADR 0159); off hides them. */
  readonly showResponsibility: boolean
  readonly showNudges: boolean
  /** Open-question count per subject id, from the model's interrogation
   * overlay; an empty map (host shipped no overlay) draws no chips. */
  readonly openQuestionCounts: ReadonlyMap<string, number>
  /** The subject the next question is open for (#534); null marks nothing. */
  readonly nextQuestionSubjectId?: string | null
  /**
   * The band at the top of the canvas the host's toolbar overlays (#533), in
   * CSS px from the canvas's top edge to the toolbar's lower edge plus a
   * margin. Every fit keeps the graph below it. Zero when nothing overlays.
   */
  readonly reservedTop?: number
  /**
   * Which instances draw folded, and the memberships that let the canvas know
   * what is inside them (#473). Absent draws everything, which is what every
   * caller did before folding existed.
   */
  readonly folded?: ReadonlySet<string>
  readonly memberships?: readonly FoldMembership[]
  readonly activeViewId: string
  /**
   * Which way the active view runs its layers (#274, ADR 0121), from its
   * `presentation.direction`. A view that declares none is handed
   * `DEFAULT_DIRECTION`, so the canvas never has to decide what silence means.
   */
  readonly direction: LayoutDirection
  /**
   * How the active view arranges itself (ADR 0147): its `presentation.layout`
   * or the reviewer's pick on the canvas. A view that declares none is handed
   * `DEFAULT_LAYOUT` by the caller.
   */
  readonly layout: LayoutMode
  /** Whether an unnamed relationship is labelled with its reading (ADR 0147). */
  readonly showKindLabels: boolean
  /** Which dress the canvas wears (ADR 0148). */
  readonly stylePreset: StylePresetId
  /**
   * The arrangement record of every view (ADR 0170), one per editor and kept
   * by the shell so it outlives this canvas. What a layout places and what is
   * dropped go into it, and a save writes it; this canvas never reads its own
   * boxes to build one.
   */
  readonly arrangements: Arrangements
  /**
   * The ids of the views the model lists now. A view that was listed and is not
   * any more has its record and queued save forgotten (#668). Absent, nothing
   * is ever forgotten, which is what every caller did before.
   */
  readonly listedViewIds?: readonly string[]
  /**
   * What the host holds in each view's sidecar, for every view (ADR 0085). The
   * record adopts a copy only where it says something the editor has neither
   * loaded nor sent.
   */
  readonly hostedLayouts: Readonly<Record<string, VisualLayoutPositions>>
  readonly hostedRoutes: Readonly<Record<string, VisualLayoutRoutes>>
  readonly hostedFolds: Readonly<Record<string, Folds>>
  /**
   * Whose picture the standing filter answered: the view it belongs to and
   * whether it is that view's own. The record is written for THIS view, not for
   * `activeViewId`, which moves before the answer to its query lands.
   */
  readonly picture: Picture
  /** False for a read-only editor, which records no drops. */
  readonly keepsDrops: boolean
  /**
   * The record of this view is ready to write: the shell sends it. Answers
   * whether a frame went out (false when the record had nothing to send).
   */
  readonly onSaveLayout: (viewId: string) => boolean | void
  /**
   * The record took a copy of a view's sidecar that was news, and these are the
   * folds it now holds for that view (ADR 0170, slice 3). The shell decides
   * whether they apply: only to the view on screen, and not over folds the
   * person changed and has not saved. Optional: a shell that folds nothing
   * has nothing to do with it.
   */
  readonly onHostFolds?: (viewId: string, folds: Folds) => void
  /** Discard was pressed: the record of the view on screen is gone. */
  readonly onDiscardLayout?: () => void
  /**
   * A kind dropped from the palette (#295): the kind's label and the model
   * position under the pointer. Optional because only a shell with a palette
   * has anything to drop; a host without one never sees a drop at all - the
   * `dragover` acceptance is gated on the callback too, so a stray drag is
   * left to the browser's default refusal.
   */
  readonly onKindDrop?: (
    kindLabel: string,
    position: { readonly x: number; readonly y: number },
  ) => void
  /**
   * A way to take a picture of what is drawn, handed up once the instance
   * exists and withdrawn when it goes. The shell holds it so a menu item can
   * export a PNG without reaching into cytoscape itself; `null` means there is
   * no canvas to photograph, which is what the menu reads to stay honest. The
   * picture it takes is `null` when nothing is drawn yet (#726).
   * Handed with it, the Fit button's own fit, for a host's `fit()` (#619).
   */
  readonly onCanvasReady?: (
    png: (() => string | null) | null,
    fit?: () => void,
    saveNow?: (connected: boolean) => boolean,
  ) => void
  /** A box was taken hold of or let go (#667). `GraphCanvas` passes its own. */
  readonly onHold?: (held: boolean) => void
}

/**
 * The canvas as the shell mounts it: `GraphCanvasDrawing`, given nothing new to
 * draw while a box is held (#667, `drawnWhileHeld`).
 */
export function GraphCanvas(props: GraphCanvasProps): React.ReactElement {
  const [held, setHeld] = useState(false)
  const drawnRef = useRef(props)
  drawnRef.current = drawnWhileHeld(held, props, drawnRef.current)
  return <GraphCanvasDrawing {...drawnRef.current} onHold={setHeld} />
}

/**
 * GraphCanvas: renders a CanvasGraph using cytoscape with elk hierarchical layout.
 *
 * - Creates a cytoscape instance once on mount, destroys it on unmount
 * - Updates elements and reruns layout whenever the graph reference changes
 * - Applies layer-based coloring via the ArchiMate palette
 * - Wires node/edge tap handlers to call onSelect(id, type)
 * - Reflects selectedId prop as a visual highlight class on the matching element
 */
function GraphCanvasDrawing({
  graph,
  selectedId,
  onSelect,
  onContextMenu,
  matchedIds,
  matchedQueryKey,
  excludedIds,
  quickFilterText,
  nesting,
  faultedIds,
  decorations,
  activeViewId,
  direction,
  layout,
  showKindLabels,
  stylePreset,
  arrangements,
  listedViewIds,
  hostedLayouts,
  hostedRoutes,
  hostedFolds,
  picture,
  keepsDrops,
  onSaveLayout,
  onHostFolds,
  onDiscardLayout,
  onKindDrop,
  onCanvasReady,
  showLifecycle,
  showEvidence,
  showOwnership,
  showResponsibility,
  showNudges,
  openQuestionCounts,
  nextQuestionSubjectId = null,
  reservedTop = 0,
  folded,
  memberships,
  onHold,
}: GraphCanvasProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<Core | null>(null)
  // The record changes without a prop changing (a drop, a save, a layout
  // landing), and the "Saved layout in force" note is derived from it: this
  // asks for a render when it does.
  const [, redraw] = useState(0)
  const hostedRef = useRef<{ layouts: unknown; routes: unknown; folds: unknown } | null>(null)
  // The views whose host copy the record took in a render, not yet reported.
  const tookCopyRef = useRef<string[]>([])
  // A drop's save went nowhere (the connection was down), and the host has
  // shown its copies since (#660).
  const unsentRef = useRef(false)
  const hostSpokeRef = useRef(false)
  // The host's copies go into the record where they say something new. Done
  // while rendering, so the note is right on the first paint, and idempotent:
  // the record compares by content, so a frame that adds nothing changes nothing.
  if (
    hostedRef.current === null ||
    hostedRef.current.layouts !== hostedLayouts ||
    hostedRef.current.routes !== hostedRoutes ||
    hostedRef.current.folds !== hostedFolds
  ) {
    hostedRef.current = { layouts: hostedLayouts, routes: hostedRoutes, folds: hostedFolds }
    hostSpokeRef.current = true
    let boxes: ReadonlySet<string> | null = null
    const isBox = (id: string): boolean => {
      boxes ??= containersUnderAnyNesting(graph, openQuestionCounts, {
        nextQuestionSubjectId,
        memberships,
        showResponsibility,
      })
      return boxes.has(id)
    }
    for (const view of Object.keys(hostedLayouts)) {
      const took = arrangements.hosted(
        view,
        {
          positions: hostedLayouts[view],
          routes: hostedRoutes[view],
          folds: hostedFolds[view],
        },
        isBox,
      )
      // The folds of a copy that was news go to the shell once this render has
      // committed (see the effect below), never from inside the render.
      if (took && !tookCopyRef.current.includes(view)) tookCopyRef.current.push(view)
    }
  }
  const onSelectRef = useRef(onSelect)
  const onCanvasReadyRef = useRef(onCanvasReady)
  onCanvasReadyRef.current = onCanvasReady
  const onKindDropRef = useRef(onKindDrop)
  onKindDropRef.current = onKindDrop
  const onContextMenuRef = useRef(onContextMenu)
  const onHoldRef = useRef(onHold)
  onHoldRef.current = onHold
  const isInitialSyncRef = useRef(true)
  const isInitialPresentationSyncRef = useRef(true)
  const activeViewIdRef = useRef(activeViewId)
  const directionRef = useRef(direction)
  const layoutRef = useRef(layout)
  const pendingViewFitRef = useRef(false)
  const previousViewIdentityRef = useRef(viewIdentity(activeViewId, matchedIds !== null))
  const pendingViewSwitchRef = useRef(false)
  // The view the viewport was last framed for (#636), stamped by `decideLanding`.
  const landingMemoryRef = useRef<LandingMemory>(NO_LANDING_MEMORY)
  const matchedQueryKeyRef = useRef(matchedQueryKey)
  // A host may repeat the same veto in a fresh array. Only a changed set
  // changes the elements, never its order or the array's identity (#734).
  const excludedKey = JSON.stringify([...new Set(excludedIds)].sort())
  const excluded = useMemo<ReadonlySet<string> | undefined>(
    () => excludedKey === '[]' ? undefined : new Set<string>(JSON.parse(excludedKey)),
    [excludedKey],
  )
  const matchedIdsRef = useRef(matchedIds)
  // Seeded with the prop so the mount render never reads as "the quick filter
  // just changed" - the mount effect's own layout frames the first paint.
  const quickFilterTextRef = useRef(quickFilterText)
  // Keep the latest save callback and the facts a drop is recorded against
  // for the drag-save handler, which lives as long as the canvas does.
  const onSaveLayoutRef = useRef(onSaveLayout)
  // The picture last APPLIED to the canvas, with the matches it came with: the
  // view whose boxes are on screen, which is not `activeViewId` while the
  // answer to a newly opened view's query is on its way (ADR 0170, rule 3).
  const pictureRef = useRef(picture)
  const keepsDropsRef = useRef(keepsDrops)
  keepsDropsRef.current = keepsDrops
  // A layout's ticket, taken when the layout STARTS: it names the picture then
  // on screen, so the run reports to that view even if it lands after a switch.
  const quickFilterTextForTicket = () => quickFilterTextRef.current
  const ticketFor = (cy: Core): LayoutTicket =>
    arrangementTicket(cy, arrangements, pictureRef.current, quickFilterTextForTicket())
  // The places the record pins for the picture on screen, which a rebuild adds
  // its boxes at (#726). The same record a layout leaves in place when it lands.
  const pinsOnScreen = () =>
    pictureRef.current.viewId === ''
      ? undefined
      : arrangements.pins(pictureRef.current.viewId)?.positions
  const dragSaveHandleRef = useRef<DragSaveHandle | null>(null)
  // The viewport a layout (or a resize refit) last left behind. Anything else
  // on screen is the reviewer's own pan/zoom, which a resize must not discard.
  // Whether the framing on screen is the canvas's own, and the refit and the
  // Fit that go with it (#619): one tracker per instance, made in the mount
  // effect and used for nothing else.
  const framingRef = useRef<FramingTracker | null>(null)

  // Keep onSelectRef up-to-date so tap handlers always call the latest prop
  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  useEffect(() => {
    onContextMenuRef.current = onContextMenu
  }, [onContextMenu])

  // Keep onSaveLayoutRef up-to-date for the drag-save handler
  useEffect(() => {
    onSaveLayoutRef.current = onSaveLayout
  }, [onSaveLayout])

  // A host copy the record took is reported with the folds the record holds for
  // that view. A record left empty (a sidecar with nothing to pin) reports
  // nothing: its folds are not held, so there is nothing to apply. A copy with
  // no folds says the view has none beyond its default.
  const onHostFoldsRef = useRef(onHostFolds)
  onHostFoldsRef.current = onHostFolds
  useEffect(() => {
    const views = tookCopyRef.current.splice(0)
    for (const view of views) {
      if (arrangements.pins(view) === null) continue
      onHostFoldsRef.current?.(view, arrangements.foldsOf(view) ?? NO_HELD_FOLDS)
    }
  })

  // A view that left the list takes its record and its queued save with it
  // (#668). Declared BEFORE the flush below: the same frame that removes the
  // open view moves `activeViewId` to '', and that flush would otherwise send
  // the gone view's save, which the host can only refuse. Effects commit in
  // source order, so this one has forgotten it first.
  const knownViewsRef = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (listedViewIds === undefined) return
    knownViewsRef.current = forgetViewsThatLeft(
      knownViewsRef.current,
      listedViewIds,
      arrangements,
      dragSaveHandleRef.current,
    ).known
  }, [listedViewIds, arrangements])

  // A drop's save that went nowhere goes out once the host is back and has
  // shown its copies (#660), never before: the record has then taken what
  // another writer left, under the boxes this person dropped, so the save
  // replaces nothing the editor has not read. Declared after the two effects
  // above: a copy that was news has reached the shell, and a view that left
  // has taken its queued save with it.
  useEffect(() => {
    if (!hostSpokeRef.current) return
    hostSpokeRef.current = false
    if (!unsentRef.current) return
    unsentRef.current = false
    dragSaveHandleRef.current?.flush()
  })

  // Send a pending drag-save when the active view changes, instead of
  // dropping the reviewer's last drag (#641). What is sent is the record of the
  // view that was dragged (ADR 0170), so nothing here depends on what the canvas
  // draws by now; it is still declared before the effects that move the canvas
  // to the new view so the shell's fold overrides, which ride with the save,
  // are still the dragged view's: those are all plain `useEffect`s, which commit
  // in source order. A `useLayoutEffect` anywhere in that set would run before
  // this one whatever its position.
  // `test/graph-canvas-effect-deps.test.ts` pins both. It goes through the
  // latest `onSaveLayout`, which the effect above has just refreshed.
  useEffect(() => {
    dragSaveHandleRef.current?.flush()
  }, [activeViewId])


  // Send a pending drag-save when the canvas goes (#641). A LAYOUT effect's
  // cleanup, not the mount effect's: on unmount React runs layout cleanups
  // first and passive ones after, parent before child. The session lives in a
  // parent and stops its host in a passive cleanup, so by the time the mount
  // effect below cleans up the host has stopped and a save sent then has
  // nowhere to go. Here the session is still up.
  // `test/graph-canvas-effect-deps.test.ts` pins that the session's own effect
  // stays a plain `useEffect`: a layout effect there would clean up in the same
  // phase as this one and, being the parent, first.
  useLayoutEffect(
    () => () => {
      dragSaveHandleRef.current?.flush()
    },
    [],
  )

  // The toolbar band, kept current on the instance (#533). The next fit reads
  // it, and a framing that is still ours is refitted to it now (#619): the
  // band is measured after the model arrives, so the first layout can fit
  // with none and leave the drawing under the toolbar, a framing the Fit
  // button would then move. A reviewer's own viewport is left where it is.
  useEffect(() => {
    const cy = cyRef.current
    if (cy === null) return
    cy.scratch(RESERVED_TOP, reservedTop)
    framingRef.current?.refitIfOurs()
  }, [reservedTop])

  // Mount effect: create cytoscape instance once on mount, wire tap and
  // layoutstop handlers, setup drag-save, cleanup on unmount.
  useEffect(() => {
    if (!containerRef.current) return

    const cy = cytoscape({
      container: containerRef.current,
      elements: graphToElements(graph, nesting, openQuestionCounts, {
        nextQuestionSubjectId,
        folded: folded ?? new Set(),
        memberships,
        ...(excluded === undefined ? {} : { excluded }),
        showResponsibility,
      }),
      // Multi-select, so fold and unfold can act on a set (#473). Additive on
      // shift and by box drag; a single click still replaces the selection,
      // which is what every existing gesture assumes.
      selectionType: 'additive',
      boxSelectionEnabled: true,
      // The presentation flags and the layout seed the stylesheet the mount
      // builds; the effect below re-applies it to the live instance on every
      // later change, without remounting or re-laying-out.
      style: buildStylesheet(
        showLifecycle,
        showEvidence,
        showOwnership,
        showNudges,
        showKindLabels,
        layout,
        stylePreset,
      ),
      wheelSensitivity: 0.1,
      layout: { name: 'null' },
    })
    // The band is read by every fit, so it goes on the instance before the
    // first layout can run (#533); the prop effect above keeps it current.
    cy.scratch(RESERVED_TOP, reservedTop)
    // Whether the view the host asked for has answered, asked of the refs when
    // a layout lands (#726); every wait on this canvas reads it from here.
    setViewPending(cy, () => viewPending(activeViewIdRef.current, pictureRef.current.viewId))

    cyRef.current = cy

    // Hand the shell a way to photograph what is drawn. Cytoscape renders to a
    // canvas, so the only thing that can produce the image is the instance
    // itself; a white background rather than transparent, because a diagram
    // pasted onto a dark surface with transparent gaps is not a picture of
    // what was on screen.
    onCanvasReadyRef.current?.(
      // Nothing placed yet means nothing to photograph: `null`, and the menu
      // writes no file, where a canvas with nothing in it gives a 0-byte one.
      () => drawnPicture(cy, () => cy.png({ full: true, scale: 2, bg: '#ffffff' })),
      () => framingRef.current?.fitAndRemember(),
      // `saveLayout()` (#642): through the same send a drop's save goes
      // through, for the picture on screen when it is called.
      (connected) => {
        const handle = dragSaveHandleRef.current
        if (handle === null) return false
        const sent = saveRecordNow(
          arrangements,
          pictureRef.current,
          keepsDropsRef.current,
          connected,
          handle,
          (view) => onSaveLayoutRef.current(view) === true,
        )
        // The record is pinned whole now: the "Saved layout in force" mark.
        redraw((n) => n + 1)
        return sent
      },
    )

    // Tap handler for nodes
    cy.on('tap', 'node', (evt) => {
      const nodeId = evt.target.id()
      onSelectRef.current(nodeId, 'node')
    })

    // Tap handler for edges
    cy.on('tap', 'edge', (evt) => {
      const edgeId = evt.target.id()
      onSelectRef.current(edgeId, 'edge')
    })

    // Right-click. Cytoscape reports its own rendered position, which is
    // relative to this container; the menu is positioned against the window,
    // so the native event's client coordinates are the ones that place it.
    // A `cxttap` with no original event (a synthetic emit, as a test or a
    // console driver produces) falls back to the container's own origin plus
    // the rendered position, which is the same point by another route.
    const pointerOf = (evt: cytoscape.EventObject) => {
      const original = evt.originalEvent as MouseEvent | undefined
      if (original !== undefined && original !== null) {
        return { x: original.clientX, y: original.clientY }
      }
      const box = cy.container()?.getBoundingClientRect()
      const rendered = evt.renderedPosition as
        | { x: number; y: number }
        | undefined
      return {
        x: (box?.left ?? 0) + (rendered?.x ?? 0),
        y: (box?.top ?? 0) + (rendered?.y ?? 0),
      }
    }

    cy.on('cxttap', 'node', (evt) => {
      onContextMenuRef.current(
        { type: 'node', id: evt.target.id() },
        pointerOf(evt),
      )
    })

    cy.on('cxttap', 'edge', (evt) => {
      onContextMenuRef.current(
        { type: 'edge', id: evt.target.id() },
        pointerOf(evt),
      )
    })

    cy.on('cxttap', (evt) => {
      // Cytoscape fires the unfiltered handler for elements too, so the
      // background is the case where the target IS the core instance.
      if (evt.target !== cy) return
      onContextMenuRef.current({ type: 'canvas', id: null }, pointerOf(evt))
    })

    // Drag-end: the drop goes into the record of the view whose picture is on
    // screen, and the record is saved half a second after the last drop.
    dragSaveHandleRef.current = registerDragSave(
      cy,
      (node) => {
        const view = recordDrop(
          cy,
          arrangements,
          pictureRef.current,
          keepsDropsRef.current,
          node,
        )
        if (view !== '') redraw((n) => n + 1)
        return view
      },
      (view) => {
        let sent = false
        try {
          sent = sendDragSave(arrangements, view, (id) => onSaveLayoutRef.current(id))
        } finally {
          if (!sent) unsentRef.current = true
        }
        redraw((n) => n + 1)
        return sent
      },
    )

    // A dragged node's edges go back to the stylesheet's straight lines: the
    // routes they carried were computed for where the node was (ADR 0147).
    const disposeRoutes = registerRouteInvalidation(cy)

    // Nothing new is drawn while a box is held (#667).
    const disposeHold = watchHold(cy, (held) => onHoldRef.current?.(held))

    const framing = trackFraming(cy)
    framingRef.current = framing

    // A layout frames the graph against the canvas as it was when the layout
    // ran. Opening the conversation or details panel - or resizing the window -
    // narrows that canvas without touching zoom or pan, so a graph that just
    // filled the old box is drawn past the edge of the new one, off-screen with
    // no scrollbar to reach it. Reframe on resize, but only while the framing
    // on screen is still the one a layout left: once the reviewer pans or
    // zooms, that viewport is their answer and a panel toggle must not take it.
    const container = containerRef.current
    let pendingFrame = 0
    const observer = new ResizeObserver(() => {
      // A panel animating open fires this every frame; only the last matters.
      cancelAnimationFrame(pendingFrame)
      pendingFrame = requestAnimationFrame(() => {
        cy.resize()
        framing.refitIfOurs()
      })
    })
    observer.observe(container)

    return () => {
      cancelAnimationFrame(pendingFrame)
      observer.disconnect()
      disposeRoutes()
      disposeHold()
      dragSaveHandleRef.current?.dispose()
      // Withdrawn before the instance goes, so nothing can photograph a
      // destroyed canvas.
      onCanvasReadyRef.current?.(null)
      framing.dispose()
      framingRef.current = null
      cy.destroy()
      cyRef.current = null
    }
  }, [])

  // Toggling a presentation flag repaints the live instance in place - it
  // must never remount cytoscape or rerun layout, since either would
  // discard the reviewer's dragged positions and viewport. Skipped on the
  // mount render (the mount effect above already built this exact
  // stylesheet once), mirroring `isInitialSyncRef` below.
  useEffect(() => {
    if (!cyRef.current) return
    if (isInitialPresentationSyncRef.current) {
      isInitialPresentationSyncRef.current = false
      return
    }
    cyRef.current.style(
      buildStylesheet(
        showLifecycle,
        showEvidence,
        showOwnership,
        showNudges,
        showKindLabels,
        layout,
        stylePreset,
      ),
    )
    // `showKindLabels` and `layout` are here for the LABEL WORDING they
    // change; the relayout a layout change needs is armed below.
  }, [showLifecycle, showEvidence, showOwnership, showNudges, showKindLabels, layout, stylePreset])

  // An element replacement drops all three kinds of standing marks. Restate
  // them at the replacement, even when their inputs did not change (#734).
  const restateMarks = (cy: Core): void => {
    cy.elements().removeClass('faulted selected')
    for (const id of faultedIds) cy.getElementById(id).addClass('faulted')
    applyDecorations(cy, decorations)
    if (selectedId) cy.getElementById(selectedId).addClass('selected')
  }

  // Before any scene effect: presentation can replace the old picture before
  // its structural answer arrives. An unowned query clears the selection too,
  // but does not ask for another view (#727).
  useEffect(() => {
    const next = viewIdentity(activeViewId, matchedIds !== null)
    if (cyRef.current && previousViewIdentityRef.current !== next) {
      pendingViewSwitchRef.current = isViewSwitch(previousViewIdentityRef.current, next, cyRef.current.scratch(FIRST_OPEN_ENDED) === true)
    }
    previousViewIdentityRef.current = next
  }, [activeViewId, matchedIds === null])

  const beginViewSwitch = (cy: Core): void => {
    if (!pendingViewSwitchRef.current) return
    pendingViewSwitchRef.current = false
    startPictureWait(cy)
  }

  // Update elements whenever the graph or its scene structure changes.
  // Explicit exclusions cut containment before folding (#734). A full
  // remove/re-add plus an unscoped layout over every
  // element (not just what is currently visible) would blow away the
  // filtered, view-scoped canvas and reintroduce the sprawl a view switch once
  // had. A view switch is handled by the pending-fit effect below, which
  // reruns `relayoutVisible` scoped to what is actually shown.
  useEffect(() => {
    if (!cyRef.current) return

    // Laid out over what the standing filter leaves visible, never over every
    // element: the first paint used to lay out the whole model and then hide
    // most of it, which sprawled the survivors (the filter effect below
    // measured it) and, with routing, would spend seconds placing a graph
    // nobody sees. The refs hold what the filter effect last applied.
    const filterNow = () =>
      applyFilter(cyRef.current!, matchedIdsRef.current, quickFilterTextRef.current)
    beginViewSwitch(cyRef.current)
    if (isInitialSyncRef.current) {
      isInitialSyncRef.current = false
      filterNow()
      // A first open has no previous drawing and every box is on the origin:
      // none is painted until the first layout places it (#726).
      // The host opens a view one commit after the canvas mounts, and the
      // answer to its query one later: the whole model's layout, which lands
      // in between, is not what the reviewer asked for.
      startFirstOpenWait(cyRef.current)
    } else {
      // Each box is added where it stood, so the frames before the layout
      // answers are the previous drawing, not a stack at the origin (#726).
      const elements = graphToElements(graph, nesting, openQuestionCounts, {
        nextQuestionSubjectId,
        folded: folded ?? new Set(),
        memberships,
        ...(excluded === undefined ? {} : { excluded }),
        showResponsibility,
      })
      rebuildElements(cyRef.current, elements, pinsOnScreen(), filterNow)
      restateMarks(cyRef.current)
    }
    // The same view's graph arriving again (a host refresh, a model that moved
    // under the reviewer) re-frames only a viewport that is still the canvas's
    // own: a reviewer who zoomed or panned keeps it (#636). A first paint and a
    // view that has not been framed yet frame as they always did; which this
    // is, is `decideLanding`'s to say.
    const landing = decideLanding(landingMemoryRef.current, {
      kind: 'graph',
      pictureView: pictureRef.current.viewId,
    })
    landingMemoryRef.current = landing.memory
    void runLayout(
      cyRef.current.elements(':visible'),
      direction,
      layout,
      showKindLabels,
      ticketFor(cyRef.current),
      landing.keeps ? framesWhileOurs(framingRef) : undefined,
    )
    // EVERY input passed to `graphToElements` above, because an input this
    // effect reads and does not depend on cannot rebuild anything: the
    // component re-renders with the new prop and the elements on screen stay
    // the old ones.
    //
    // `nesting` was exactly that, and had been since per-view nesting shipped:
    // switching to a view declaring a different nesting vocabulary redrew the
    // PREVIOUS view's containment, and nobody had reported it. Measured on the
    // ApertureX reference after the fix: `[composition]` nests 70 subjects in
    // 57 containers, `[composition, assignment]` nests 120 in 61, and
    // switching back returns to 70.
    //
    // `openQuestionCounts` is derived from the same model frame as `graph`, so
    // its identity moves exactly when the graph's does - listed for honesty,
    // never an extra rerun. `memberships` and `nesting` are the same shape:
    // stable references from state, `nesting` guarded by `sameNesting` in the
    // reducer.
    //
    // `folded` is deliberately ABSENT. A fold rebuilds through its own effect
    // below, which lays out with the reader's eye anchored on the box they
    // just clicked; routing it here would relayout the whole canvas instead,
    // and a rebuild here does not re-apply the fold or the filter at all.
    // `test/graph-canvas-effect-deps.test.ts` pins both halves.
  }, [graph, openQuestionCounts, nextQuestionSubjectId, nesting, memberships, showResponsibility, excluded])

  // A FOLD change is an element-set change, so a fit alone will not do: the
  // graph has to be placed again (#473). But the reader's eye is on the box
  // they just clicked, so this reads where it is on screen, rebuilds the
  // elements, lays out, pans the viewport (never the boxes, ADR 0170) so the
  // toggled node is under that screen position again, and re-frames only if the
  // result would otherwise be off screen.
  //
  // Separate from the graph effect above: a fold must not repack the canvas
  // the way a view switch does. A changed exclusion set already rebuilt with
  // the current folds, so it must not also be treated as a fold gesture.
  const previousFoldedRef = useRef<{
    readonly folded: ReadonlySet<string>
    readonly excluded: ReadonlySet<string> | undefined
  } | null>(null)
  useEffect(() => {
    const cy = cyRef.current
    if (cy === null) return
    const previous = previousFoldedRef.current
    previousFoldedRef.current = { folded: folded ?? new Set(), excluded }
    // The mount already drew the folds. So did an exclusion rebuild above:
    // its new fold eligibility is a scene change, not a reader's fold gesture.
    if (previous === null || previous.excluded !== excluded) return
    const current = folded ?? new Set<string>()
    const changed = [
      ...[...current].filter((id) => !previous.folded.has(id)),
      ...[...previous.folded].filter((id) => !current.has(id)),
    ]
    if (changed.length === 0) return
    // The node the reader touched, where exactly one changed. On a fold-all
    // there is no single anchor and the layout is free to place everything.
    // Read BEFORE the rebuild: a rebuilt element has not been placed.
    beginViewSwitch(cy)
    const anchorId = changed.length === 1 ? changed[0]! : null
    const touched = anchorId === null ? null : cy.getElementById(anchorId)
    const anchorScreen =
      touched !== null && touched.nonempty() ? { ...touched.renderedPosition() } : null
    // Every box stays where it stood while the layout runs, the folded or
    // unfolded one included (#726); the anchor was read above, before it.
    rebuildElements(
      cy,
      graphToElements(graph, nesting, openQuestionCounts, {
        nextQuestionSubjectId,
        folded: current,
        memberships,
        ...(excluded === undefined ? {} : { excluded }),
        showResponsibility,
      }),
      pinsOnScreen(),
      () => applyFilter(cy, matchedIds, quickFilterText),
    )
    restateMarks(cy)
    void relayoutAfterFold(
      cy,
      direction,
      layout,
      showKindLabels,
      anchorId,
      ticketFor(cy),
      anchorScreen,
      framesWhileOurs(framingRef),
    )
  }, [folded, excluded])

  // Mark every subject a diagnostic named. Runs on its own rather than with
  // selection, because a fault outlives whatever the reviewer happens to have
  // selected and must not be cleared by moving the selection.
  useEffect(() => {
    if (!cyRef.current) return
    cyRef.current.elements().removeClass('faulted')
    for (const id of faultedIds) {
      const element = cyRef.current.getElementById(id)
      if (element.nonempty()) element.addClass('faulted')
    }
  }, [faultedIds, graph])

  // Render the host's marks (#314, ADR 0119). Its own effect for the same
  // reason faults get one: a decoration outlives whatever the reviewer has
  // selected or filtered, and must be re-marked after a graph replacement
  // wipes every class. `applyDecorations` clears the old marks first, so a
  // new map - the empty one included - replaces rather than accumulates.
  useEffect(() => {
    if (!cyRef.current) return
    applyDecorations(cyRef.current, decorations)
  }, [decorations, graph])

  // Update selection highlight when selectedId or graph changes
  useEffect(() => {
    if (!cyRef.current) return

    cyRef.current.elements().removeClass('selected')

    if (selectedId) {
      const element = cyRef.current.getElementById(selectedId)
      if (element.nonempty()) {
        element.addClass('selected')
      }
    }
  }, [selectedId, graph])

  // Arms a pending fit when the active view changes, or when the direction or
  // the layout mode does (#274, ADR 0147) - a reviewer picking a mode on the
  // canvas, or a view whose presentation was edited and committed, would
  // otherwise keep the geometry of the mode it no longer runs. Notation is
  // still not one - there is a single notation. Kind labels are not one
  // either: a label toggle repaints in place, and ELK's reserved label room
  // stays as it was until the next layout.
  // Declared before the filter-apply effect below - same-phase effects commit
  // in source order, so a view switch whose filter result lands in the very
  // same render (e.g. clearing back to "All") is still armed in time for that
  // commit.
  useEffect(() => {
    if (
      activeViewId === activeViewIdRef.current &&
      direction === directionRef.current &&
      layout === layoutRef.current
    ) {
      return
    }
    activeViewIdRef.current = activeViewId
    directionRef.current = direction
    layoutRef.current = layout
    pendingViewFitRef.current = true
  }, [activeViewId, direction, layout])

  // Apply structural filter (matchedIds) and quick-filter narrowing, then,
  // only once a pending view-switch relayout is armed and its filter result
  // has actually landed, rerun layout scoped to whatever is visible now -
  // see `relayoutVisible` for why a fresh layout (not just a re-fit) is
  // needed here.
  useEffect(() => {
    if (!cyRef.current) return
    beginViewSwitch(cyRef.current)
    applyFilter(cyRef.current, matchedIds, quickFilterText)
    // A structural filter result lands in a later commit than the view id that
    // asked for it. The arming effect above fires only on a view change, so on
    // a session's first paint the one layout that runs
    // is computed over every element - including the ones the filter is about
    // to hide - and the survivors are left spread across a layout built for a
    // graph that is no longer on screen, so it sprawls. Measured on the
    // contact-update solution view, which draws 20 of the workspace's 37
    // elements: first paint spanned 1910x2958 with 25,235px of edge at a fit
    // zoom of 0.34, against 922x2584 and 21,335px at 0.39 once any control was
    // touched - more than twice as wide for the same twenty nodes, purely
    // because touching a control re-ran the layout over the visible set.
    // (Crossings go the other way, 31 against 37: a sprawled layout crosses
    // less precisely because it is not compact.) Relaying out
    // whenever the matched set itself changes closes that gap, and `matchedIds`
    // is compared by reference because the server hands back a fresh array per
    // `filter-result` frame.
    const matchedChanged = matchedIds !== matchedIdsRef.current
    matchedIdsRef.current = matchedIds
    // The same query answered again for the same view (a refresh, a commit):
    // the model moved, the reviewer did not (#636). Read before the picture and
    // the key are replaced below.
    const previousQueryKey = matchedQueryKeyRef.current
    const previousPictureView = pictureRef.current.viewId
    matchedQueryKeyRef.current = matchedQueryKey
    // These matches are the picture's (ADR 0170): the boxes the canvas draws
    // from here on belong to the view that picture belongs to, which is not
    // `activeViewId` while a newly opened view's answer is still on its way.
    if (matchedChanged) pictureRef.current = picture
    const quickBefore = quickFilterTextRef.current
    const quickFilterChanged = quickFilterText !== quickBefore
    quickFilterTextRef.current = quickFilterText
    if (pendingViewFitRef.current || matchedChanged) {
      const viewChanged = pendingViewFitRef.current
      pendingViewFitRef.current = false
      const landing = decideLanding(landingMemoryRef.current, {
        kind: 'matched',
        pictureView: picture.viewId,
        previousPictureView,
        queryKey: matchedQueryKey,
        previousQueryKey,
        viewChanged,
      })
      landingMemoryRef.current = landing.memory
      markWaiting(cyRef.current)
      void relayoutVisible(
        cyRef.current,
        direction,
        layout,
        showKindLabels,
        ticketFor(cyRef.current),
        landing.keeps ? framesWhileOurs(framingRef) : undefined,
      )
    } else if (
      quickFilterChanged &&
      layOutOnFilterCleared(
        quickBefore,
        quickFilterText,
        pictureRef.current,
        arrangements.laid(pictureRef.current.viewId),
      )
    ) {
      // A filter cleared on a view this editor has not laid out (#662): the
      // boxes it hid are still where an earlier picture left them, and the
      // record has no layout. Laid out once, whole, with the pins the record
      // holds (a drop made under the filter stays where it was put). Held
      // props mean this runs after a release, never under a held box (#667).
      void relayoutVisible(
        cyRef.current,
        direction,
        layout,
        showKindLabels,
        ticketFor(cyRef.current),
      )
    } else if (quickFilterChanged) {
      // A quick-filter keystroke never relayouts - the survivors keep their
      // positions (a reviewer's drags included) and the viewport re-frames
      // around them (#307). Without this, a filter typed over a register-scale
      // fit left the survivor pinned at its stack coordinate, ~17x5px at zoom
      // 0.10: a blank-looking canvas over a filter that matched. The fitted
      // framing is recorded as automatic, the same as a layout's own fit, so
      // a later panel resize still knows it may reframe; a fit that did not
      // happen (nothing visible) records nothing, leaving the reviewer's own
      // viewport theirs.
      framingRef.current?.fitAndRemember()
    }
  }, [matchedIds, quickFilterText, graph, direction, layout])

  // Discard the saved layout of the view on screen (#273): its record is
  // emptied, the queued save is forgotten (it would write the very positions
  // the reviewer just asked to be rid of), and a fresh layout runs over what is
  // drawn. The next drop starts a new record. Emptied before the layout starts,
  // so the layout it runs has nothing to pin.
  const discardSavedLayout = (): void => {
    const view = pictureRef.current.viewId
    arrangements.discard(view)
    dragSaveHandleRef.current?.forget(view)
    // The folds on screen stay as they are (Discard is not widened); what the
    // person changed in them is no longer waiting to be saved.
    onDiscardLayout?.()
    redraw((n) => n + 1)
    if (cyRef.current !== null) {
      void relayoutVisible(
        cyRef.current,
        direction,
        layout,
        showKindLabels,
        ticketFor(cyRef.current),
      )
    }
  }

  // The on-canvas zoom cluster (#308). A press zooms about the viewport's own
  // centre - the wheel zooms about the pointer, but a button press carries no
  // meaningful position. The reviewer's resulting viewport is theirs: it is
  // deliberately not recorded as automatic framing, so a later panel resize
  // leaves it standing, exactly as a wheel zoom is left standing.
  const zoomStep = (step: 1 | -1): void => {
    const cy = cyRef.current
    if (cy === null) return
    cy.zoom({
      level: steppedZoom(cy.zoom(), step),
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    })
  }

  // Fit is the same operation a quick-filter keystroke performs (#307), asked
  // for by hand: frame what is visible without moving a node. A framing this
  // produced is recorded as automatic - like a layout's own fit, a later
  // panel resize may re-frame it; a fit that did not happen (nothing
  // visible) records nothing.
  const fitToVisible = (): void => {
    framingRef.current?.fitAndRemember()
  }

  // The standing indicator (#273): a saved layout silently overrides every
  // relayout, so whenever one is actually in force for this view the canvas
  // says so, with the way out beside it. Distinct from the transient
  // `layoutNotice` pill (a save receipt that happens to appear top-right):
  // this one is state, not an event, and lives bottom-left for as long as
  // the pin does.
  const savedLayoutShown = savedLayoutInForce(
    // From the prop, not the ref: the ref follows the prop in an effect, after
    // the render that brought the new answer has already been drawn.
    arrangements.pins(picture.viewId)?.positions,
    graph.nodes.map((node) => node.id),
    matchedIds,
  )

  // The notice's band, kept current on the instance as the toolbar's is (#666):
  // measured, not assumed, when the notice comes or goes. The next fit reads it.
  // A framing that is still ours is refitted now only when the notice has come
  // over a box (`holdNoticeBand`); a drawing that is clear of it stays where it
  // is. A reviewer's own viewport is left where it is.
  const savedLayoutPillRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const cy = cyRef.current
    const container = containerRef.current
    if (cy === null || container === null) return
    const pill = savedLayoutPillRef.current
    holdNoticeBand(
      cy,
      framingRef.current,
      container.getBoundingClientRect(),
      pill === null ? null : pill.getBoundingClientRect(),
    )
  }, [savedLayoutShown])

  // The browser's own menu is suppressed here rather than on `window`: every
  // other surface in this application should keep the one the platform gives
  // it, and only the canvas has a menu of its own to put in its place.
  return (
    <>
      <div
        ref={containerRef}
        // `position: relative` because cytoscape checks the COMPUTED position
        // of its container and refuses to set one itself: static earns
        // "A Cytoscape container has style position:static and so can not use
        // UI extensions properly" on every session, and then leaves it (#325).
        // Harmless while this app draws its own React context menu positioned
        // against the window, and a trap for whoever first reaches for a
        // cytoscape UI extension and finds it mispositioned with the reason
        // already printed and ignored. Rendering is unaffected: the layer
        // holder cytoscape creates inside is already relative.
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          ...(stylePresetOf(stylePreset).canvas === undefined
            ? {}
            : { background: stylePresetOf(stylePreset).canvas }),
        }}
        onContextMenu={(event) => event.preventDefault()}
        // A kind dragged from the palette (#295). Accepted on the container
        // rather than on any cytoscape element: a new subject belongs to no
        // node yet, and the container is the one element that is always under
        // the pointer. Only the palette's own type is accepted - the payload
        // itself is unreadable until the drop, but the type list is not.
        onDragOver={(event) => {
          if (
            onKindDropRef.current !== undefined &&
            event.dataTransfer.types.includes(KIND_MIME)
          ) {
            event.preventDefault()
          }
        }}
        onDrop={(event) => {
          const kindLabel = event.dataTransfer.getData(KIND_MIME)
          if (kindLabel === '' || onKindDropRef.current === undefined) return
          event.preventDefault()
          const box = event.currentTarget.getBoundingClientRect()
          const cy = cyRef.current
          onKindDropRef.current(
            kindLabel,
            modelPositionOf(
              { x: event.clientX - box.left, y: event.clientY - box.top },
              cy?.pan() ?? { x: 0, y: 0 },
              cy?.zoom() ?? 1,
            ),
          )
        }}
      />
      {savedLayoutShown ? (
        <div className="saved-layout-pill" role="status" ref={savedLayoutPillRef}>
          <span>Saved layout in force</span>
          <button type="button" onClick={discardSavedLayout}>
            Discard
          </button>
        </div>
      ) : null}
      {/* Zoom and fit, on the canvas they act on (#308). Bottom-right is the
          free corner: the quick filter and the save notice hold the
          top-right, the standing filter pill the top-left, the saved-layout
          pill the bottom-left, and the empty-state pill the centre. */}
      <div className="zoom-controls" role="group" aria-label="Zoom controls">
        <button type="button" aria-label="Zoom in" onClick={() => zoomStep(1)}>
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => zoomStep(-1)}
        >
          −
        </button>
        <button type="button" aria-label="Fit diagram" onClick={fitToVisible}>
          Fit
        </button>
      </div>
    </>
  )
}
