import { createHash } from 'node:crypto';

export const PILOT_MEASUREMENT_PROTOCOL_VERSION = '1.4.0';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export function canonicalizeJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalizeJson).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`)
    .join(',')}}`;
}

// The Quality-mapping identity: the SHA-256 of the canonical JSON of the `deep-fast` and `deep`
// model-tier values per harness; a Quality packet runs on `deep-fast` and, after a tier escalation,
// on `deep`. It is part of the protocol digest, so changing either mapping starts a new protocol
// generation. A digest keeps provider model names out of the portable copy. This module is copied
// byte for byte and cannot import build.mjs; the build fails when this identity differs from the
// digest of `MODEL_TIER_MAPPINGS` `deep-fast` and `deep` there.
export const PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY =
  'sha256:8582a5e94bc4bd7de648abc02373b195ede85e50cfe740a685bc78de5998d28f';

const statePrecedence = [
  ['disabled', '*', 'not-evaluated', 'quality', 'fail-closed'],
  ['invalid', '*', 'not-evaluated', 'quality', 'fail-closed'],
  ['enabled', 'none', 'not-evaluated', 'quality', 'no-generation'],
  ['enabled', 'suspended', 'not-evaluated', 'quality', 'admission-frozen'],
  ['enabled', 'review', 'not-evaluated', 'quality', 'admission-frozen'],
  ['enabled', 'baseline', 'excluded(reason)', 'quality', 'gate-excluded'],
  ['enabled', 'baseline', 'eligible', 'quality', 'baseline-comparator'],
  ['enabled', 'active', 'excluded(reason)', 'quality', 'gate-excluded'],
  ['enabled', 'active', 'eligible', 'fast', 'fast-admission'],
].map(([configState, generationState, eligibility, selectedProfile, decision], index) => ({
  precedence: index + 1,
  configState,
  generationState,
  eligibility,
  selectedProfile,
  decision,
}));

const fallbackMappings = [
  ['gate-selected-quality', 'first-exclusion', 'quality', 'none', false],
  ['profile-unavailable-before-spawn', 'profile-unavailable', 'quality', 'none', false],
  ['fast-admission-changed-before-spawn', 'eligible', 'quality', 'admission-changed', false],
  ['fast-spawn-rejected-after-attempt', 'eligible', 'quality', 'spawn-rejected', true],
  ['fast-worker-abort-after-attempt', 'eligible', 'quality', 'worker-abort', true],
  ['fast-missing-context-escalation', 'eligible', 'quality', 'missing-context', true],
  ['fast-scope-growth-escalation', 'eligible', 'quality', 'scope-growth', true],
  ['fast-new-decision-escalation', 'eligible', 'quality', 'new-decision', true],
  ['fast-requirements-mismatch-escalation', 'eligible', 'quality', 'requirements-mismatch', true],
  ['fast-keywordless-resume-exhausted', 'eligible', 'quality', 'keywordless-exhausted', true],
  ['fast-scope-incident-escalation', 'eligible', 'quality', 'scope-incident', true],
].map(([event, gateDecision, selectedProfile, fallback, fastAttemptConsumed]) => ({
  event,
  gateDecision,
  selectedProfile,
  fallback,
  fastAttemptConsumed,
}));

const pilotControlMappings = [
  ['none', 'none', false, 'none'],
  ['finalization-failed', 'finalization-failed', true, 'none'],
  ['critical-safety-incident', 'critical-safety-incident', false, 'none'],
  ['critical-data-integrity-incident', 'critical-data-integrity-incident', false, 'none'],
  ['critical-authorization-incident', 'critical-authorization-incident', false, 'none'],
  ['critical-scope-incident', 'critical-scope-incident', false, 'none'],
  ['evidence-gap', 'evidence-gap', true, 'none'],
  ['incomplete-record', 'none', true, 'none'],
  ['capacity-exhausted', 'capacity-exhausted', false, 'none'],
  ['control-state-unpersistable', 'none', false, 'value-free'],
].map(([outcome, suspensionReason, incompleteInventory, alert]) => ({
  outcome,
  suspensionReason,
  incompleteInventory,
  alert,
  implementationFallback: 'none',
  productDiff: 'unchanged',
}));

export const PILOT_MEASUREMENT_POLICY_PROJECTION = deepFreeze({
  schema: 1,
  profiles: [
    {
      profile: 'quality',
      intent: 'strongest-available-configured-implementation-capability',
    },
    {
      profile: 'fast',
      intent: 'distinct-lower-cost-lower-latency-native-role-or-per-spawn-tier-capability',
    },
  ],
  configStates: ['disabled', 'invalid', 'enabled'],
  generationStates: ['none', 'baseline', 'active', 'suspended', 'review'],
  eligibilityStates: ['not-evaluated', 'eligible', 'excluded(reason)'],
  selectedProfiles: ['quality', 'fast'],
  gateReasons: [
    'correction-pass',
    'profile-unavailable',
    'trust-boundary',
    'destructive-data',
    'migration',
    'concurrency',
    'unsafe-code',
    'public-compatibility',
    'merge-conflict',
    'unclear-ownership',
    'cross-domain-dependency',
    'unknown-evidence',
  ],
  statePrecedence,
  fallbackMappings,
  fallbacks: [
    'none',
    'admission-changed',
    'spawn-rejected',
    'worker-abort',
    'missing-context',
    'scope-growth',
    'new-decision',
    'requirements-mismatch',
    'keywordless-exhausted',
    'scope-incident',
  ],
  pilotControlMappings,
  pilotControlOutcomes: pilotControlMappings.map(({ outcome }) => outcome),
});

