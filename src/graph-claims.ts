import type { NativeSuccession } from './operations.js'

// The two readers of a `supersedes` entry, whichever shape it was written in.
// Here rather than beside the compiler so the browser can use them too.
export const successionSubject = (entry: NativeSuccession): string =>
  typeof entry === 'string' ? entry : entry.subject

export const successionScope = (
  entry: NativeSuccession,
): string | undefined =>
  typeof entry === 'string' ? undefined : entry.inRespectOf

export const ATTESTATION_PREDICATE_PREFIX = 'yarramate/attestation/'

const utf8Encoder = new TextEncoder()

export const utf8Hex = (value: string): string => {
  let hex = ''
  for (const byte of utf8Encoder.encode(value)) {
    hex += byte.toString(16).padStart(2, '0')
  }
  return hex
}

// The ids of the claims whose id is derived from the OTHER thing they name
// (a state, a distinct subject, a predecessor) rather than from a position or
// an authored id. Here, beside the packers, so the compiler that writes them
// and a comparison that has to re-derive them after a rename read one
// definition.
export const presenceClaimId = (subject: string, state: string) =>
  `${subject}~present-in-${utf8Hex(state)}`

export const distinctFromClaimId = (subject: string, other: string) =>
  `${subject}~distinct-from-${utf8Hex(other)}`

export const supersedesClaimId = (subject: string, predecessor: string) =>
  `${subject}~supersedes-${utf8Hex(predecessor)}`

// A sign-off is its subject, its topic and its authority (ADR 0172): two
// authorities on one topic are two claims, and one authority signing again is
// the same claim with a new day. The authority is the qualified reference the
// packed value carries. Hex has no hyphen, so the last segment is always the
// authority and everything between `attestation-` and it is the topic, which
// may hold hyphens itself.
export const attestationClaimId = (
  subject: string,
  topic: string,
  authority: string,
) => `${subject}~attestation-${topic}-${utf8Hex(authority)}`

// A succession's respect is a claim beside it whose id is the succession's,
// suffixed, so the two correlate (see the compiler).
export const SUPERSEDES_RESPECT_SUFFIX = '~respect'

// An attestation claim packs the authority, the date it was given, and
// the recorder when a machine held the pen. A reference carries no
// spaces and the date is fixed width, so the three parse back out of one
// value unambiguously wherever a reader needs them.
export const attestationClaimValue = (attestation: {
  readonly by: string
  readonly on: string
  readonly recordedBy?: string
}): string =>
  attestation.recordedBy === undefined
    ? `${attestation.by} ${attestation.on}`
    : `${attestation.by} ${attestation.on} ${attestation.recordedBy}`

export interface AttestationClaimParts {
  readonly by: string
  readonly on: string
  readonly recordedBy?: string
}

export const parseAttestationClaimValue = (
  value: string,
): AttestationClaimParts | undefined => {
  const match = /^(\S+) ([0-9]{4}-[0-9]{2}-[0-9]{2})(?: ([\s\S]+))?$/.exec(value)
  if (match === null) return undefined
  const recordedBy = match[3]
  return {
    by: match[1]!,
    on: match[2]!,
    ...(recordedBy === undefined ? {} : { recordedBy }),
  }
}

export interface ConstraintExpectsParts {
  readonly provider: string
  readonly key: string
  readonly value: string
}

// Mirrors the compiler's own write-side encoding (ADR 0075): provider and
// key admit no whitespace, so the first two spaces delimit them and
// everything after the second space is the expected value verbatim, spaces
// included. This is the sole authority for decoding the value written at
// the constraint's `expects` claim — reconciliation.ts delegates here
// rather than mirroring the regex itself.
export const parseConstraintExpectsValue = (
  value: string,
): ConstraintExpectsParts | undefined => {
  const match = /^(\S+) (\S+) ([\s\S]+)$/.exec(value)
  if (match === null) return undefined
  return {
    provider: match[1]!,
    key: match[2]!,
    value: match[3]!,
  }
}
