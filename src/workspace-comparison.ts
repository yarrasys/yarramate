import type { GraphClaim, SemanticGraph } from './compiler.js'
import {
  ATTESTATION_PREDICATE_PREFIX,
  attestationClaimId,
  distinctFromClaimId,
  parseAttestationClaimValue,
  presenceClaimId,
  SUPERSEDES_RESPECT_SUFFIX,
  supersedesClaimId,
} from './graph-claims.js'

// Two compiled graphs, fact by fact (ADR 0171). A fact is a claim, matched by
// its claim id. Pure: no git, no clock, no files, and no notion of which graph
// is the newer one. Both graphs must come from the same engine version: graph
// v2 carries none, so that is a rule and not a check.

export interface WorkspaceMove {
  /** A subject of the first graph. */
  readonly from: string
  /** The subject of the second graph it became. */
  readonly to: string
}

export interface WorkspaceComparisonOptions {
  /**
   * Renames the caller knows about, never guessed. One simultaneous mapping
   * from first-graph ids to second-graph ids, applied once: `a to b` with
   * `b to c` is two renames, not `a to c`.
   */
  readonly moves?: readonly WorkspaceMove[]
}

export interface WorkspaceSubjectRef {
  readonly id: string
  readonly type: 'concept' | 'relationship'
  /**
   * A concept's kind, or a relationship's kind (the predicate of its own
   * claim). `null` only for a graph the compiler did not write.
   */
  readonly kind: string | null
}

export interface WorkspaceMovedSubject {
  readonly from: string
  readonly to: string
  readonly type: 'concept' | 'relationship'
}

export type WorkspaceFactObject =
  | { readonly ref: string }
  | { readonly value: string }
  | {
      readonly attestation: {
        readonly topic: string
        readonly by: string
        readonly on: string
        readonly recordedBy: string | null
      }
    }

export interface WorkspaceFactSide {
  readonly predicate: string
  readonly object: WorkspaceFactObject
  /** Only on a relationship's own claim: what the relationship is. */
  readonly relationship?: {
    readonly kind: string
    readonly source: string
    readonly target: string
  }
  /** Only on `from`, and only when a move renamed the claim id. */
  readonly claim?: string
}

export interface WorkspaceFactChange {
  /** The subject that owns the claim, under the second graph's id. */
  readonly subject: string
  /** The second graph's predicate; the first graph's for `removed`. */
  readonly predicate: string
  readonly change: 'added' | 'removed' | 'changed'
  /** The claim id in the second graph's names. */
  readonly claim: string
  readonly from: WorkspaceFactSide | null
  readonly to: WorkspaceFactSide | null
}

export interface WorkspaceComparison {
  readonly format: 'yarramate/workspace-comparison/v1'
  readonly subjects: {
    readonly added: readonly WorkspaceSubjectRef[]
    readonly removed: readonly WorkspaceSubjectRef[]
    readonly moved: readonly WorkspaceMovedSubject[]
  }
  readonly facts: readonly WorkspaceFactChange[]
}

export type WorkspaceMoveIssueCode =
  | 'YMW101'
  | 'YMW102'
  | 'YMW103'
  | 'YMW104'
  | 'YMW105'
  | 'YMW106'
  | 'YMW107'

export type WorkspaceComparisonIssueCode =
  | WorkspaceMoveIssueCode
  | 'YMW108'
  | 'YMW109'

/** A move that cannot be a rename (`YMW101` to `YMW107`). */
export interface WorkspaceMoveIssue {
  readonly code: WorkspaceMoveIssueCode
  readonly message: string
  /** Position of the move in `options.moves`. */
  readonly index: number
  readonly move: WorkspaceMove
}

/**
 * `YMW108`: a graph holds one claim id more than once, so a claim id is not a
 * key in it and nothing can be matched by it (#679). Never guessed.
 */
export interface WorkspaceRepeatedClaimIssue {
  readonly code: 'YMW108'
  readonly message: string
  readonly graph: 'from' | 'to'
  readonly claim: string
  /** How many claims in that graph carry the id. */
  readonly count: number
}

/**
 * `YMW109`: `moves` is not an array (`index` is `null`), or an entry of it is
 * not an object (`index` is its position).
 */
export interface WorkspaceMalformedMovesIssue {
  readonly code: 'YMW109'
  readonly message: string
  readonly index: number | null
}

export type WorkspaceComparisonIssue =
  | WorkspaceMoveIssue
  | WorkspaceRepeatedClaimIssue
  | WorkspaceMalformedMovesIssue

export type WorkspaceComparisonResult =
  | { readonly ok: true; readonly comparison: WorkspaceComparison }
  | { readonly ok: false; readonly issues: readonly WorkspaceComparisonIssue[] }