const limits = {
  maxCliInputBytes: 4 * 1024 * 1024,
  maxWorkflowRecordBytes: 1024 * 1024,
  maxDetailedTraceBytes: 4 * 1024 * 1024,
  maxPacketsPerWorkflow: 128,
  maxRequirementsPerTrace: 256,
  maxChecksPerTrace: 256,
  maxFindingsPerTrace: 256,
  maxWorkflowRecordsPerGeneration: 10_000,
  maxGateObservationsPerGeneration: 10_000,
  maxRawGenerationBytes: 256 * 1024 * 1024,
  maxTokenBytes: 128,
  maxRelativePathBytes: 512,
  maxCostValueDigits: 39,
  maxDurationMs: 24 * 60 * 60 * 1000,
  bootEstimateToleranceMs: 5_000,
  wallMonotonicToleranceMs: 2_000,
};

const aggregation = {
  algorithmVersion: 3,
  groupingVersion: 1,
  exactRationalVersion: 1,
  suppressionMinimum: 5,
  cohortMinimum: 5,
  metricStratumMinimum: 5,
  ordinalHalfMinimum: 5,
  periodObservationMinimum: 5,
  baselineEligiblePacketMinimum: 10,
  baselineRecordMinimum: 5,
  caveat: 'observational-unpaired',
};

const metricRegistry = {
  packetInclusion: {
    started: 'counted in every packet metric',
    notStarted: 'excluded from every packet metric and counted only in attemptOutcomes',
    unknown:
      'counted in packet, eligibility, attempted-Fast, fallback-outcome, and cost-unavailable counts; never a success; excluded from cost groups and duration',
  },
  attemptOutcomes: {
    value: 'closed packet counts by attempt: started, not-started, unknown',
  },
  minimumCounting: {
    baselineRecords:
      'completed baseline records, except records whose only first gate reason is correction-pass',
    baselineEligiblePackets: 'eligible packets of completed baseline records',
    cohortRecords:
      'terminal records of the cohort, except records whose only first gate reason is correction-pass',
  },
  ordinalHalves: {
    value: 'chronological halves by record ordinal, reported for information only',
    gating: 'an unavailable split never makes an adoption gate unavailable',
  },
  attemptedFastPackets: {
    numerator: 'packets with selectedProfile fast and fallback none',
    denominator:
      'all packets with a consumed Fast attempt, attempt other than not-started, and modelCompliance other than mismatch',
  },
  admissionChanged: {
    value:
      'a Fast packet that fell back to Quality before its spawn consumed no Fast attempt, is no escalation, and stays out of every attempted-Fast metric',
  },
  modelCompliance: {
    excluded:
      'Fast packets with modelCompliance mismatch leave every Fast metric, duration, and cost and are counted only in modelComplianceOutcomes',
    disclosed: 'Fast packets with modelCompliance unverified stay in the metrics and are counted',
  },
  fastWithoutEscalation: {
    numerator: 'attempted-Fast packets with attempt started and without escalation',
    denominator: 'all attempted-Fast packets with attempt started or unknown',
  },
  fallbackRate: {
    numerator: 'attempted-Fast packets with fallback other than none',
    denominator: 'all attempted-Fast packets with attempt started or unknown',
  },
  workflowCompletion: {
    numerator: 'terminal workflow records completed',
    denominator: 'all terminal workflow records',
  },
  validationSuccess: {
    numerator: 'required-validation records passed',
    denominator: 'all terminal records for which required validation applied',
  },
  reviewFindings: {
    numerator: 'critical and important findings by severity',
    denominator: 'terminal records whose review ran (review status completed)',
  },
  qualityCorrections: {
    numerator: 'quality correction rounds',
    denominator: 'completed workflows',
  },
  mergeGateCorrections: {
    numerator: 'actual correction attempts by closed counter',
    denominator: 'completed observations grouped by mode and harness',
  },
  duration: {
    value: 'bounded integer milliseconds for continuity-valid intervals of started packets',
    unavailable: 'closed started-packet intervals without continuity proof',
  },
  cost: {
    value: 'canonical unsigned decimal totals grouped by compatible kind and unit',
    unavailable: 'missing, incompatible, or unsupported attempt proxy, or attempt unknown',
  },
};

