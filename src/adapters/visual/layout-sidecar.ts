/**
 * The layout sidecar, read back the one way (#503).
 *
 * A drag saves `.yarramate/visual-layout/<projectionId>.yaml` (ADR 0085), and
 * since 1.25.0 the routes and the fold state ride in it beside the positions
 * (ADR 0147, #473). Two hosts write that file and two hosts have to read it:
 * the session server from disk, the local host a product mounts from its
 * store. Until this module the server had a reader and the local host had
 * none, so on a mounted host a saved drag was written faithfully and never
 * applied again - found by ApertureX on 1.25.0 (#503). One reader here, and
 * the two cannot drift apart a second time.
 *
 * Pure: it takes sources and returns what the model carries. Whoever can read
 * a directory or a store hands the bytes over.
 */
import { parse } from 'yaml'
import { validateVisualLayout } from '../../schema-validation.js'
import type {
  VisualLayoutPositions,
  VisualLayoutRoutes,
} from './protocol-contract.js'
import type { VisualRenderedModel } from './wire.js'

/** Where every host writes a projection's sidecar, and reads it back from. */
export const LAYOUT_SIDECAR_DIR = '.yarramate/visual-layout'

export const layoutSidecarPath = (projectionId: string): string =>
  `${LAYOUT_SIDECAR_DIR}/${projectionId}.yaml`

/** A path a store or directory holds that could be a sidecar. */
export const isLayoutSidecarPath = (path: string): boolean =>
  path.startsWith(`${LAYOUT_SIDECAR_DIR}/`) &&
  !path.slice(LAYOUT_SIDECAR_DIR.length + 1).includes('/') &&
  (path.endsWith('.yaml') || path.endsWith('.yml'))

/**
 * What a host holds in memory for a view after it saved that view's sidecar:
 * exactly what the sidecar now says (#650). A save that carries no routes
 * writes a sidecar without them, and the same goes for the fold state; the
 * entry a host kept from an earlier save would come back on the next `model`
 * frame, and the next drag would write it into the file. So an entry the save
 * did not carry is dropped, and a map left empty is left out, as
 * `readLayoutSidecars` leaves it out on a reload. Other views are untouched.
 *
 * One function for both hosts, so the two cannot drift apart over what a save
 * means any more than they can over how a sidecar is read.
 */
export const withSavedSidecar = (
  model: VisualRenderedModel,
  save: {
    readonly projectionId: string
    readonly positions: VisualLayoutPositions
    readonly folded?: readonly string[]
    readonly unfolded?: readonly string[]
    readonly routes?: VisualLayoutRoutes
  },
): VisualRenderedModel => {
  const { projectionId } = save
  const { folds: heldFolds, routes: heldRoutes, ...rest } = model
  const without = <T>(held: { readonly [id: string]: T } | undefined) =>
    Object.fromEntries(
      Object.entries(held ?? {}).filter(([id]) => id !== projectionId),
    ) as { [id: string]: T }
  const routes =
    save.routes === undefined
      ? without(heldRoutes)
      : { ...heldRoutes, [projectionId]: save.routes }
  const folds =
    save.folded === undefined && save.unfolded === undefined
      ? without(heldFolds)
      : {
          ...heldFolds,
          [projectionId]: {
            folded: save.folded ?? [],
            unfolded: save.unfolded ?? [],
          },
        }
  return {
    ...rest,
    layouts: { ...model.layouts, [projectionId]: save.positions },
    ...(Object.keys(folds).length === 0 ? {} : { folds }),
    ...(Object.keys(routes).length === 0 ? {} : { routes }),
  }
}

/**
 * What a host holds in memory for a view once it has read that view's sidecar
 * again (#665): exactly what the file says, or nothing where the file is gone
 * or says nothing of this view. The same replace-not-merge rule as
 * `withSavedSidecar`, for a reading instead of a write, so the two cannot
 * disagree about what an entry the file does not carry means. Other views are
 * untouched.
 */