const CONCEPT_KIND_PREDICATE = 'yarramate/concept/kind'
const DISTINCT_FROM_PREDICATE = 'yarramate/identity/distinct-from'
const SUPERSEDES_PREDICATE = 'yarramate/lineage/supersedes'
const SUPERSEDES_RESPECT_PREDICATE = 'yarramate/lineage/supersedes-respect'
const PRESENT_IN_PREDICATE = 'yarramate/state/present-in'

// UTF-16 code unit order (what `<` on strings is), never `localeCompare`: that
// follows the machine's ICU data, and two runs over one pair must be
// byte-identical wherever they run.
const order = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

// A subject id contains no `~`, and every claim id is the subject's own id or
// that id, a `~`, and a suffix. So the first segment is the owning subject.
const ownerOf = (claimId: string): string => {
  const at = claimId.indexOf('~')
  return at === -1 ? claimId : claimId.slice(0, at)
}

// A sign-off is its subject, its topic and its authority (ADR 0172), whatever
// id its graph gave it: a graph compiled before the id carried the authority
// holds `<subject>~attestation-<topic>`, and one compiled since holds the
// authority too. The comparison therefore names every attestation claim by the
// id derived from what it says, on both sides, with or without moves, and the
// claim id a graph holds is reported only where it differs. A claim whose
// packed value does not parse has nothing to derive from and keeps its own id.
const attestationIdOf = (
  claim: GraphClaim,
  through: (id: string) => string,
): string | undefined => {
  if (!claim.predicate.startsWith(ATTESTATION_PREDICATE_PREFIX)) return undefined
  if (!('value' in claim.object)) return undefined
  const parsed = parseAttestationClaimValue(claim.object.value)
  if (parsed === undefined) return undefined
  return attestationClaimId(
    through(ownerOf(claim.id)),
    claim.predicate.slice(ATTESTATION_PREDICATE_PREFIX.length),
    through(parsed.by),
  )
}