const adoptionGates = [
  {
    gate: 'baseline-sample',
    metric: 'eligibleBaselinePackets',
    comparison: 'gte',
    threshold: { numerator: aggregation.baselineEligiblePacketMinimum, denominator: 1 },
  },
  {
    gate: 'fast-without-escalation',
    metric: 'fastWithoutEscalation',
    comparison: 'gte',
    threshold: { numerator: 4, denominator: 5 },
  },
  {
    gate: 'fallback-frequency',
    metric: 'fallbackOccurrences',
    comparison: 'lt',
    threshold: { numerator: 3, denominator: 1 },
  },
  {
    gate: 'workflow-completion-non-regression',
    metric: 'workflowCompletionDelta',
    comparison: 'gte',
    threshold: { numerator: -1, denominator: 20 },
  },
  {
    gate: 'validation-non-regression',
    metric: 'validationSuccessDelta',
    comparison: 'gte',
    threshold: { numerator: -1, denominator: 20 },
  },
  {
    gate: 'critical-review-non-regression',
    metric: 'criticalReviewFindingDelta',
    comparison: 'lte',
    threshold: { numerator: 0, denominator: 1 },
  },
  {
    gate: 'quality-correction-non-regression',
    metric: 'qualityCorrectionMedianDelta',
    comparison: 'lte',
    threshold: { numerator: 0, denominator: 1 },
  },
  {
    gate: 'merge-gate-non-regression',
    metric: 'mergeGateCorrectionMedianDelta',
    comparison: 'lte',
    threshold: { numerator: 0, denominator: 1 },
  },
  {
    gate: 'cost-benefit',
    metric: 'compatibleCostMedianRatio',
    comparison: 'lte',
    threshold: { numerator: 4, denominator: 5 },
  },
];

const protocolSource = deepFreeze({
  schema: 1,
  version: PILOT_MEASUREMENT_PROTOCOL_VERSION,
  policyProjection: PILOT_MEASUREMENT_POLICY_PROJECTION,
  qualityMappingIdentity: PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY,
  limits,
  timing: {
    algorithmVersion: 1,
    durationUnit: 'integer-milliseconds',
    hostContinuity: 'packet-salted-sha256-hostname',
    bootContinuity: 'wall-minus-uptime',
    bootEstimateToleranceMs: limits.bootEstimateToleranceMs,
    wallMonotonicToleranceMs: limits.wallMonotonicToleranceMs,
    maxDurationMs: limits.maxDurationMs,
  },
  aggregation,
  metricRegistry,
  adoptionGates,
  harnessQualification: {
    schemaVersion: 1,
    file: 'fast-harness-qualification.json',
    location: 'installed-skill-scripts-directory',
    recordKey: ['installKind', 'harnessFamily'],
    fastMappingIdentity: 'sha256-hex-of-canonical-fast-mapping-per-harness',
    unavailable: 'absent, malformed, or unreadable means profile-unavailable',
    portableFastRequires: 'qualified-in-generation-snapshot-and-snapshot-identity-equals-installed',
  },
  enums: {
    cohorts: ['baseline', 'pilot'],
    workflows: ['build', 'refactor', 'fix'],
    harnessFamilies: ['claude', 'codex'],
    installKinds: ['native', 'portable'],
    modelCompliance: ['verified', 'mismatch', 'unverified', 'not-applicable'],
    qualificationOutcomes: ['qualified', 'unqualified', 'unproven'],
    observationModes: ['merge', 'report'],
    observationOutcomes: ['merged', 'reported-ready', 'reported-blocked', 'failed'],
    completionStatuses: ['completed', 'aborted', 'failed', 'abandoned'],
    packetAttempts: ['started', 'not-started', 'unknown'],
    tierEscalations: ['none', 'deep'],
    validationStatuses: ['passed', 'failed', 'not-required', 'unavailable'],
    reviewStatuses: ['completed', 'not-run', 'unavailable'],
    requirementStatuses: ['completed', 'incomplete', 'not-applicable'],
    checkOutcomes: ['passed', 'failed', 'skipped', 'unavailable'],
    findingStatuses: ['open', 'resolved', 'accepted'],
    findingSeverities: ['critical', 'important', 'note'],
    discardDecisions: ['change', 'stop'],
    evaluationResults: ['pass', 'fail', 'unavailable'],
  },
});

export const PILOT_MEASUREMENT_DOCUMENTATION_PROJECTION = deepFreeze(
  Object.fromEntries(
    [
      'schema',
      'version',
      'limits',
      'timing',
      'aggregation',
      'metricRegistry',
      'adoptionGates',
      'harnessQualification',
      'enums',
    ].map((field) => [field, protocolSource[field]]),
  ),
);

export const PILOT_MEASUREMENT_PROTOCOL_DIGEST = `sha256:${createHash('sha256')
  .update(canonicalizeJson(protocolSource), 'utf8')
  .digest('hex')}`;

export const PILOT_MEASUREMENT_PROTOCOL = deepFreeze({
  ...protocolSource,
  digest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
});

export function protocolProjection() {
  return JSON.parse(canonicalizeJson(PILOT_MEASUREMENT_PROTOCOL));
}
