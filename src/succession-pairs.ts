/**
 * What replaces what, as pairs a host can draw (#643).
 *
 * A subject records a succession on the SUCCESSOR and points back at what it
 * replaces (ADR 0080), so `CanvasNode.supersedes` is a field on a node and the
 * canvas draws no line for it. This reads that field into the pairs a line
 * would join, so a host that draws its own picture can draw its own line
 * without re-deriving the rule.
 *
 * It does not draw anything and decides nothing about drawing. The editor draws
 * no succession line (the question of whether, and how, it should is open), a
 * pair is not a relationship, and none of this reaches the graph: `graph.edges`,
 * `yarramate/graph/v2` and `visual-graph/v1` are exactly what they were. A pair
 * has no id, is never selectable as a relationship, is counted in no total, and
 * takes no part in nesting, because it is derived here and nowhere stored.
 *
 * Pure, and it imports nothing, so the subpath that publishes it stays
 * runtime-neutral (`export-purity.test.ts`).
 */

/** The part of a node a succession is read from. A `CanvasNode` satisfies it. */
export interface SuccessionNode {
  readonly id: string
  readonly supersedes: readonly string[]
  readonly supersedesRespect?: Readonly<Record<string, string>>
}

/**
 * One succession as a pair: `from` replaces `to`.
 *
 * `inRespectOf` is the respect of a partial succession (ADR 0109), copied from
 * the successor's `supersedesRespect`, and is absent (not `undefined`) for a
 * total one.
 */
export interface SuccessionPair {
  readonly from: string
  readonly to: string
  readonly inRespectOf?: string
}

/**
 * Every succession whose two ends are both in the graph, one pair each.
 *
 * - **Direction.** From the successor to what it replaces, the way the model
 *   records it. A host that wants the arrow the other way swaps the ends.
 * - **Both ends or nothing.** A pair is returned only when its predecessor is
 *   also a node of `graph`. A view that shows the successor and not what it
 *   replaces gets no pair, rather than a line to nothing; the caller's graph is
 *   the view's contents, and this does not pull a node in.
 * - **One pair per ordered pair.** The compiler already refuses a predecessor
 *   named twice in one list (`YM316`, ADR 0165) and a subject superseding
 *   itself (`YM313`), so a compiled model has neither. A graph assembled some
 *   other way can, and a repeated predecessor yields one pair (the first
 *   entry's respect wins) and a node naming itself yields none, so a host never
 *   draws a loop or the same line twice.
 * - **A scoped succession is one pair**, with its respect, not one per scope:
 *   an entry names one predecessor once.
 * - **Stable order.** By the position of the successor in `graph.nodes`, then
 *   by predecessor id in code-unit order. The order of a node's own
 *   `supersedes` list does not matter, so two equal graphs give the same array.
 *
 * The result is a new array; nothing in `graph` is changed.
 */
export function successionPairs(graph: {
  readonly nodes: readonly SuccessionNode[]
}): readonly SuccessionPair[] {
  const present = new Set<string>()
  for (const node of graph.nodes) present.add(node.id)

  const pairs: SuccessionPair[] = []
  for (const node of graph.nodes) {
    const seen = new Set<string>()
    const predecessors: string[] = []
    for (const predecessor of node.supersedes) {
      if (predecessor === node.id) continue
      if (!present.has(predecessor)) continue
      if (seen.has(predecessor)) continue
      seen.add(predecessor)
      predecessors.push(predecessor)
    }
    predecessors.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    for (const predecessor of predecessors) {
      const respect = node.supersedesRespect?.[predecessor]
      pairs.push(
        respect === undefined
          ? { from: node.id, to: predecessor }
          : { from: node.id, to: predecessor, inRespectOf: respect },
      )
    }
  }
  return pairs
}
