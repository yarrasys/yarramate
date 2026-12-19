// What each view's arrangement IS, held as data (ADR 0170).
//
// A layout save used to be a reading of the canvas at the moment it was sent,
// and the canvas is in a state that means something only some of the time: a
// layout still running, a rebuild since the drop, a quick filter hiding
// everything, another view's picture on screen. Here a save reads only this
// record. Only two things change it: a finished layout over a view's whole own
// picture places the boxes nobody has pinned (`placed`), and a drop moves the
// boxes that were dropped (`dropped`). There is no "may I save" question, so
// no state can stick.
//
// Pure: no cytoscape, no React. The canvas reads its boxes and hands them in;
// the host's copy of each sidecar arrives through `hosted`.
import type {
  VisualLayoutPositions,
  VisualLayoutRoutes,
  VisualLayoutSavePayload,
} from '../adapters/visual/protocol-contract.js'

type At = { readonly x: number; readonly y: number }
export type Spots = Record<string, At>

/** The fold overrides a save carries beside the positions (#473). */
export interface Folds {
  readonly folded: readonly string[]
  readonly unfolded: readonly string[]
}

/**
 * Whose picture is on screen: the view it belongs to (`''` for a picture that
 * belongs to none, such as a panel, chat or focus filter) and whether it is
 * that view's OWN (its own query, its own Responsibility setting). A quick
 * filter is not part of a picture; the canvas says so itself.
 */
export interface Picture {
  readonly viewId: string
  readonly own: boolean
}
export const NO_PICTURE: Picture = { viewId: '', own: false }

/** What the canvas knows about its boxes, read when it hands a change in. */
export interface BoxInfo {
  /** The parts a folded box stands for, which are hidden and keep their places. */
  readonly members: (id: string) => readonly string[]
  /** Whether this id is a container whose own place is derived from its parts. */
  readonly isBox: (id: string) => boolean
}

interface Part {
  readonly positions: Spots
  readonly routes: VisualLayoutRoutes
}
interface Entry {
  /** Pinned: loaded from the sidecar, dropped, or sent in a save. */
  held: (Part & { readonly folds: Folds | null }) | null
  /** The last finished layout over the whole of the view's own picture. */
  drawn: Part | null
  /**
   * The last copy the host showed. A copy the host showed longer ago is not
   * remembered: a host that goes back to it has something to say.
   */
  shown: string | null
  /**
   * Every copy this editor has sent, oldest first, as a short hash of its
   * content key. A copy this editor sent is never news, however late its echo
   * arrives, so a late echo of an older save cannot roll the record back over a
   * newer one. Hashes keep the cap large (`SENT_KEPT`) at a small cost, so
   * evicting the oldest never turns a late echo into a rollback in practice.
   */
  readonly sent: Set<number>
  /**
   * True while `held` is only what was dropped before any layout of the view
   * had landed: the view was never laid out, so it is not pinned whole. The
   * layout that lands next places the others around the dropped boxes and
   * pins them (ADR 0170, rule 4).
   */
  partial: boolean
  /**
   * True once a layout over the whole of the view's own picture has finished in
   * this editor (`placed`), whatever the record held from a host copy. A save on
   * request waits for it: a file that names only some of the boxes is not the
   * whole view, and `drawn` cannot say so, because a save empties it.
   */
  laid: boolean
  /**
   * What this editor has dropped since its last save, and the edges whose
   * routes that dropped. Not yet in the host's file, so a copy the host comes
   * back with does not take it away.
   */
  readonly pending: { readonly ids: Set<string>; readonly edges: Set<string> }
  /**
   * The saves this editor has sent and not yet heard about, oldest first, each
   * with the drops it carried (#660). A drop is written when its save LANDS,
   * not when it is sent: until then a copy the host comes back with does not
   * take it away, and a save the host refuses hands its drops back to
   * `pending`.
   */
  readonly flights: Flight[]
}
interface Flight {
  readonly hash: number
  readonly ids: Set<string>
  readonly edges: Set<string>
}

/** What a host holds for one view, as `hosted` takes it. */
export interface HostedCopy {
  readonly positions: VisualLayoutPositions | undefined
  readonly routes: VisualLayoutRoutes | undefined
  readonly folds: Folds | undefined
}

