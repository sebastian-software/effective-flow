// How many runs a scenario owes and how many archived runs count as complete.
//
// This module is deliberately not an instrument file, like `round-core.mjs`, `host-abort.mjs` and
// `profile.mjs`: it decides how many attempts a round provisions and which archived generations
// verification accepts, never what a run sees. Every suite hashes `suite.mjs`, so the count could
// not change there without staling every archived round of every suite; its `REQUIRED_RUNS` export
// is dead, no module may import it (a guard test enforces that), and the next deliberate
// instrument change to `suite.mjs` deletes it.

// New rounds provision and publish this many slots per scenario.
export const ROUND_RUNS = 3;

// The run count of every generation recorded before the three-run rule. A complete, contiguous
// five-run archive stays current under the existing freshness and integrity rules.
export const LEGACY_COMPLETE_RUNS = 5;

// Suites whose hashed instrument hard-codes another pairing. build-context pairs five slots in
// `provisional-release.mjs`, `archive.mjs` and `evidence.mjs`, all of them hashed, so it keeps five.
export const SUITE_ROUND_RUNS = Object.freeze({ 'build-context': 5 });

// Retries backed by a validated host-abort receipt count against this per-slot budget, never against
// a suite's `retryDiscardLimit`. It stays small because a host error line can also come from the
// run itself: a product error that recurs exhausts it after two retries and stops the round for
// investigation instead of being discarded as noise.
export const HOST_ABORT_RETRY_LIMIT = 2;

function suiteName(suite) {
  return typeof suite === 'string' ? suite : suite?.name;
}

// The slot count a new round of `suite` provisions and publishes.
export function roundRuns(suite) {
  const name = suiteName(suite);
  return Object.hasOwn(SUITE_ROUND_RUNS, name) ? SUITE_ROUND_RUNS[name] : ROUND_RUNS;
}

// Every complete per-scenario run count verification and publication accept for `suite`: its own
// round count, and for a suite without an override the legacy five-run generation too.
export function acceptedRunCounts(suite) {
  const own = roundRuns(suite);
  return own === ROUND_RUNS ? [ROUND_RUNS, LEGACY_COMPLETE_RUNS] : [own];
}

// Classifies an archived scenario by its run count alone: `complete` for an accepted count, `short`
// below the smallest accepted count (debt), `surplus` for every other count (it blocks, because a
// four-run archive can never be read as a complete three-run one). Slot contiguity is checked by
// the caller, which owns the run records.
export function archivedRunCountState(suite, count) {
  const accepted = acceptedRunCounts(suite);
  if (accepted.includes(count)) return 'complete';
  if (count < Math.min(...accepted)) return 'short';
  return 'surplus';
}

// Whether a round manifest's declared `requiredRuns` is one this suite may still load and publish:
// its current round count, or a legacy five-slot round prepared before the three-run rule.
export function acceptedManifestRuns(suite, requiredRuns) {
  return acceptedRunCounts(suite).includes(requiredRuns);
}