export const withReadSidecar = (
  model: VisualRenderedModel,
  projectionId: string,
  read: Pick<LayoutSidecars, 'layouts' | 'folds' | 'routes'>,
): VisualRenderedModel => {
  const { folds: heldFolds, routes: heldRoutes, layouts: heldLayouts, ...rest } = model
  const replace = <T>(
    held: { readonly [id: string]: T } | undefined,
    now: { readonly [id: string]: T },
  ): { [id: string]: T } => {
    const kept = Object.fromEntries(
      Object.entries(held ?? {}).filter(([id]) => id !== projectionId),
    ) as { [id: string]: T }
    return now[projectionId] === undefined ? kept : { ...kept, [projectionId]: now[projectionId] }
  }
  const folds = replace(heldFolds, read.folds)
  const routes = replace(heldRoutes, read.routes)
  return {
    ...rest,
    layouts: replace(heldLayouts, read.layouts),
    ...(Object.keys(folds).length === 0 ? {} : { folds }),
    ...(Object.keys(routes).length === 0 ? {} : { routes }),
  }
}

/**
 * What a host does with a layout save its store refused because the file moved
 * (#665, #693): the message the reviewer is shown, and what the file says now,
 * read again so the host can show it and name its revision on the next save.
 * One function for both hosts, so the two cannot word it differently or read
 * the file differently. `now` is what the store holds for the sidecar after
 * the refusal, or undefined where the file is gone.
 *
 * What the message says is what happens on screen. A refused save wrote
 * nothing, and the editor keeps what it carried as not yet written: the boxes
 * the reviewer moved and the folds they changed since the last landed save are
 * drawn over the other writer's arrangement and go out with the next save
 * (#660, #691). Where the file is gone, or holds nothing readable for the
 * view, the editor has no copy to show, so what the reviewer has stays.
 */
export const refusedLayoutSave = (
  projectionId: string,
  now: { readonly source: string; readonly revision: string } | undefined,
): {
  readonly message: string
  readonly reread: Pick<LayoutSidecars, 'layouts' | 'folds' | 'routes'>
  readonly revision: string | undefined
} => {
  const reread =
    now === undefined
      ? { layouts: {}, folds: {}, routes: {} }
      : readLayoutSidecars([{ path: layoutSidecarPath(projectionId), source: now.source }])
  const message =
    now === undefined
      ? `The saved layout of "${projectionId}" was removed elsewhere. Your last changes are not saved yet; the next change saves them.`
      : reread.layouts[projectionId] === undefined
        ? `The saved layout of "${projectionId}" was replaced elsewhere by a file with no arrangement in it. Your last changes are not saved yet; the next change saves them.`
        : `The layout of "${projectionId}" was changed elsewhere. The other arrangement is shown. The boxes and folds you changed stay as you left them and are not saved yet; the next change saves them.`
  return { message, reread, revision: now?.revision }
}

export interface LayoutSidecars {
  readonly layouts: Record<string, VisualLayoutPositions>
  readonly folds: Record<string, { folded: string[]; unfolded: string[] }>
  readonly routes: Record<string, VisualLayoutRoutes>
}

/**
 * What the sidecars say, keyed by the projection id each one names.
 *
 * Presentation state must never fail a session (ADR 0023): a source that does
 * not parse or does not validate is skipped, not reported. A sidecar written
 * before #473 has neither fold list and says nothing about folding rather
 * than "fold nothing" - the view's own default decides - so only a sidecar
 * that STATES a fold yields a `folds` entry. A sidecar written before the
 * routes says nothing about them, and the layout recomputes.
 */
export const readLayoutSidecars = (
  sources: Iterable<{ readonly path: string; readonly source: string }>,
): LayoutSidecars => {
  const layouts: Record<string, VisualLayoutPositions> = {}
  const folds: Record<string, { folded: string[]; unfolded: string[] }> = {}
  const routes: Record<string, VisualLayoutRoutes> = {}
  for (const { source } of sources) {
    let parsed: unknown
    try {
      parsed = parse(source)
    } catch {
      continue
    }
    if (!validateVisualLayout(parsed)) continue
    const sidecar = parsed as {
      readonly projectionId: string
      readonly positions: VisualLayoutPositions
      readonly folded?: readonly string[]
      readonly unfolded?: readonly string[]
      readonly routes?: VisualLayoutRoutes
    }
    layouts[sidecar.projectionId] = sidecar.positions
    if (sidecar.routes !== undefined) routes[sidecar.projectionId] = sidecar.routes
    if (sidecar.folded !== undefined || sidecar.unfolded !== undefined) {
      folds[sidecar.projectionId] = {
        folded: [...(sidecar.folded ?? [])],
        unfolded: [...(sidecar.unfolded ?? [])],
      }
    }
  }
  return { layouts, folds, routes }
}