const repeatedClaims = (
  graph: SemanticGraph,
  which: 'from' | 'to',
): readonly WorkspaceRepeatedClaimIssue[] => {
  const counts = new Map<string, number>()
  for (const claim of graph.claims) {
    // The id the comparison matches on: an attestation's is derived (above), so
    // two authorities who shared one id in an old graph are two claims here, and
    // the same authority twice is still a repeat.
    const id = attestationIdOf(claim, (subject) => subject) ?? claim.id
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return [...counts]
    .filter(([, count]) => count > 1)
    .sort(([left], [right]) => order(left, right))
    .map(([claim, count]) => ({
      code: 'YMW108' as const,
      message: `The ${which} graph holds claim id "${claim}" ${count} times, so it cannot be matched by id`,
      graph: which,
      claim,
      count,
    }))
}

const malformedMoves = (
  moves: unknown,
): readonly WorkspaceMalformedMovesIssue[] => {
  if (!Array.isArray(moves)) {
    return [{ code: 'YMW109', message: '"moves" is not an array', index: null }]
  }
  return moves.flatMap((entry: unknown, index) =>
    typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? []
      : [
          {
            code: 'YMW109' as const,
            message: `Move ${index} is not an object`,
            index,
          },
        ],
  )
}

interface PositionedMove {
  readonly move: WorkspaceMove
  /** Position in the list the caller passed. */
  readonly index: number
}

const checkMoves = (
  from: SemanticGraph,
  to: SemanticGraph,
  listed: readonly PositionedMove[],
): readonly WorkspaceMoveIssue[] => {
  const moves = listed.map(({ move }) => move)
  const before = new Map(from.subjects.map(({ id, type }) => [id, type]))
  const after = new Map(to.subjects.map(({ id, type }) => [id, type]))
  const movedAway = new Set(moves.map((move) => move.from))
  const seenFrom = new Set<string>()
  const seenTo = new Set<string>()
  const issues: WorkspaceMoveIssue[] = []
  listed.forEach(({ move, index }) => {
    const report = (code: WorkspaceMoveIssueCode, message: string) =>
      issues.push({ code, message, index, move })
    const fromType = before.get(move.from)
    const toType = after.get(move.to)
    if (fromType === undefined) {
      report('YMW101', `Move ${index}: "${move.from}" is not a subject of the first graph`)
    }
    if (toType === undefined) {
      report('YMW102', `Move ${index}: "${move.to}" is not a subject of the second graph`)
    }
    if (move.from === move.to) {
      report('YMW107', `Move ${index}: "${move.from}" is moved to itself`)
    }
    if (seenFrom.has(move.from)) {
      report('YMW103', `Move ${index}: "${move.from}" is moved more than once; a subject cannot split`)
    }
    if (seenTo.has(move.to)) {
      report('YMW104', `Move ${index}: more than one subject is moved to "${move.to}"; a merge is not a rename`)
    }
    seenFrom.add(move.from)
    seenTo.add(move.to)
    if (
      fromType !== undefined &&
      toType !== undefined &&
      fromType !== toType
    ) {
      report('YMW106', `Move ${index}: "${move.from}" is a ${fromType} and "${move.to}" is a ${toType}`)
    }
    if (
      move.from !== move.to &&
      before.has(move.to) &&
      !movedAway.has(move.to)
    ) {
      report('YMW105', `Move ${index}: "${move.to}" is already a subject of the first graph and is not moved away, so the two would be one`)
    }
  })
  return issues
}

interface Fact {
  /** The claim id in the second graph's names. */
  readonly id: string
  readonly owner: string
  /** What is compared: the claim with the move applied. */
  readonly key: string
  /** What is reported: the claim as its own graph wrote it. */
  readonly side: WorkspaceFactSide
  readonly originalId: string
}

const factsOf = (
  graph: SemanticGraph,
  rename: ReadonlyMap<string, string>,
): ReadonlyMap<string, Fact> => {
  const through = (id: string) => rename.get(id) ?? id
  const relationships = new Set(
    graph.subjects.filter(({ type }) => type === 'relationship').map(({ id }) => id),
  )
  // A succession's respect claim names no predecessor of its own; its id is the
  // succession claim's, suffixed. Settle the successions' new ids first.
  const successionIds = new Map<string, string>()
  for (const claim of graph.claims) {
    if (claim.predicate === SUPERSEDES_PREDICATE && 'ref' in claim.object) {
      successionIds.set(
        claim.id,
        supersedesClaimId(through(ownerOf(claim.id)), through(claim.object.ref)),
      )
    }
  }
  const idOf = (claim: GraphClaim): string => {
    // Whatever the moves, an attestation is read by its content (ADR 0172).
    const attestation = attestationIdOf(claim, through)
    if (attestation !== undefined) return attestation
    if (rename.size === 0) return claim.id
    const owner = through(ownerOf(claim.id))
    if ('ref' in claim.object) {
      const ref = through(claim.object.ref)
      if (claim.predicate === PRESENT_IN_PREDICATE) return presenceClaimId(owner, ref)
      if (claim.predicate === DISTINCT_FROM_PREDICATE) return distinctFromClaimId(owner, ref)
      if (claim.predicate === SUPERSEDES_PREDICATE) return supersedesClaimId(owner, ref)
    }
    if (claim.predicate === SUPERSEDES_RESPECT_PREDICATE) {
      const base = claim.id.endsWith(SUPERSEDES_RESPECT_SUFFIX)
        ? claim.id.slice(0, -SUPERSEDES_RESPECT_SUFFIX.length)
        : undefined
      const moved = base === undefined ? undefined : successionIds.get(base)
      if (moved !== undefined) return `${moved}${SUPERSEDES_RESPECT_SUFFIX}`
    }
    return owner + claim.id.slice(ownerOf(claim.id).length)
  }
  const objectOf = (claim: GraphClaim): WorkspaceFactObject => {
    if (claim.predicate.startsWith(ATTESTATION_PREDICATE_PREFIX) && 'value' in claim.object) {
      const parsed = parseAttestationClaimValue(claim.object.value)
      if (parsed !== undefined) {
        return {
          attestation: {
            topic: claim.predicate.slice(ATTESTATION_PREDICATE_PREFIX.length),
            by: parsed.by,
            on: parsed.on,
            recordedBy: parsed.recordedBy ?? null,
          },
        }
      }
    }
    return 'ref' in claim.object
      ? { ref: claim.object.ref }
      : { value: claim.object.value }
  }
  const facts = new Map<string, Fact>()
  for (const claim of graph.claims) {
    const object = objectOf(claim)
    const side: WorkspaceFactSide = {
      predicate: claim.predicate,
      object,
      ...(relationships.has(claim.id) && 'ref' in object
        ? {
            relationship: {
              kind: claim.predicate,
              source: claim.subject,
              target: object.ref,
            },
          }
        : {}),
    }
    const id = idOf(claim)
    const rewritten =
      'ref' in object
        ? ['r', through(object.ref)]
        : 'value' in object
          ? ['v', object.value]
          : [
              'a',
              object.attestation.topic,
              through(object.attestation.by),
              object.attestation.on,
              object.attestation.recordedBy,
            ]
    facts.set(id, {
      id,
      owner: through(ownerOf(claim.id)),
      key: JSON.stringify([through(claim.subject), claim.predicate, rewritten]),
      side,
      originalId: claim.id,
    })
  }
  return facts
}

const kindsOf = (graph: SemanticGraph): ReadonlyMap<string, string> => {
  const kinds = new Map<string, string>()
  const relationships = new Set(
    graph.subjects.filter(({ type }) => type === 'relationship').map(({ id }) => id),
  )
  for (const claim of graph.claims) {
    if (claim.predicate === CONCEPT_KIND_PREDICATE && 'value' in claim.object) {
      kinds.set(claim.subject, claim.object.value)
    } else if (relationships.has(claim.id)) {
      kinds.set(claim.id, claim.predicate)
    }
  }
  return kinds
}

const sideOf = (fact: Fact, id: string): WorkspaceFactSide =>
  fact.originalId === id ? fact.side : { ...fact.side, claim: fact.originalId }

export function compareWorkspaces(
  from: SemanticGraph,
  to: SemanticGraph,
  options: WorkspaceComparisonOptions = {},
): WorkspaceComparisonResult {
  // `options` and `moves` are typed, but they are also read from stored JSON.
  const given: unknown = options?.moves
  const malformed = given === undefined || given === null ? [] : malformedMoves(given)
  const listed: readonly PositionedMove[] =
    malformed.length > 0 || !Array.isArray(given)
      ? []
      : // A move listed twice, identically, is one move.
        (given as readonly WorkspaceMove[])
          .map((move, index) => ({ move, index }))
          .filter(
            ({ move }, at, all) =>
              all.findIndex(
                (other) =>
                  other.move.from === move.from && other.move.to === move.to,
              ) === at,
          )
  const moves = listed.map(({ move }) => move)
  const issues: readonly WorkspaceComparisonIssue[] = [
    ...repeatedClaims(from, 'from'),
    ...repeatedClaims(to, 'to'),
    ...malformed,
    ...checkMoves(from, to, listed),
  ]
  if (issues.length > 0) return { ok: false, issues }

  const rename = new Map(moves.map((move) => [move.from, move.to]))
  const through = (id: string) => rename.get(id) ?? id
  const before = factsOf(from, rename)
  const after = factsOf(to, new Map())

  const fromKinds = kindsOf(from)
  const toKinds = kindsOf(to)
  // A subject is its id and its type: a concept replaced by a relationship of
  // the same id is one removed and one added.
  const subjectKey = ({ id, type }: SemanticGraph['subjects'][number]) =>
    `${type} ${id}`
  const toKeys = new Set(to.subjects.map(subjectKey))
  const movedKeys = new Set(
    from.subjects.map((subject) =>
      subjectKey({ ...subject, id: through(subject.id) }),
    ),
  )
  const ref = (
    { id, type }: SemanticGraph['subjects'][number],
    kinds: ReadonlyMap<string, string>,
  ): WorkspaceSubjectRef => ({ id, type, kind: kinds.get(id) ?? null })

  const facts: WorkspaceFactChange[] = []
  for (const [id, fact] of before) {
    const other = after.get(id)
    if (other === undefined) {
      facts.push({
        subject: fact.owner,
        predicate: fact.side.predicate,
        change: 'removed',
        claim: id,
        from: sideOf(fact, id),
        to: null,
      })
    } else if (other.key !== fact.key) {
      facts.push({
        subject: other.owner,
        predicate: other.side.predicate,
        change: 'changed',
        claim: id,
        from: sideOf(fact, id),
        to: other.side,
      })
    }
  }
  for (const [id, fact] of after) {
    if (!before.has(id)) {
      facts.push({
        subject: fact.owner,
        predicate: fact.side.predicate,
        change: 'added',
        claim: id,
        from: null,
        to: fact.side,
      })
    }
  }
  facts.sort(
    (left, right) =>
      order(left.subject, right.subject) ||
      order(left.predicate, right.predicate) ||
      order(left.claim, right.claim),
  )

  const byId = (left: WorkspaceSubjectRef, right: WorkspaceSubjectRef) =>
    order(left.id, right.id)
  return {
    ok: true,
    comparison: {
      format: 'yarramate/workspace-comparison/v1',
      subjects: {
        added: to.subjects
          .filter((subject) => !movedKeys.has(subjectKey(subject)))
          .map((subject) => ref(subject, toKinds))
          .sort(byId),
        removed: from.subjects
          .filter(
            (subject) =>
              !toKeys.has(subjectKey({ ...subject, id: through(subject.id) })),
          )
          .map((subject) => ref(subject, fromKinds))
          .sort(byId),
        moved: moves
          .map((move) => ({
            from: move.from,
            to: move.to,
            type: to.subjects.find(({ id }) => id === move.to)!.type,
          }))
          .sort((left, right) => order(left.from, right.from)),
      },
      facts,
    },
  }
}