// Sorted keys at every depth, so two copies with the same content have the same
// text whatever order a host built them in (the prototype compared JSON text
// and left the folds out).
const stable = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stable)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, inner]) => [key, stable(inner)]),
    )
  }
  return value
}
/** Text for a value's content: the same for two values that say the same thing. */
export const stableText = (value: unknown): string => JSON.stringify(stable(value))
/** The content of one view's copy: its positions, routes and folds, in no order. */
export const contentKey = (
  positions: VisualLayoutPositions | undefined,
  routes: VisualLayoutRoutes | undefined,
  folds: Folds | null | undefined,
): string =>
  JSON.stringify(
    stable({
      positions: positions ?? null,
      routes: routes !== undefined && Object.keys(routes).length > 0 ? routes : null,
      // No folds and two empty lists say the same thing, so a host that keeps
      // none and a save that sent none are one copy, not news.
      folds:
        folds === null ||
        folds === undefined ||
        (folds.folded.length === 0 && folds.unfolded.length === 0)
          ? null
          : { folded: [...folds.folded].sort(), unfolded: [...folds.unfolded].sort() },
    }),
  )

const without = (routes: VisualLayoutRoutes, gone: ReadonlySet<string>): VisualLayoutRoutes =>
  Object.fromEntries(Object.entries(routes).filter(([id]) => !gone.has(id)))

/**
 * Two boxes that contain nothing on exactly one point is damage an older save
 * wrote (#646, #647): the entries cannot be the person's arrangement, so they
 * are treated as unsaved and the boxes are laid out again. A container and its
 * only part share a centre legitimately, so containers are never counted.
 */
export const unpiled = (
  positions: VisualLayoutPositions,
  isBox: (id: string) => boolean,
): Spots => {
  const at = (p: At) => `${p.x},${p.y}`
  const count = new Map<string, number>()
  for (const [id, p] of Object.entries(positions)) {
    if (!isBox(id)) count.set(at(p), (count.get(at(p)) ?? 0) + 1)
  }
  return Object.fromEntries(
    Object.entries(positions).filter(
      ([id, p]) => isBox(id) || count.get(at(p)) === 1,
    ),
  )
}

// A folded box carries its parts: they keep their place relative to it.
const carry = (into: Spots, from: Spots, next: Spots, info: BoxInfo): void => {
  for (const [id, p] of Object.entries(next)) {
    const was = from[id]
    if (was === undefined) continue
    for (const member of info.members(id)) {
      if (next[member] !== undefined || from[member] === undefined) continue
      into[member] = {
        x: from[member]!.x + p.x - was.x,
        y: from[member]!.y + p.y - was.y,
      }
    }
  }
}

// How many saves are remembered per view, as hashes. A host that never echoes
// must not make this grow for the whole session.
const SENT_KEPT = 1000

