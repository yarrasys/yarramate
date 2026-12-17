import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  VisualLayoutSavePayload,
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
  applyEdgeRoutes,
  applySavedRoutes,
  buildRouteMap,
  clearEdgeRoutes,
  placedByElk,
  registerRouteInvalidation,
} from './edge-routes.js'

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

export function graphToElements(
  graph: CanvasGraph,
  nesting: readonly NestingKind[],
  openQuestionCounts: ReadonlyMap<string, number>,
  fold?: {
    /** Which instances draw folded. Empty or absent draws everything. */
    readonly folded: ReadonlySet<string>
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
    ...(fold?.memberships === undefined ? {} : { memberships: fold.memberships }),
    ...(fold?.showResponsibility === undefined ? {} : { showResponsibility: fold.showResponsibility }),
  })
  warnAboutNesting(scene.tree)
  const sceneNodeById = new Map(scene.nodes.map((node) => [node.id, node]))

  const nodeElements = graph.nodes.map((node): ElementDefinition => {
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

  const drawnEdges = drawnCanvasEdges(graph, scene.tree, fold?.showResponsibility === true)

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
// The newest generation whose run has finished, however it ended: placed,
// superseded, or failed. A canvas is settled while this has caught up with
// `LAYOUT_GENERATION`, and not before (#641).
const SETTLED_GENERATION = '_layoutSettled'

// Set on a node by the latest layout asked for, once that layout was applied
// and placed it, and so only ever on a node it was run over. Every run clears
// it from every node first, so a run that finds nothing to lay out, fails, or
// is superseded leaves none. A rebuild adds new nodes at (0,0), and one nobody
// draws (a member of a folded box, a subject the quick filter hid) is never run
// over, so its position is whatever the rebuild left. The editor keeps a save
// as its own layout only when every box in it carries this (#645); the write
// to the host never looks at it.
const PLACED = '_placed'

/**
 * Whether no layout is in flight. Between a layout being requested and its
 * answer being applied every element sits wherever the last run, or the
 * rebuild, left it, (0,0) after one: a position read then is not the
 * reviewer's arrangement.
 */
export function layoutSettled(cy: Core): boolean {
  const settled = (cy.scratch(SETTLED_GENERATION) as number | undefined) ?? 0
  const requested = (cy.scratch(LAYOUT_GENERATION) as number | undefined) ?? 0
  return settled >= requested
}
// The band at the top of the canvas the toolbar overlays (#533), in CSS px,
// kept in cytoscape's scratch so every fit - the first placement, the Fit
// button, a filter's reframe, a resize - reads the same number without each
// call site being handed it. Zero means no band.
const RESERVED_TOP = '_reservedTop'

/**
 * The viewport that fits `box` into a canvas of `width` x `height` below a
 * reserved band at the top (#533): cytoscape's own fit arithmetic, with the
 * band subtracted from the height and the result pushed down by it, so the
 * top row of a fitted graph lands under the toolbar's lower edge rather than
 * under the toolbar. Null when the box has no area; the caller falls back to
 * cytoscape's fit, which handles a single node the way it always has.
 */
export function fitViewport(
  box: { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number },
  width: number,
  height: number,
  padding: number,
  reservedTop: number,
  limits: { readonly minZoom: number; readonly maxZoom: number },
): { readonly zoom: number; readonly pan: { readonly x: number; readonly y: number } } | null {
  const w = box.x2 - box.x1
  const h = box.y2 - box.y1
  if (!(w > 0) || !(h > 0)) return null
  const band = Math.max(0, Math.min(reservedTop, height))
  const usableHeight = height - band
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
 * The event an anchored fold emits once it has slid the drawing back under
 * the reader's eye (#473, #619). The viewport then belongs to the anchor, not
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
    dispose: () => {
      cy.removeListener(LAYOUT_FRAMED, remember)
      cy.removeListener(FRAMING_RELEASED, forget)
    },
  }
}

/** Fits `eles` below the toolbar band the canvas has recorded (#533). */
function fitReserved(cy: Core, eles: CollectionReturnValue, padding: number): void {
  const reservedTop = (cy.scratch(RESERVED_TOP) as number | undefined) ?? 0
  const viewport = fitViewport(eles.boundingBox(), cy.width(), cy.height(), padding, reservedTop, {
    minZoom: cy.minZoom(),
    maxZoom: cy.maxZoom(),
  })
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
/** What a saved layout holds for the active view, as the canvas honours it. */
export interface SavedLayout {
  readonly positions?: VisualLayoutPositions
  readonly routes?: VisualLayoutRoutes
}

async function runLayout(
  eles: Core | CollectionReturnValue,
  direction: LayoutDirection,
  mode: LayoutMode,
  showKindLabels: boolean,
  saved?: SavedLayout,
): Promise<void> {
  const cy: Core = 'elements' in eles ? eles : eles.cy()
  const collection = 'elements' in eles ? eles.elements() : eles
  // The first thing a run does, before it can find nothing to lay out or fail:
  // the mark means "placed by the latest layout asked for", so a run that ends
  // early leaves none. What an earlier layout placed says nothing about the
  // picture this one was asked for (another view, a quick filter that hides
  // boxes), and a save held against those positions would not be this view's.
  cy.nodes().forEach((node) => {
    node.removeScratch(PLACED)
  })
  if (collection.nodes().empty()) return
  // Withhold ancestor-descendant edges from ELK; see `nestedPairEdges`.
  const degenerate = nestedPairEdges(collection)
  const forLayout = degenerate.empty()
    ? collection
    : collection.difference(degenerate)
  clearEdgeRoutes(cy.edges())
  const generation =
    ((cy.scratch(LAYOUT_GENERATION) as number | undefined) ?? 0) + 1
  cy.scratch(LAYOUT_GENERATION, generation)
  // Settled in a `finally`: a layout that throws (ELK refusing a graph) still
  // ends. A canvas stuck "in flight" would cost the early send on a view switch
  // or an unmount (see `DragSaveHandle.flush`) and nothing else: the delay's
  // save does not look at it.
  try {
    const { graph, reversed } = buildElkGraph(forLayout, {
      direction,
      mode,
      showKindLabels,
    })
    const laid = await layoutWithElk(graph)
    if (cy.destroyed() || cy.scratch(LAYOUT_GENERATION) !== generation) return
    const placement = readElkLayout(laid, reversed)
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
    // A container's own box is derived from its members, so it is placed when
    // it was laid out over; a leaf is placed only if ELK gave it a place.
    forLayout.nodes().forEach((node) => {
      if (node.isParent() || placement.nodes.has(node.id())) {
        node.scratch(PLACED, true)
      }
    })
    fitReserved(cy, forLayout, FIT_PADDING)
    cy.emit(LAYOUT_FRAMED)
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
    if (saved?.routes !== undefined) {
      applySavedRoutes(cy, saved.routes, saved.positions ?? {})
    }
  } finally {
    if (!cy.destroyed()) {
      const settled = (cy.scratch(SETTLED_GENERATION) as number | undefined) ?? 0
      cy.scratch(SETTLED_GENERATION, Math.max(settled, generation))
    }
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
  saved?: SavedLayout,
): Promise<void> {
  return runLayout(cy.elements(':visible'), direction, mode, showKindLabels, saved)
}

/**
 * Relayout after a fold change, keeping the toggled box where the reader last
 * saw it (#473).
 *
 * A fold changes the element set, so a fit alone will not do — the graph has to
 * be placed again. But the reader's eye is on the box they just clicked, and a
 * layout that moves it across the screen costs them their place. So: lay out,
 * then translate the whole result so the toggled node's screen position is the
 * one it had, and re-frame ONLY if that leaves the changed region off-viewport.
 *
 * The layout itself is the ORDINARY one (ADR 0121's NETWORK_SIMPLEX). ELK's
 * INTERACTIVE placement was proposed for this and MEASURED AND REJECTED: on the
 * reference Landscape it moved untouched nodes a median of 1156px on a fold and
 * 2799px on an unfold, against a gate of one node width, and raised crossings
 * where network simplex lowered them. Anchoring is what actually keeps the
 * reader's place; the placement strategy did not help. Table in ADR 0143.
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
  saved?: SavedLayout,
): Promise<boolean> {
  const anchor = anchorId === null ? null : cy.getElementById(anchorId)
  const before =
    anchor !== null && anchor.nonempty() ? { ...anchor.position() } : null
  // Awaited, so the anchor is read from the finished layout. Layout has
  // always resolved asynchronously, and before ADR 0147 this read it before
  // ELK had run: the translation below never fired.
  await relayoutVisible(cy, direction, mode, showKindLabels, saved)
  if (cy.destroyed()) return false
  const anchored = before !== null && anchor !== null && anchor.nonempty()
  if (anchored) {
    const after = anchor.position()
    const dx = before.x - after.x
    const dy = before.y - after.y
    // Whole-graph translation, so nothing moves RELATIVE to anything else -
    // the layout ELK produced is kept exactly, just slid back under the
    // reader's eye. Routes survive it: every routed edge is stated relative
    // to its own endpoints.
    if (dx !== 0 || dy !== 0) {
      cy.nodes().forEach((node) => {
        const position = node.position()
        node.position({ x: position.x + dx, y: position.y + dy })
      })
    }
  }
  const rescued = rescueIfOffScreen(cy)
  // The anchor's viewport, rescued or not, is no fit of what is drawn: the
  // layout's fit was remembered before the slide, so forget it (#619).
  if (anchored) cy.emit(FRAMING_RELEASED)
  return rescued
}

// Fit only when the result would otherwise be off screen: a reader who can
// still see what they changed does not want the viewport moved. The 40 is
// this rescue's own margin since #474 (no reason recorded); it is not the
// Fit button's, which pads like a layout does.
function rescueIfOffScreen(cy: Core): boolean {
  const visible = cy.elements(':visible')
  if (visible.empty()) return false
  const box = visible.boundingBox()
  const extent = cy.extent()
  const outside =
    box.x2 < extent.x1 ||
    box.x1 > extent.x2 ||
    box.y2 < extent.y1 ||
    box.y1 > extent.y2
  if (!outside) return false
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
  const visible = cy.elements(':visible')
  if (visible.empty()) return false
  fitReserved(cy, visible, FIT_PADDING)
  return true
}

// `dragfree` fires once per drag (unlike `position`, which fires on every
// intermediate frame), so it is the natural trigger for a layout save - but a
// reviewer repositioning several nodes in quick succession should still
// coalesce into one save carrying the final layout, not one write per node.
export const DRAG_SAVE_DEBOUNCE_MS = 500

// Whole-sidecar snapshot of every node's current position, keyed by subject
// id. `layout.save` always writes the full map, never a partial patch, so
// the server's `yarramate/visual-layout/v1` document stays self-consistent
// with whatever the canvas showed at save time.
//
// Scoped to the view's own subjects when `inView` is given (#578). The canvas
// holds the whole model, so an unscoped map was model-sized: 306 entries for
// a six-subject view, nearly all for subjects the view never draws, which
// `applySavedPositions` skips (#273). Scoped by the VIEW, not by what is on
// screen: a subject the quick filter hides right now, or a member inside a
// folded box, keeps its entry, so a drag made with the filter on does not
// erase it and opening the box restores its members where they were.
export function buildPositionMap(
  nodes: NodeCollection,
  inView: ReadonlySet<string> | null = null,
): VisualLayoutPositions {
  const positions: Record<string, { readonly x: number; readonly y: number }> = {}
  nodes.forEach((node) => {
    if (inView !== null && !inView.has(node.id())) return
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
export function applySavedPositions(cy: Core, saved: VisualLayoutPositions | undefined): void {
  if (saved === undefined) return
  cy.nodes().forEach((node) => {
    if (!node.visible() || node.isParent()) return
    const position = saved[node.id()]
    if (position !== undefined) node.position(position)
  })
}

// The sidecar the canvas actually honours: a view the reviewer discarded this
// session yields nothing to pin, every other view passes its sidecar through
// untouched. Session-local by design - the sidecar document stays on disk
// (deleting it is a staged, committed write this canvas does not own), so the
// discard lives beside the canvas instead of pretending to be a file change.
export function effectiveSavedPositions(
  saved: VisualLayoutPositions | undefined,
  viewId: string,
  discardedViews: ReadonlySet<string>,
): VisualLayoutPositions | undefined {
  return discardedViews.has(viewId) ? undefined : saved
}

/** The same session-local discard, for the routes saved beside the positions. */
export function effectiveSavedRoutes(
  saved: VisualLayoutRoutes | undefined,
  viewId: string,
  discardedViews: ReadonlySet<string>,
): VisualLayoutRoutes | undefined {
  return discardedViews.has(viewId) ? undefined : saved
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
  /** Cancels a queued save without unbinding the drag listener. */
  readonly cancelPending: () => void
  /**
   * Sends a queued save now, for a view switch or an unmount (#641), but only
   * if the canvas is still the one the box was dropped on: the dropped box is
   * still on the canvas (the elements were not rebuilt), no layout was in flight
   * at the drop or has been requested since, none is in flight now, and
   * `viewSettled` says the view on screen is the one whose matches were drawn.
   * On any other canvas the queued save is dropped, as it always was, rather
   * than read off elements that are being rebuilt. Does nothing when no save is
   * queued, so a switch or an unmount with no drag behind it writes nothing.
   */
  readonly flush: () => void
  /** Unbinds the drag listener and cancels any queued save. */
  readonly dispose: () => void
}

// A save that fails is reported, never thrown. The delay used to throw inside
// a timer, which is a console error; a flush runs inside a React effect, where
// a throw removes the whole editor and the staged changes in it. Presentation
// never fails a session.
const reportSaveFailure = (error: unknown): void => {
  if (typeof globalThis.reportError === 'function') globalThis.reportError(error)
  else console.error(error)
}

// Wires cytoscape's `dragfree` to a debounced whole-layout save. `getActiveViewId`
// and `onSaveLayout` are read through indirection functions (rather than closed
// over directly) so the component can keep this registration alive for its
// whole lifetime while still always saving against the current view and
// calling the current prop.
//
// The save reads the canvas when it is SENT, at the end of the delay or from
// `flush`, never at the drop. `flush` is the only early send, and it checks
// that the canvas has not changed under the drop first (see `DragSaveHandle`;
// the dropped box is remembered for that check and let go at the save or a
// cancel);
// a canvas that failed the check costs the early send and nothing more, since
// the delay still saves as it always did. `viewSettled` is the component's
// answer to "is the view on screen the one whose matches were drawn".
export function registerDragSave(
  cy: Core,
  getActiveViewId: () => string,
  onSaveLayout: (payload: VisualLayoutSavePayload, drawn: boolean) => void,
  viewSettled: () => boolean = () => true,
): DragSaveHandle {
  let timer: NodeJS.Timeout | null = null
  let dropGeneration: unknown
  // The box that was dropped, kept only while its save is queued.
  let dropped: NodeSingular | null = null
  const cancelPending = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    dropped = null
  }
  const send = () => {
    timer = null
    dropped = null
    const projectionId = getActiveViewId()
    // The unfiltered pseudo-view is not a saved projection; the server
    // rejects a save aimed at it.
    if (projectionId === '') return
    // The routes in force beside the positions they were computed for
    // (ADR 0147); a canvas drawing none writes none, so a `layered` save
    // produces the bytes it always did.
    const routes = buildRouteMap(cy.edges())
    const positions = buildPositionMap(cy.nodes(), viewNodeIds(cy))
    // Whether the editor may go on to hold this as its own layout (#645): no
    // layout is running, the view's matches are drawn, and a layout has placed
    // every box in the save. The write goes either way, and is the same write;
    // `drawn` only decides what the editor keeps, and a canvas that cannot say
    // yes costs the editor its copy, which is how it behaved before.
    const drawn =
      layoutSettled(cy) &&
      viewSettled() &&
      Object.keys(positions).every(
        (id) => cy.getElementById(id).scratch(PLACED) === true,
      )
    try {
      onSaveLayout(
        {
          projectionId,
          positions,
          ...(Object.keys(routes).length === 0 ? {} : { routes }),
        },
        drawn,
      )
    } catch (error) {
      reportSaveFailure(error)
    }
  }
  const flush = () => {
    if (timer === null) return
    const box = dropped
    cancelPending()
    if (
      dropGeneration === cy.scratch(LAYOUT_GENERATION) &&
      box?.inside() === true &&
      layoutSettled(cy) &&
      viewSettled()
    ) {
      send()
    }
  }
  const handler = (event: cytoscape.EventObject) => {
    cancelPending()
    // A drop on a canvas that is not settled can never match at flush: the
    // layout in flight may land before the person leaves, and would then look
    // like an unchanged canvas. NaN equals nothing.
    dropGeneration = layoutSettled(cy) ? cy.scratch(LAYOUT_GENERATION) : NaN
    dropped = event.target as NodeSingular
    timer = setTimeout(send, DRAG_SAVE_DEBOUNCE_MS)
  }
  cy.on('dragfree', 'node', handler)
  return {
    cancelPending,
    flush,
    dispose: () => {
      cy.off('dragfree', 'node', handler)
      cancelPending()
    },
  }
}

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
  /** Saved layout for the active view, or undefined when it has none yet. */
  readonly savedPositions: VisualLayoutPositions | undefined
  /** The routes that layout was drawing when saved (ADR 0147), if it kept any. */
  readonly savedRoutes?: VisualLayoutRoutes
  readonly onSaveLayout: (payload: VisualLayoutSavePayload, drawn: boolean) => void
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
   * no canvas to photograph, which is what the menu reads to stay honest.
   * Handed with it, the Fit button's own fit, for a host's `fit()` (#619).
   */
  readonly onCanvasReady?: (png: (() => string) | null, fit?: () => void) => void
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
export function GraphCanvas({
  graph,
  selectedId,
  onSelect,
  onContextMenu,
  matchedIds,
  quickFilterText,
  nesting,
  faultedIds,
  decorations,
  activeViewId,
  direction,
  layout,
  showKindLabels,
  stylePreset,
  savedPositions,
  savedRoutes,
  onSaveLayout,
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
}: GraphCanvasProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<Core | null>(null)
  // Views whose saved layout the reviewer discarded this session. Per view id,
  // not one flag: discarding view A's pin says nothing about view B's, and
  // returning to A later must not resurrect what was discarded. A drag-save
  // re-arms its view (see `registerDragSave` below): the reviewer's own fresh
  // sidecar supersedes the discard that cleared the old one.
  const [discardedViews, setDiscardedViews] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const effectiveSaved = effectiveSavedPositions(
    savedPositions,
    activeViewId,
    discardedViews,
  )
  const effectiveRoutes = effectiveSavedRoutes(
    savedRoutes,
    activeViewId,
    discardedViews,
  )
  const onSelectRef = useRef(onSelect)
  const onCanvasReadyRef = useRef(onCanvasReady)
  onCanvasReadyRef.current = onCanvasReady
  const onKindDropRef = useRef(onKindDrop)
  onKindDropRef.current = onKindDrop
  const onContextMenuRef = useRef(onContextMenu)
  const isInitialSyncRef = useRef(true)
  const isInitialPresentationSyncRef = useRef(true)
  const activeViewIdRef = useRef(activeViewId)
  const directionRef = useRef(direction)
  const layoutRef = useRef(layout)
  const pendingViewFitRef = useRef(false)
  // The view whose matches were last drawn, '' while there are none (#641).
  // Compared with the active view, never a flag that something has to clear: a
  // view that asks for no new matches (back to one already applied) just stays
  // different, which costs the early send on a switch and nothing else.
  const drawnViewIdRef = useRef(matchedIds === null ? '' : activeViewId)
  const matchedIdsRef = useRef(matchedIds)
  // Seeded with the prop so the mount render never reads as "the quick filter
  // just changed" - the mount effect's own layout frames the first paint.
  const quickFilterTextRef = useRef(quickFilterText)
  // Keep latest onSaveLayout and savedPositions for the drag-save handler
  const onSaveLayoutRef = useRef(onSaveLayout)
  const savedPositionsRef = useRef(effectiveSaved)
  const savedRoutesRef = useRef(effectiveRoutes)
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

  // Keep savedPositionsRef up-to-date for the layoutstop handler. The ref
  // holds the *effective* sidecar - a discarded view's pin is already gone
  // here, so the layoutstop handler never has to know discards exist.
  useEffect(() => {
    savedPositionsRef.current = effectiveSaved
  }, [effectiveSaved])
  useEffect(() => {
    savedRoutesRef.current = effectiveRoutes
  }, [effectiveRoutes])

  // Send a pending drag-save when the active view changes, instead of
  // dropping the reviewer's last drag (#641). The send reads the canvas again,
  // so this effect has to run while the canvas still draws the view that was
  // dragged: it is declared before every effect that moves the canvas to the
  // new view (the one below that moves `activeViewIdRef`, the elements rebuild,
  // the filter apply and the fold rebuild), and those are all plain `useEffect`s,
  // which commit in source order. A `useLayoutEffect` anywhere in that set would
  // run before this one whatever its position.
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

    cyRef.current = cy

    // Hand the shell a way to photograph what is drawn. Cytoscape renders to a
    // canvas, so the only thing that can produce the image is the instance
    // itself; a white background rather than transparent, because a diagram
    // pasted onto a dark surface with transparent gaps is not a picture of
    // what was on screen.
    onCanvasReadyRef.current?.(
      () => cy.png({ full: true, scale: 2, bg: '#ffffff' }),
      () => framingRef.current?.fitAndRemember(),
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

    // Drag-end → debounced layout save with full position snapshot
    dragSaveHandleRef.current = registerDragSave(
      cy,
      () => activeViewIdRef.current,
      (payload, drawn) => {
        // A drag-save writes a fresh sidecar for this view, superseding
        // whatever the reviewer discarded - the new pin is their own work,
        // so it re-arms (#273). Untouched views keep their discards.
        setDiscardedViews((prev) => {
          if (!prev.has(payload.projectionId)) return prev
          const next = new Set(prev)
          next.delete(payload.projectionId)
          return next
        })
        onSaveLayoutRef.current(payload, drawn)
      },
      () => drawnViewIdRef.current === activeViewIdRef.current,
    )

    // A dragged node's edges go back to the stylesheet's straight lines: the
    // routes they carried were computed for where the node was (ADR 0147).
    const disposeRoutes = registerRouteInvalidation(cy)

    // After each layout run places its nodes, pin nodes to their saved
    // positions. The run fits after this, around the pinned positions too, and
    // says so with `LAYOUT_FRAMED`: that framing, not the one standing at
    // `layoutstop`, is the layout's (#619).
    cy.on('layoutstop', () => {
      applySavedPositions(cy, savedPositionsRef.current)
    })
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

  // Update elements whenever the graph itself changes. Keyed on the graph and
  // nothing else: a full remove/re-add plus an unscoped layout over every
  // element (not just what is currently visible) would blow away the
  // filtered, view-scoped canvas and reintroduce the sprawl a view switch once
  // had. A view switch is handled by the pending-fit effect below, which
  // reruns `relayoutVisible` scoped to what is actually shown.
  useEffect(() => {
    if (!cyRef.current) return

    if (isInitialSyncRef.current) {
      isInitialSyncRef.current = false
    } else {
      const elements = graphToElements(graph, nesting, openQuestionCounts, {
        nextQuestionSubjectId,
        folded: folded ?? new Set(),
        memberships,
        showResponsibility,
      })
      cyRef.current.elements().remove()
      cyRef.current.add(elements)
    }

    // Laid out over what the standing filter leaves visible, never over every
    // element: the first paint used to lay out the whole model and then hide
    // most of it, which sprawled the survivors (the filter effect below
    // measured it) and, with routing, would spend seconds placing a graph
    // nobody sees. The refs hold what the filter effect last applied.
    applyFilter(cyRef.current, matchedIdsRef.current, quickFilterTextRef.current)
    void runLayout(
      cyRef.current.elements(':visible'),
      direction,
      layout,
      showKindLabels,
      { positions: savedPositionsRef.current, routes: savedRoutesRef.current },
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
  }, [graph, openQuestionCounts, nextQuestionSubjectId, nesting, memberships, showResponsibility])

  // A FOLD change is an element-set change, so a fit alone will not do: the
  // graph has to be placed again (#473). But the reader's eye is on the box
  // they just clicked, so this rebuilds the elements, lays out with ELK's
  // INTERACTIVE placement seeded from where things already are, anchors the
  // toggled node back to its own screen position, and re-frames only if the
  // result would otherwise be off screen.
  //
  // Separate from the graph effect above and keyed only on the fold set: a
  // fold must not repack the canvas the way a view switch does, and a graph
  // change must not be treated as a fold.
  const previousFoldedRef = useRef<ReadonlySet<string> | null>(null)
  useEffect(() => {
    const cy = cyRef.current
    if (cy === null) return
    const previous = previousFoldedRef.current
    previousFoldedRef.current = folded ?? new Set()
    // Nothing to do on the first run: the mount already drew the fold state.
    if (previous === null) return
    const current = folded ?? new Set<string>()
    const changed = [
      ...[...current].filter((id) => !previous.has(id)),
      ...[...previous].filter((id) => !current.has(id)),
    ]
    if (changed.length === 0) return
    cy.elements().remove()
    cy.add(
      graphToElements(graph, nesting, openQuestionCounts, {
        nextQuestionSubjectId,
        folded: current,
        memberships,
        showResponsibility,
      })
    )
    applyFilter(cy, matchedIds, quickFilterText)
    // The node the reader touched, where exactly one changed. On a fold-all
    // there is no single anchor and the layout is free to place everything.
    void relayoutAfterFold(
      cy,
      direction,
      layout,
      showKindLabels,
      changed.length === 1 ? changed[0]! : null,
      { positions: savedPositionsRef.current, routes: savedRoutesRef.current },
    )
  }, [folded])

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
    // These matches are the active view's (#641).
    if (matchedChanged) drawnViewIdRef.current = activeViewId
    const quickFilterChanged = quickFilterText !== quickFilterTextRef.current
    quickFilterTextRef.current = quickFilterText
    if (pendingViewFitRef.current || matchedChanged) {
      pendingViewFitRef.current = false
      void relayoutVisible(cyRef.current, direction, layout, showKindLabels, {
        positions: savedPositionsRef.current,
        routes: savedRoutesRef.current,
      })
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

  // Session-local discard of the active view's saved layout: record the
  // discard, drop the pin the layoutstop handler would re-apply, and run a
  // fresh layout over what is drawn. The ref is cleared synchronously rather
  // than left to the sync effect above, because `relayoutVisible`'s
  // `layoutstop` can land before React commits the state change - and a
  // discard whose own relayout re-pins the sidecar has discarded nothing.
  // A queued drag-save is cancelled too: it would snapshot the very
  // positions the reviewer just asked to be rid of.
  const discardSavedLayout = (): void => {
    setDiscardedViews((prev) => new Set(prev).add(activeViewId))
    savedPositionsRef.current = undefined
    savedRoutesRef.current = undefined
    dragSaveHandleRef.current?.cancelPending()
    if (cyRef.current !== null) {
      void relayoutVisible(cyRef.current, direction, layout, showKindLabels)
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
    effectiveSaved,
    graph.nodes.map((node) => node.id),
    matchedIds,
  )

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
        <div className="saved-layout-pill" role="status">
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
