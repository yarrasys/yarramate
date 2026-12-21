// Where a rebuilt canvas puts its boxes while the layout is still being asked
// for (#726). The elements are removed and added again on every refresh, commit
// and fold, and ELK answers later; a box added with no position sits on the
// model origin, and every frame rendered before the answer drew that stack.
// Here a box is added where it already was, and a box with no place anywhere is
// parked out of the way and not painted (`UNPLACED`) until a layout places it.
//
// Pure: no cytoscape instance, no React. The canvas reads what is on screen and
// the record's pins and hands them in.
import type { ElementDefinition } from 'cytoscape'

/** The class a box wears while it has no place of its own (stylesheet: not painted, no events). */
export const UNPLACED = 'unplaced'

/**
 * How opaque an unplaced box is drawn: not at all, for every purpose of a
 * reader, but not 0. Cytoscape's own `visible()` (and so the `:visible`
 * selector every layout run is asked over) is false for an element whose
 * opacity is exactly 0, which would take the very boxes the layout has to
 * place out of the layout. A thousandth is below what an 8-bit canvas can
 * show: each draw rounds to the pixel that was there.
 */
export const UNPLACED_OPACITY = 0.001

export interface Place {
  readonly x: number
  readonly y: number
}

/** Where boxes are, keyed by subject id. */
export type Places = ReadonlyMap<string, Place>

/**
 * The places a rebuild starts from: what was on screen, replaced by what the
 * arrangement record pins (ADR 0170). The record wins because it is what the
 * layout that is about to land will leave in place: a pinned box is never moved
 * by a layout, a drop is in the record the moment it is let go, and a host copy
 * that came with the refresh is what the record now says. Where the two differ
 * the record's place is drawn at once, and the landing leaves it there.
 */
export function mergePlaces(
  onScreen: Places,
  pins: Readonly<Record<string, Place>> | undefined,
): Places {
  if (pins === undefined) return onScreen
  const merged = new Map(onScreen)
  for (const [id, at] of Object.entries(pins)) merged.set(id, { x: at.x, y: at.y })
  return merged
}

export const meanOf = (spots: readonly Place[]): Place | null =>
  spots.length === 0
    ? null
    : {
        x: spots.reduce((sum, at) => sum + at.x, 0) / spots.length,
        y: spots.reduce((sum, at) => sum + at.y, 0) / spots.length,
      }

/** A box to park, with the container it is in. */
export interface Parkable {
  readonly id: string
  readonly parent: string | null
}

/**
 * Where a box with no place waits (#726): at the mean of its placed siblings (a
 * mean of centres lies inside their hull, so the box around them does not
 * stretch), else at its container's place, else at the mean of everything
 * placed, else at the origin. `places` holds only boxes that really are placed.
 */
export function parkedAt(box: Parkable, boxes: readonly Parkable[], places: Places): Place {
  const placedOf = (among: readonly Parkable[]): Place[] =>
    among.flatMap((other) => {
      const at = places.get(other.id)
      return at === undefined ? [] : [at]
    })
  const siblings = meanOf(placedOf(boxes.filter((other) => other.parent === box.parent && other.id !== box.id)))
  const container = box.parent === null ? undefined : places.get(box.parent)
  return siblings ?? container ?? meanOf(placedOf(boxes)) ?? { x: 0, y: 0 }
}

/**
 * Gives every node definition a position, and says which ones have no place.
 *
 * A node with a place is added there. A node without one is parked: at the mean
 * of its placed siblings (a mean of centres lies inside their hull, so the box
 * around them does not stretch), else at its container's place, else at the
 * mean of everything placed, else at the origin. A node is unplaced when it has
 * no place and is a leaf, or is a container all of whose parts are unplaced; a
 * new container around boxes that have places is drawn, since its box is theirs.
 * Edges and every other field pass through untouched.
 */
export function withPlaces(
  definitions: readonly ElementDefinition[],
  places: Places,
): { readonly elements: ElementDefinition[]; readonly unplaced: ReadonlySet<string> } {
  const nodes = definitions.filter((definition) => definition.group === 'nodes')
  const idOf = (definition: ElementDefinition): string => String(definition.data.id)
  const containerOf = (definition: ElementDefinition): string | null =>
    typeof definition.data.parent === 'string' ? definition.data.parent : null
  const partsOf = new Map<string | null, string[]>()
  const boxes: Parkable[] = nodes.map((definition) => ({ id: idOf(definition), parent: containerOf(definition) }))
  for (const box of boxes) {
    const held = partsOf.get(box.parent)
    if (held === undefined) partsOf.set(box.parent, [box.id])
    else held.push(box.id)
  }

  const unplaced = new Set<string>()
  const settled = new Map<string, boolean>()
  const lacksAPlace = (id: string, walking: ReadonlySet<string>): boolean => {
    const known = settled.get(id)
    if (known !== undefined) return known
    let lacks: boolean
    if (places.has(id)) lacks = false
    else {
      const parts = partsOf.get(id)
      lacks =
        parts === undefined ||
        walking.has(id) ||
        parts.every((part) => lacksAPlace(part, new Set([...walking, id])))
    }
    settled.set(id, lacks)
    return lacks
  }

  const elements = definitions.map((definition): ElementDefinition => {
    if (definition.group !== 'nodes') return definition
    const id = idOf(definition)
    const own = places.get(id)
    if (own !== undefined) return { ...definition, position: { x: own.x, y: own.y } }
    if (lacksAPlace(id, new Set())) unplaced.add(id)
    const parked = parkedAt({ id, parent: containerOf(definition) }, boxes, places)
    return { ...definition, position: { x: parked.x, y: parked.y } }
  })
  return { elements, unplaced }
}