// cyrb53: a 53-bit string hash, enough that two copies of one view do not meet.
const hashOf = (text: string): number => {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

export function createArrangements() {
  const entries = new Map<string, Entry>()
  const of = (view: string): Entry => {
    let entry = entries.get(view)
    if (entry === undefined) {
      entry = {
        held: null,
        drawn: null,
        shown: null,
        sent: new Set(),
        partial: false,
        laid: false,
        pending: { ids: new Set(), edges: new Set() },
        flights: [],
      }
      entries.set(view, entry)
    }
    return entry
  }
  return {
    /**
     * The host's copy of a view's sidecar. It replaces what the editor holds
     * only if it says something the editor neither loaded nor sent, compared
     * by content (positions, routes and folds), never by how a host happened
     * to build the object. A host that hands back what it was sent (a refresh
     * after every save, or the late echo of an older save) changes nothing. A
     * host that hands back something this editor never sent
     * (another tab, an edited file) wins for every box, except the boxes this
     * editor has dropped since its last save: those are the person's latest
     * word and not yet in any file, so they stay and go out with the next save.
     * The drops of a save still unanswered stay the same way (#660): sent is
     * not written. A copy that hands back what a save sent says that save, and
     * every one before it, landed.
     */
    hosted(view: string, copy: HostedCopy, isBox: (id: string) => boolean): boolean {
      const entry = of(view)
      const key = contentKey(copy.positions, copy.routes, copy.folds)
      if (key === entry.shown) return false
      entry.shown = key
      // What this editor sent is never news, however late the host shows it.
      const hash = hashOf(key)
      if (entry.sent.has(hash)) {
        const at = entry.flights.findIndex((flight) => flight.hash === hash)
        if (at !== -1) entry.flights.splice(0, at + 1)
        return false
      }
      if (copy.positions === undefined) return false
      const positions: Spots = unpiled(copy.positions, isBox)
      const unsent = entry.held
      const mineIds = new Set(entry.pending.ids)
      const mineEdges = new Set(entry.pending.edges)
      for (const flight of entry.flights) {
        for (const id of flight.ids) mineIds.add(id)
        for (const id of flight.edges) mineEdges.add(id)
      }
      for (const id of mineIds) {
        const mine = unsent?.positions[id]
        if (mine !== undefined) positions[id] = mine
      }
      entry.held =
        Object.keys(positions).length === 0
          ? null
          : {
              positions,
              routes: without(copy.routes ?? {}, mineEdges),
              folds: copy.folds ?? null,
            }
      entry.drawn = null
      entry.partial = false
      return true
    },

    /**
     * What the view was saved with: the folds the record holds, loaded from the
     * host or sent, or null where it holds none. A sidecar that names folds
     * with no positions to pin (`positions: {}`, or every entry taken for
     * damage) leaves no record, so its folds are not held either.
     */
    foldsOf: (view: string): Folds | null => entries.get(view)?.held?.folds ?? null,

    /** What a layout must leave where it is, or null where nothing is pinned. */
    pins: (view: string): Part | null => entries.get(view)?.held ?? null,

    /**
     * A layout over the view's whole own picture finished. It places the boxes
     * nobody has pinned; a pinned box stays. Entries for what the view no
     * longer draws go, and a folded box's hidden parts move with it.
     */
    placed(
      view: string,
      placed: Spots,
      inView: ReadonlySet<string> | null,
      routes: VisualLayoutRoutes,
      info: BoxInfo,
    ): void {
      const entry = of(view)
      entry.laid = true
      const before: Spots = { ...entry.drawn?.positions, ...entry.held?.positions }
      const kept: Spots = {}
      for (const [id, p] of Object.entries(before)) {
        if (placed[id] === undefined && (inView === null || inView.has(id))) kept[id] = p
      }
      const landed: Spots = {}
      for (const [id, p] of Object.entries(placed)) {
        const pin = entry.held?.positions[id]
        landed[id] = pin !== undefined && !info.isBox(id) ? pin : p
      }
      carry(kept, before, landed, info)
      const all = { ...kept, ...landed }
      entry.drawn = { positions: all, routes }
      if (entry.held !== null) {
        // A view dropped on before it was ever laid out is pinned whole by the
        // layout that lands next, around the boxes that were dropped.
        const pinned = entry.partial
          ? all
          : Object.fromEntries(
              Object.entries(all).filter(([id]) => entry.held!.positions[id] !== undefined),
            )
        entry.held = {
          ...entry.held,
          positions: pinned,
          routes: entry.partial ? without(routes, entry.pending.edges) : entry.held.routes,
        }
        entry.partial = false
      }
    },

    /**
     * A drop moved these boxes (and what their move moves). The first drop in
     * a view pins the whole view as it stands: every box the last layout
     * placed, with the dropped ones where they were dropped. The routes of
     * the edges that touch what moved are gone, they were computed for where
     * those boxes were.
     */
    dropped(
      view: string,
      moved: Spots,
      edges: ReadonlySet<string>,
      info: BoxInfo,
    ): void {
      const entry = of(view)
      const apply = (part: Part): Part => {
        const positions = { ...part.positions, ...moved }
        carry(positions, part.positions, moved, info)
        return { positions, routes: without(part.routes, edges) }
      }
      const base =
        entry.held ??
        (entry.drawn === null
          ? { positions: {}, routes: {}, folds: null }
          : { ...entry.drawn, folds: null })
      if (entry.drawn !== null) entry.drawn = apply(entry.drawn)
      if (entry.held === null && entry.drawn === null) entry.partial = true
      const next = apply(base)
      for (const [id, p] of Object.entries(next.positions)) {
        const was = base.positions[id]
        if (was === undefined || was.x !== p.x || was.y !== p.y) entry.pending.ids.add(id)
      }
      for (const id of edges) entry.pending.edges.add(id)
      entry.held = { ...next, folds: base.folds }
    },

    /**
     * What a save says, or null when the view has no record. From here on the
     * whole view is pinned and the record is exactly what was sent, whether or
     * not the host accepts it: a refused save goes out again with the next.
     * The drops it carries are not written yet (#660): they wait in `flights`
     * for the host's answer (`settled`).
     * `order` is the model's subjects, in the order the sidecar lists them, so
     * a box deleted from the model is not written again.
     */
    save(
      view: string,
      order: readonly string[],
      folds: Folds | null,
    ): { positions: VisualLayoutPositions; routes: VisualLayoutRoutes; folds: Folds | null } | null {
      const entry = entries.get(view)
      if (entry === undefined || entry.held === null) return null
      const all: Spots = { ...entry.drawn?.positions, ...entry.held.positions }
      const positions: Spots = {}
      for (const id of order) {
        if (all[id] !== undefined) positions[id] = all[id]!
      }
      const routes = entry.drawn?.routes ?? entry.held.routes
      // The folds the frame carries are the ones the record holds and
      // remembers: a host that echoes this save must be recognised.
      const sent = folds ?? entry.held.folds
      entry.held = { positions, routes, folds: sent }
      entry.drawn = null
      const key = contentKey(positions, routes, sent)
      const hash = hashOf(key)
      // One flight per save, drops or none, so the answers stay in step.
      entry.flights.push({
        hash,
        ids: new Set(entry.pending.ids),
        edges: new Set(entry.pending.edges),
      })
      if (entry.flights.length > SENT_KEPT) entry.flights.shift()
      entry.pending.ids.clear()
      entry.pending.edges.clear()
      entry.sent.delete(hash)
      entry.sent.add(hash)
      if (entry.sent.size > SENT_KEPT) {
        entry.sent.delete(entry.sent.values().next().value as number)
      }
      return { positions, routes, folds: sent }
    },

    /**
     * The host answered the oldest save of this view still unanswered (#660).
     * Landed: its drops are in the file. Refused: nothing was written, so its
     * drops are unwritten again; the copy the host shows next is drawn under
     * them and the next save carries them.
     */
    settled(view: string, landed: boolean): void {
      const entry = entries.get(view)
      const flight = entry?.flights.shift()
      if (entry === undefined || flight === undefined || landed) return
      for (const id of flight.ids) entry.pending.ids.add(id)
      for (const id of flight.edges) entry.pending.edges.add(id)
    },

    /**
     * The connection went: no answer is coming for a save still unanswered, so
     * every view's are counted as not written (#660). One that did land is
     * written again by the next save, which is the same file.
     */
    unanswered(): void {
      for (const entry of entries.values()) {
        for (const flight of entry.flights.splice(0)) {
          for (const id of flight.ids) entry.pending.ids.add(id)
          for (const id of flight.edges) entry.pending.edges.add(id)
        }
      }
    },

    /** The views with a save still unanswered. */
    flying: (): readonly string[] =>
      [...entries].filter(([, entry]) => entry.flights.length > 0).map(([view]) => view),

    /**
     * Makes the view's record whole on request, for a save nobody dragged
     * toward (`saveLayout()`, #642): a view never arranged holds only what its
     * last layout drew (`drawn`), and a save writes only what is pinned, so the
     * layout is pinned as a first drop with nothing moved would pin it. Answers
     * whether there is a whole record to save:
     *  - a record already pinned, or a layout that finished over the view's own
     *    picture: yes (`save` names every box either holds, drawn and pinned
     *    together, so a file with fewer entries than the view has boxes is saved
     *    whole);
     *  - a view dropped on before any layout landed (`partial`): no, one box is
     *    not the view, and the drop's own save is already on its way;
     *  - no layout has finished over the view's whole own picture in this
     *    editor (still running, or Discard just emptied it), whatever a host
     *    copy holds: no. A file naming some of the boxes is not the whole view.
     *    This is the record's own state, not a question asked of the canvas.
     */
    pinWhole(view: string): boolean {
      const entry = entries.get(view)
      if (entry === undefined || entry.partial || !entry.laid) return false
      if (entry.held !== null) return true
      if (entry.drawn === null) return false
      entry.held = { ...entry.drawn, folds: null }
      return true
    },

    /**
     * The record of one view as it stands, to be put back by `restore`. A save
     * on request takes it before it changes anything, so that a send which
     * throws or goes nowhere leaves the record exactly as it was: the pins, the
     * unsent drops, the remembered sends, the folds. Null where the view has no
     * record yet, which `restore` leaves alone. `held` and `drawn` are kept by
     * reference: every writer here replaces them and none edits one in place.
     * A writer that did would need this to copy.
     */
    snapshot(view: string): RecordSnapshot | null {
      const entry = entries.get(view)
      if (entry === undefined) return null
      return {
        held: entry.held,
        drawn: entry.drawn,
        shown: entry.shown,
        partial: entry.partial,
        laid: entry.laid,
        sent: new Set(entry.sent),
        ids: new Set(entry.pending.ids),
        edges: new Set(entry.pending.edges),
        flights: [...entry.flights],
      }
    },

    /** Puts a view's record back as `snapshot` found it. */
    restore(view: string, snapshot: RecordSnapshot | null): void {
      const entry = entries.get(view)
      if (entry === undefined || snapshot === null) return
      entry.held = snapshot.held
      entry.drawn = snapshot.drawn
      entry.shown = snapshot.shown
      entry.partial = snapshot.partial
      entry.laid = snapshot.laid
      entry.sent.clear()
      for (const hash of snapshot.sent) entry.sent.add(hash)
      entry.pending.ids.clear()
      for (const id of snapshot.ids) entry.pending.ids.add(id)
      entry.pending.edges.clear()
      for (const id of snapshot.edges) entry.pending.edges.add(id)
      entry.flights.splice(0, entry.flights.length, ...snapshot.flights)
    },

    /** Discard: the record is empty, and the next drop starts a new one. */
    discard(view: string): void {
      const entry = of(view)
      entry.laid = false
      entry.held = null
      entry.drawn = null
      entry.partial = false
      entry.pending.ids.clear()
      entry.pending.edges.clear()
      // A save still unanswered keeps its place in the queue, so the answers
      // stay in step, and carries nothing a refusal could hand back.
      entry.flights.splice(
        0,
        entry.flights.length,
        ...entry.flights.map(({ hash }) => ({ hash, ids: new Set<string>(), edges: new Set<string>() })),
      )
    },

    /**
     * The view left the list (#674): nothing of it is kept, what the host last
     * showed and what this editor sent included, so a view that comes back
     * under its id takes the host's copy like any view opened for the first
     * time. Not Discard's reset: Discard keeps what was shown, or the next
     * refresh would bring back what the reviewer discarded.
     */
    forget(view: string): void {
      entries.delete(view)
    },
  }
}
export type Arrangements = ReturnType<typeof createArrangements>

/**
 * Which views left the list between two model frames (#668). A view that left
 * is gone: its record, and a save still waiting for it, are forgotten so a
 * later view with the same id starts clean. A view that is listed again in the
 * very next frame (removed and re-added in one refresh), one that was renamed,
 * and every one still listed have not left, so what the reviewer dropped stays.
 * `known` is the list the previous frame carried, empty before the first, so
 * the first frame forgets nothing.
 */
export const viewsThatLeft = (
  known: ReadonlySet<string>,
  listed: readonly string[],
): { readonly left: readonly string[]; readonly known: ReadonlySet<string> } => {
  const now = new Set(listed)
  return { left: [...known].filter((id) => !now.has(id)), known: now }
}

/** A view's record at one moment (see `snapshot`). Opaque to everyone else. */
export interface RecordSnapshot {
  readonly held: Entry['held']
  readonly drawn: Entry['drawn']
  readonly shown: string | null
  readonly partial: boolean
  readonly laid: boolean
  readonly sent: ReadonlySet<number>
  readonly ids: ReadonlySet<string>
  readonly edges: ReadonlySet<string>
  readonly flights: readonly Flight[]
}

/**
 * A host's answer to a layout save, handed to the record of the view it names
 * (#660). An answer that names no view (a host built before the field) is
 * taken for the only view with a save unanswered, and for none where there are
 * several: guessing would hand one view's drops to another.
 */
export const settleLayoutSave = (
  arrangements: Pick<Arrangements, 'settled' | 'flying'>,
  result: { readonly ok: boolean; readonly projectionId?: string },
): void => {
  const flying = arrangements.flying()
  const view = result.projectionId ?? (flying.length === 1 ? flying[0] : undefined)
  if (view !== undefined) arrangements.settled(view, result.ok)
}

/**
 * The save frame for one view's record, or null where the view has none. The
 * shape is the one the canvas has always sent: routes only where the record
 * keeps any, so a layered view's save is byte for byte what it was, and the
 * fold overrides in full beside the positions (#473). Sending pins the record
 * as sent (see `save`).
 */
export function layoutPayload(
  arrangements: Arrangements,
  viewId: string,
  order: readonly string[],
  folds: Folds,
): VisualLayoutSavePayload | null {
  const record = arrangements.save(viewId, order, folds)
  if (record === null) return null
  return {
    projectionId: viewId,
    positions: record.positions,
    ...(Object.keys(record.routes).length === 0 ? {} : { routes: record.routes }),
    folded: folds.folded,
    unfolded: folds.unfolded,
  }
}
