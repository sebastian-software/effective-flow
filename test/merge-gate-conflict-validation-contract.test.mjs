import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  EVIDENCE_NOT_YET_REASONS,
  QUICK_MARKER_KEY,
  QUICK_MARKER_VALUE,
  hasQuickMarker,
} from '../src/scripts/conflict-validation-core.mjs';

// Contract tests for proportionate merge-gate conflict validation: the effective mode decides how
// the conflict-merge commit is validated, environment failures stop instead of causing reruns, and
// a `quick`-validated commit merges only on CI evidence. Each test reads the source prose that
// ships to every target and names the invariant it protects.

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const readSource = (...segments) => readFileSync(join(ROOT_DIR, 'src', ...segments), 'utf8');

// Collapses line breaks and indentation, so a pin survives rewrapping but not rewording.
const prose = (text) => text.replace(/\s+/g, ' ');

function slice(text, start, end, context) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `${context}: missing start anchor ${JSON.stringify(start)}`);
  const to = end === null ? text.length : text.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `${context}: missing end anchor ${JSON.stringify(end)}`);
  return text.slice(from, to);
}

const fragment = readSource('shared', 'merge-gate-conflict-resolution.md');
const delegatedRun = readSource('shared', 'merge-gate-delegated-run.md');
const resolver = readSource('agents', 'merge-conflict-resolver.md');
const validator = readSource('agents', 'code-validator.md');
const signatureClasses = prose(readSource('shared', 'environment-signature-classes.md'));

const AD7_RULE =
  'on an environment signature, report the check and its diagnostic; no suite split, no base comparison, no rerun';

const resolverHandoff = prose(
  slice(fragment, 'Hand `{{AGENT:merge-conflict-resolver}}`:', 'Consume from it:', 'fragment'),
);
const validatorHandoff = prose(
  slice(
    fragment,
    '  Hand `{{AGENT:code-validator}}`:',
    "**`{{AGENT:code-validator}}`'s own result",
    'fragment',
  ),
);
const modeSection = prose(slice(fragment, '#### Conflict validation mode', null, 'fragment'));
const resolverValidation = prose(slice(resolver, '## Validation', '\n## Staging', 'resolver'));

// Invariant: a merge-gate conflict round carries the exact forge base from its triggering
// pr-status-read through every conflict-validation operation; the validation operand is not the
// delivery ref and is not normalized, so names such as `origin/topic` remain literal.
test('a conflict round binds its status-read baseRef verbatim to validation', () => {
  const phase2 = prose(
    slice(delegatedRun, '### Phase 2: Check gate', '### Phase 3:', 'delegated run'),
  );
  assert.match(
    phase2,
    /the current round's `pr-status-read` `baseRef`[^.]*`<validationBaseBranch>`[^.]*unchanged/,
  );

  for (const command of [
    /config-resolve\.mjs conflict-validation <<< '\{"cwd":"<checkout>","tool":"merge-gate","baseRef":"<validationBaseBranch>"\}'/,
    /conflict-validation\.mjs ci-detect <<< '\{"cwd":"<checkout>","baseRef":"<validationBaseBranch>","conflict":true\}'/,
    /conflict-validation\.mjs ci-integrity <<< '\{"cwd":"<checkout>","baseRef":"<validationBaseBranch>","commit":"<detection\.baseCommit>","tree":"index","sharded":<sharded>\}'/,
    /conflict-validation\.mjs quick-marker-scan <<< '\{"cwd":"<checkout>","baseRef":"<validationBaseBranch>","headSha":"<merge commit>"\}'/,
  ]) {
    assert.match(modeSection, command);
  }
  assert.doesNotMatch(
    modeSection,
    /(?:config-resolve\.mjs conflict-validation|conflict-validation\.mjs (?:ci-detect|ci-integrity|quick-marker-scan)) <<< '\{[^}]*"baseRef":"<base>"/,
    'conflict validation must not consume the delivery-style placeholder',
  );
  assert.match(
    phase2,
    /Never substitute `delivery\.baseBranch`, strip `origin\/` or normalize the name/,
  );
  assert.match(phase2, /a branch literally named `origin\/topic` stays `origin\/topic`/);
  assert.match(modeSection, /including the repeated integrity check/);
});

test('conflict validation distinguishes missing base, eligibility failures and unevaluated conditions', () => {
  assert.match(
    modeSection,
    /Retain `data\.conflictValidation\.baseComparison` and `data\.conflictValidation\.reason`/,
  );
  assert.match(
    modeSection,
    /record its `data` object verbatim as the detection: `data\.status` is `detected`, `undetected` or `unparsable`, with `data\.reasons`/,
  );
  assert.match(
    modeSection,
    /Record and report each unmet condition from its own evidence: missing base ref, configuration ceiling problems, unsupported provider or CI, incomplete required check evidence, and CI integrity failures stay distinct/,
  );
  assert.match(
    modeSection,
    /Only `ci-detect`'s `base-ref-missing` proves a missing base; a `full` ceiling or `base-blob-missing` alone does not, since the configuration blob can be missing on an existing base/,
  );
  assert.match(
    modeSection,
    /A condition not evaluated is not failed: when an absent base prevents assessing CI or required checks, report those conditions as not evaluated, never as unsupported CI or missing checks/,
  );
  assert.match(modeSection, /Keep the configured ceiling, candidate and effective mode separate/);
});

// Invariant: under effective `quick` the resolver runs targeted checks only, so the combined gate
// runs at most once, in the validator; a high-risk classification returns it to `full`.
test('effective quick limits the resolver to targeted checks and returns high risk to full', () => {
  assert.match(
    resolverHandoff,
    /under `quick`, targeted checks for the conflicted and adjacent paths only, and `full` validation as soon as it classifies a conflicted path high-risk/,
  );
  assert.match(
    resolverValidation,
    /Under the validation mode `quick`, run targeted checks only:\*\* the established checks for the conflicted and adjacent paths, never the combined or top-level gate, which the independent validator runs once\. As soon as you classify a conflicted path high-risk, validate as under `full`\./,
  );
});

// Invariant: under effective `quick` the validator excludes only the detected CI test commands and
// still requires every other established check, with a combined gate split into its remaining
// subcommands or else `full`.
test('effective quick excludes only the detected test commands from the validator scope', () => {
  assert.match(
    modeSection,
    /names every command in `data\.testCommands` as an excluded command: exclude only those, by normalized script identity; require every other established check the repository's instructions or CI define for this change; replace a mandated combined gate that contains an excluded command by its remaining established subcommands\. Where those cannot run separately, the validator runs `full` and says so, and the effective mode is `full`\./,
  );
  const scope = prose(
    slice(validator, 'A **conflict-commit scope**', '**On an environment', 'validator'),
  );
  assert.match(scope, /skip only the named excluded test command, by normalized script identity/);
  assert.match(scope, /run every other established check for the assigned buckets/);
  assert.match(
    scope,
    /replace a mandated combined gate that contains the excluded command by its remaining established subcommands\. Where those cannot run separately, run `full`/,
  );
  // No new result state: the skip uses the owner's `SKIPPED (<reason>)` form.
  assert.match(scope, /as `SKIPPED \(covered by CI\)`/);
  assert.doesNotMatch(validator, /\bDEFERRED\b|\bENVIRONMENT\b/);
});

// Invariant: under effective `full` nothing that a non-opted-in repository relies on changes: the
// resolver keeps the combined-gate rule and the validator gets `full`.
test('effective full keeps the resolver combined gate and the validator full mode', () => {
  assert.match(
    resolverValidation,
    /Where the repository mandates a combined or top-level gate .* honor it in full whatever the roles of the conflicted files are\./,
  );
  assert.match(
    resolverValidation,
    /Under `full`, or with no mode handed, the rules above apply unchanged\./,
  );
  assert.match(
    validatorHandoff,
    /`full`, because this commit has no other pre-commit gate \(see "Git write boundary"\) and `full` is the mode that preserves a repository-mandated combined or top-level gate – or, only where the effective mode of "Conflict validation mode" is `quick`, the \*\*conflict-commit scope\*\*/,
  );
  assert.match(
    prose(validator),
    /`full`: ask the owner to run every applicable established check for the assigned buckets while preserving a repository-mandated combined or top-level gate\./,
  );
});

// Invariant: both handoffs and both receiving roles carry the environment rule verbatim, so no
// role splits a suite, compares against the base or reruns on an environment failure.
test('both handoffs and both roles carry the environment-signature rule', () => {
  for (const [label, text] of [
    ['resolver handoff', resolverHandoff],
    ['validator handoff', validatorHandoff],
    ['resolver', prose(resolver)],
    ['validator', prose(validator)],
  ]) {
    assert.ok(
      text.toLowerCase().includes(AD7_RULE),
      `${label} must carry "${AD7_RULE}" so the classification happens before any rerun`,
    );
  }
});

// Invariant: both handoffs and both receiving roles name the full forbidden-substitute list, so a
// failed preflight never turns into a preflight-bypassing full-suite run, a preflight edit, or a
// changed Git environment; the resolver's adjacent-file latitude excludes the preflight itself.
test('both handoffs and both roles name the forbidden substitutes', () => {
  const unsupported = prose(readSource('shared', 'validation-environment-unsupported.md'));
  const substitutes = [
    /never run the suite, or a suite-equivalent selection, outside the project's test entrypoint, such as a bare `node --test` or one over a suite-covering directory or glob/,
    /never neutralize the preflight by editing the probe or the test script/,
    /never set, unset or alter `GIT_DIR` or `GIT_WORK_TREE`/,
  ];
  for (const [label, text] of [
    ['resolver handoff', resolverHandoff],
    ['validator handoff', validatorHandoff],
    ['resolver', resolverValidation],
  ])
    for (const pattern of substitutes) assert.match(text, pattern, label);
  // The validator role reaches the same list through its lazily loaded environment fragment.
  assert.match(validator, /```lazy-include\nvalidation-environment-unsupported\nwhen: /);
  assert.match(
    unsupported,
    /run the full suite, or a suite-equivalent selection, outside the project's entrypoint, such as a bare `node --test`/,
  );
  assert.match(unsupported, /neutralize the preflight by editing the probe or the test script/);
  assert.match(unsupported, /set, unset or alter `GIT_DIR` or `GIT_WORK_TREE`/);
  assert.match(
    prose(slice(resolver, '## Adjacent files', '## Abort on uncertainty', 'resolver')),
    /the allowance never covers the test preflight, its probe or the test script: a failing preflight is reported, never fixed\./,
  );
});

// Invariant: an environment signature under effective `full` stops the round before the commit and
// the push; only the excluded test command under `quick` is deferred to CI.
test('an environment signature under full stops before the push', () => {
  assert.match(
    modeSection,
    /A check with one counts as not executed, and the round ends as a stop before the commit and the push that reports the signature class and the affected checks\. Under effective `full` that holds with or without CI\./,
  );
  assert.match(
    modeSection,
    /Under effective `quick` only the excluded test command is deferred to CI/,
  );
  // The four classes are defined once, in the fragment both roles include; the gate names it.
  assert.match(
    modeSection,
    /An environment signature is one of the four classes of `environment-signature-classes`\./,
  );
  for (const signature of [
    "the execution environment's own wall-clock limit",
    'no space left on device',
    'version control unavailable for a check that needs it',
    'process termination unconfirmed',
  ]) {
    assert.ok(signatureClasses.includes(signature), `the classes must name: ${signature}`);
  }
  assert.match(
    prose(fragment),
    /A check either role reports with an \*\*environment signature\*\* counts as not executed/,
    'the fail-closed rule must count an environment check as not executed',
  );
});

// Invariant: merge-gate keeps its four signature classes, defined once in the
// `environment-signature-classes` fragment both roles include; a stopped preflight is a signature only
// as `git-checkout` (version control unavailable), and any other failed preflight check is a failing
// check reported FAILED, never skipped, so it cannot leave "every executed check passed" true.
test('a non-Git preflight failure is a failing check, never a skipped one', () => {
  assert.match(
    modeSection,
    /\*\*Preflight mapping:\*\* the one of `environment-signature-classes`, which both handoffs name; a preflight check it reports `FAILED` stops the round as any failing verdict does\./,
  );
  assert.match(
    signatureClasses,
    /a test entrypoint stopped at its own environment preflight carries a signature only where its failed check is `git-checkout`, which is version control unavailable; any other failed preflight check, such as loopback, sandbox or temporary space, is a failing check, reported `FAILED` and never skipped\./,
  );
  assert.match(
    resolverHandoff,
    /with the signature classes and the preflight mapping of `environment-signature-classes`/,
  );
  assert.match(validatorHandoff, /with the same signature classes and preflight mapping/);
  assert.match(
    resolverValidation,
    /The gate's handoff switches this rule on with the signature classes and the preflight mapping below: a stopped preflight is the class it names, else `FAILED`, never skipped\./,
  );
  for (const [label, text] of [
    ['resolver', slice(resolver, '## Validation', '\n## Staging', 'resolver')],
    ['validator', validator],
  ])
    assert.match(
      text,
      /```include\nenvironment-signature-classes\n```/,
      `${label} includes the classes`,
    );
  // The validator reaches the same rule through its environment fragment's precedence.
  assert.match(
    prose(readSource('shared', 'validation-environment-unsupported.md')),
    /any other preflight failure is `FAILED`, never `SKIPPED`/,
  );
});

// Invariant: a host-tool timeout or an unattributable timeout is no environment signature (stated
// for both roles in the classes fragment they include), so
// repositories with long suites keep today's path rather than stopping.
test('a host-tool timeout is not a stop signature', () => {
  assert.match(
    modeSection,
    /A timeout of a role's own host tool, and any timeout it cannot attribute, is no environment signature and keeps today's path\./,
  );
  assert.match(
    signatureClasses,
    /A timeout of your own host tool, or one you cannot attribute, is none of these\./,
    'the classes fragment both roles include',
  );
});

// Invariant: the configured value is a ceiling confirmed by the base; anything unconfirmed is full.
test('the ceiling is quick only when the base confirms the row', () => {
  assert.match(
    modeSection,
    /`node <skill-root>\/scripts\/config-resolve\.mjs conflict-validation <<< '\{"cwd":"<checkout>","tool":"merge-gate","baseRef":"<validationBaseBranch>"\}'`/,
  );
  assert.match(
    modeSection,
    /`data\.conflictValidation\.baseComparison` is `equal` or `hidden-self`; a missing, invalid or base-unconfirmed value and a failed call are `full`\./,
  );
  assert.match(
    modeSection,
    /resolver's record classifies no conflicted path high-risk, and `ci-integrity` holds again on the staged index; otherwise `full`\./,
  );
});

// Invariant: a quick-validated conflict commit merges only on fresh CI evidence for
// VERIFIED_HEAD_SHA; nothing else satisfies the condition and there is no local fallback.
test('Phase 4 requires CI evidence for a quick-validated conflict commit', () => {
  const condition = prose(
    slice(
      delegatedRun,
      '11. where the wisdom file records a quick-validated',
      '```lazy-include\nmerge-gate-set-aside-confirmation',
      'delegated run',
    ),
  );
  assert.match(condition, /Its status read carries `includeCheckIdentity: true`/);
  assert.match(condition, /conflict-validation\.mjs ci-evidence-match <<< /);
  assert.match(condition, /the waiver and the no-CI policy never satisfy this condition/);
  assert.match(
    condition,
    /leaves the pushed commit in place: no force push and no local `full` run/,
  );
  assert.match(condition, /check-wait timeout path is unchanged/);
});

// Invariant: condition 11 binds every marked commit's evidence to the CI definition that commit was
// validated against. Each marked commit, recorded or scanned, is detected against itself rather
// than the current base or a recorded detection, so a later clean base merge that replaces the
// test command while keeping the job name cannot lend the replacement job's success to a suite
// that never ran; integrity compares that commit with the verified head before any evidence counts,
// and an unknown marked set is no evidence.
test('Phase 4 pins detection and integrity to every marked commit', () => {
  const condition = prose(
    slice(
      delegatedRun,
      '11. where the wisdom file records a quick-validated',
      '```lazy-include\nmerge-gate-set-aside-confirmation',
      'delegated run',
    ),
  );
  assert.match(
    condition,
    /CI evidence on this batch for every \*\*marked commit\*\*: the recorded one and each in the scan's `data\.commits`; a failed fetch or scan leaves them unknown, which is no evidence\./,
  );
  assert.match(
    condition,
    /for each marked commit `<commit>`: `node <skill-root>\/scripts\/conflict-validation\.mjs ci-detect <<< '\{"cwd":"<RUNTIME_STATE_ROOT>","baseRef":"<baseRef>","base":"<forge-base-branch>","commit":"<commit>","conflict":true\}'` gives its detection, read from the marked commit, whose tree holds the CI definition its conflict was validated against, never from the current base or a recorded detection\. Use the unmodified forge base branch name for `<forge-base-branch>`;/,
  );
  assert.match(
    condition,
    /`node <skill-root>\/scripts\/conflict-validation\.mjs ci-integrity <<< '\{"cwd":"<RUNTIME_STATE_ROOT>","baseRef":"<baseRef>","commit":"<commit>","tree":"<VERIFIED_HEAD_SHA>","sharded":<sharded>\}'` with `<sharded>` set to the literal boolean `data\.sharded === true` from detection, must hold, `ok: true` with `data\.status` `ok`; only then `node <skill-root>\/scripts\/conflict-validation\.mjs ci-evidence-match <<< '\{"detection":<detection>,"headSha":"<VERIFIED_HEAD_SHA>","checks":<that read's checks>\}'` with that detection's `data` as `<detection>` must match/,
  );
  assert.doesNotMatch(
    condition,
    /ci-detect <<< '\{"cwd":"<RUNTIME_STATE_ROOT>","baseRef":"<baseRef>"\}'/,
    'condition 11 must never detect against the current base',
  );
  assert.match(modeSection, /applies condition 11 to every commit it lists as to a recorded one\./);
  assert.doesNotMatch(modeSection, /fresh `ci-detect` on the base/);
  assert.match(
    modeSection,
    /\*\*quick-validated conflict commit\*\*: its SHA and that detection's `baseCommit`, the base commit whose CI definition the staged merge matched\. Phase 4 condition 11 detects against the quick-validated commit itself, never from this record\./,
  );
});

// Invariant: a quick-validated conflict commit carries its own proof: the trailer the helper scans
// for is written into the commit before the push, and a pre-push scan that does not list the commit
// stops the round without pushing.
test('a quick conflict commit carries the scanned trailer before the push, self-checked pre-push', () => {
  const trailer = `${QUICK_MARKER_KEY}: ${QUICK_MARKER_VALUE}`;
  assert.equal(trailer, 'Effective-Flow-Conflict-Validation: quick');
  assert.ok(
    modeSection.includes(
      `under effective \`quick\` its message is Git's default one followed by one blank line and the trailer line \`${trailer}\` as its last line, written into the commit before the push and never amended in afterwards.`,
    ),
    'the prose must name the exact trailer the helper scans for, written before the push',
  );
  assert.ok(
    hasQuickMarker(`Merge remote-tracking branch 'origin/develop' into feature\n\n${trailer}\n`),
    'the message shape the prose prescribes must be one the helper recognizes',
  );
  assert.match(
    modeSection,
    /Before the push, `node <skill-root>\/scripts\/conflict-validation\.mjs quick-marker-scan <<< '\{"cwd":"<checkout>","baseRef":"<validationBaseBranch>","headSha":"<merge commit>"\}'` must list that commit in `data\.commits`; otherwise stop as on a rejected push, pushing nothing\./,
  );
});

// Invariant: Phase 4 of every gate run scans for quick markers regardless of the ceiling, also one
// that never saw the conflict, so the CI-evidence condition outlives the run that recorded it and
// the setting that allowed it: a head that removes, changes or mismatches the setting, or a failed
// ceiling read, would otherwise let a marked commit merge on ordinary checks. A failed fetch or
// scan counts as found and names its remedy, and Phase 4 makes no ceiling call at all.
test('Phase 4 scans for quick markers regardless of the ceiling, and a failed scan counts as found', () => {
  assert.match(
    modeSection,
    /Phase 4 of every gate run, whatever the ceiling – this one, a later one, or one that never saw the conflict – runs the same scan on `VERIFIED_HEAD_SHA` \(`data\.found`; a failed call, such as `shallow-repository`, counts as found\)/,
  );
  const phase4 = prose(
    slice(
      delegatedRun,
      '### Phase 4: Merge preconditions',
      'Only after that fresh status',
      'delegated run',
    ),
  );
  assert.match(
    phase4,
    /where the wisdom file records a quick-validated conflict commit, that read carries `includeCheckIdentity: true`\./,
  );
  assert.match(
    phase4,
    /Whatever `mergeGate\.conflictValidation` resolves to – `quick`, `full`, absent, base-mismatched or unreadable – run the ancestry check's two fetches \(Phase 2 step 1\) for this pull request and that read's `baseRef` as `<base>`, unless this round already made them for that base \(always fetch and pin a fresh target for condition 13 outside hidden mode\), then, rooted in `RUNTIME_STATE_ROOT`, `node <skill-root>\/scripts\/conflict-validation\.mjs quick-marker-scan <<< '\{"cwd":"<RUNTIME_STATE_ROOT>","baseRef":"<base>","headSha":"<VERIFIED_HEAD_SHA>"\}'`: condition 11 applies where the wisdom file records such a commit or `data\.found` is `true`, and a failed fetch or scan counts as found, its report naming the failure and its remedy, such as `git fetch --unshallow` for `shallow-repository`\./,
  );
  assert.doesNotMatch(
    phase4,
    /config-resolve\.mjs conflict-validation|ceiling/,
    'Phase 4 must not gate the marker scan or condition 11 on the ceiling',
  );
  assert.match(
    phase4,
    /Where it applies and the read carried no `includeCheckIdentity: true`, one new `pr-status-read` that carries it replaces that read in this batch\./,
  );
});

// Invariant: condition 11 can wait only for the helper's not-yet reasons. At most one `missing`
// wait and fresh Phase-4 evaluation belong to the same round. A still-missing result stops naming
// that reason. A reported `pending` result starts a Phase-2 round bounded by the check wait and
// `mergeGate.maxRounds`. Condition 11 never performs a Phase-3 return, so a returning condition
// takes precedence and the round count stays bounded.
test('a missing CI evidence reason waits in the round and a pending one starts a bounded Phase-2 round', () => {
  assert.deepEqual([...EVIDENCE_NOT_YET_REASONS], ['missing', 'pending']);
  const condition = prose(
    slice(
      delegatedRun,
      '11. where the wisdom file records a quick-validated',
      '```lazy-include\nmerge-gate-set-aside-confirmation',
      'delegated run',
    ),
  );
  assert.match(
    condition,
    /Two `ci-evidence-match` `data\.reason` values are not yet satisfied, and are handled only where conditions 7 and 10 are met, per "Round accounting"\./,
  );
  assert.match(
    condition,
    /With any missing instance, spend at most one wait in this round and continue at Phase 4 per "Resume"\. A spent wait with any instance still missing stops with that reason\./,
  );
  assert.match(
    condition,
    /On other hosts, a `missing` result waits inside this round: run Phase 2 step 2's check wait once, then evaluate Phase 4 again on a fresh batch\. Still `missing` then, stop naming that reason\./,
  );
  assert.match(
    condition,
    /when the result is `pending` with no missing instance to handle under the path above, end this evaluation and start a counted Phase 2 round\./,
  );
  const accounting = prose(
    slice(
      delegatedRun,
      '#### Round accounting',
      '### Phase 3: Automatic reviewer round',
      'delegated run',
    ),
  );
  assert.match(
    accounting,
    /\*\*Condition 11 performs no Phase-3 return\.\*\* An unmet returning condition takes precedence over it: the return carries no condition-11 item, and the next Phase-4 evaluation decides condition 11 afresh\./,
  );
  assert.match(
    accounting,
    /Its `missing` wait and the evaluation after it happen once per round and open no round; the `pending` route below starts a counted Phase-2 round\./,
  );
});

// Invariant: the presence marker is released before the wisdom file holding its token is deleted,
// so no completed run leaves a live marker behind; the three keeping returns keep both.
test('Phase 6 releases the presence marker before deleting the wisdom file', () => {
  const presence = prose(
    slice(delegatedRun, '### Run presence', '## `effective-delivery`', 'delegated run'),
  );
  assert.match(
    presence,
    /`release` \(the same input without `head`\) runs in Phase 6 step 1 before the wisdom file is deleted, except on a `BLOCKED-USER`, `SUSPENDED host-pr-watch` or `SUSPENDED deferred-gate` return\./,
  );
  const step1 = prose(
    slice(delegatedRun, '1. Delete the wisdom file', '2. Relay the slots', 'delegated run'),
  );
  assert.match(
    step1,
    /Before deleting wisdom, run `merge-gate run-record delete`.{0,125}and `release` the presence marker with its own token\./,
  );
});

// Invariant: the long-command execution fact ships in no build until the host check confirmed it
// at the depth the roles run at; the delegated resolver runs one level deeper than the depth the
// Claude Code check proved, so neither handoff nor role carries it on any target.
test('the long-command execution fact is carried by no build', () => {
  for (const [label, text] of [
    ['fragment', fragment],
    ['delegated run', delegatedRun],
    ['resolver', resolver],
    ['validator', validator],
  ]) {
    assert.doesNotMatch(
      prose(text),
      /run long commands through the host's background mechanism/,
      `${label} must not carry the unconfirmed execution fact`,
    );
  }
  assert.doesNotMatch(modeSection, /\{\{BUILD_TARGET\}\}/);
  const adr = prose(
    readFileSync(join(ROOT_DIR, 'docs', 'adr', 'merge-gate-conflict-validation.md'), 'utf8'),
  );
  assert.match(adr, /No build carries it yet\./);
  assert.match(adr, /the fact is not carried in any build until then\./);
});

// Invariant: the presence marker is registered only after Entry steps 1 to 3, which write nothing,
// and survives the returns that keep the wisdom file.
test('the presence marker lifecycle follows the wisdom file', () => {
  const presence = prose(
    slice(delegatedRun, '### Run presence', '## `effective-delivery`', 'delegated run'),
  );
  assert.match(presence, /never a message to a session/);
  assert.match(presence, /`register` runs once Entry step 4's read completed/);
  assert.match(
    presence,
    /except on a `BLOCKED-USER`, `SUSPENDED host-pr-watch` or `SUSPENDED deferred-gate` return/,
  );
  assert.match(presence, /pass none of its fields to a command/);
  assert.match(presence, /`git diff --name-only origin\/<base>\.\.\.<head>` for each run/);
  assert.match(presence, /"possibly stale" with its age, never active/);
});

// Invariant: the conflict commit and the review-fix round (issue #673) share ONE CI-backed quick
// scope in the validator, so the two callers cannot drift: the same excluded-command rule, the same
// fallback to `full`, and the same `SKIPPED (covered by CI)` result. The scope names its two callers
// and a targeted scope for item workflows stays a different, narrower scope.
test('the validator keeps one CI-backed quick scope for the conflict commit and the review-fix round', () => {
  const scope = prose(
    slice(validator, 'A **conflict-commit scope**', '**On an environment', 'validator'),
  );
  assert.match(
    scope,
    /A \*\*conflict-commit scope\*\* from the merge gate and a \*\*review-fix scope\*\* from `iterate` Phase 4 are one CI-backed quick scope, which replaces the `quick` mapping/,
  );
  assert.match(scope, /plus the affected tests the caller names/);
  assert.match(
    scope,
    /Where the scope names several excluded test commands, as the caller's detection `data\.testCommands` does, this holds for each\./,
  );
  assert.equal(
    (validator.match(/\*\*(?:conflict-commit|review-fix) scope\*\*/g) ?? []).length,
    2,
    'the two callers are named in one paragraph, not defined twice',
  );
  const targeted = prose(
    slice(validator, 'A **targeted scope**', 'A **conflict-commit scope**', 'validator'),
  );
  assert.match(targeted, /never a whole-suite command or a combined gate that contains one/);
  assert.doesNotMatch(
    targeted,
    /excluded|SKIPPED \(covered by CI\)/,
    'the targeted scope excludes no CI-covered command',
  );
});

// Invariant: condition 11 is one condition for both marked-commit kinds. The recorded conflict
// commit and the recorded review-fix head pass through the same detection-at-the-commit, integrity
// and evidence-match steps, so a review-fix head gets no weaker proof than a conflict commit, and
// neither kind adds a second path to a merge.
test('condition 11 covers a recorded conflict commit and a recorded review-fix head through the same steps', () => {
  const condition = prose(
    slice(
      delegatedRun,
      '11. where the wisdom file records a quick-validated',
      '```lazy-include\nmerge-gate-set-aside-confirmation',
      'delegated run',
    ),
  );
  assert.match(
    condition,
    /records a quick-validated conflict commit or quick-validated review-fix head, or the quick-marker scan found one, CI evidence on this batch for every \*\*marked commit\*\*/,
  );
  assert.match(
    condition,
    /A recorded review-fix head is a recorded marked commit, exactly as a quick-validated conflict commit is/,
  );
  for (const helper of ['ci-detect', 'ci-integrity', 'ci-evidence-match']) {
    assert.equal(
      condition.split(`conflict-validation.mjs ${helper} <<<`).length - 1,
      1,
      `${helper} is spelled once for both kinds`,
    );
  }
});

// Invariant: a controlled conflict stop keeps an Effective Flow-owned worktree inspectable and
// names the cleanup release path only after its lifecycle was transitioned to `aborted`.
test('a controlled conflict stop retains an aborted Effective Flow worktree for cleanup', () => {
  const controlledStop = prose(
    slice(
      delegatedRun,
      '- **A controlled stop on the conflict path**',
      '- **A rejected push**',
      'delegated run',
    ),
  );
  assert.match(
    controlledStop,
    /If an Effective Flow-owned worktree was transitioned to `aborted`[^.]*name the retained worktree[^.]*release it with `effective-flow cleanup`/,
  );
});

// Invariant: a timeout-only conflict result is reconsidered by a fresh merge-gate run, while the
// ordinary classification remains the existing environment-signature/host-tool distinction and
// does not smuggle that fresh-run exception into every reported result.
test('step 4 sends timeout-only conflict results to a fresh merge-gate run', () => {
  const step4 = prose(
    slice(
      fragment,
      '4. **Reconcile, then verify independently**',
      '5. **Review the staged merge, third**',
      'conflict-resolution fragment',
    ),
  );
  assert.match(
    step4,
    /every failing check[^.]*`TIMEOUT`[^.]*decisive diagnostic[^.]*only timeouts the role cannot attribute[^.]*fresh `effective-flow merge-gate <PR>`[^.]*re-validates from scratch and may pass/i,
  );
  assert.doesNotMatch(
    prose(
      slice(fragment, '**Classifying the reported results.**', '**Proposal line.**', 'fragment'),
    ),
    /fresh `effective-flow merge-gate <PR>`|re-validates from scratch|every failing check[^.]*`TIMEOUT`/i,
    'the fresh-run timeout exception belongs to conflict-resolution step 4, not result classification',
  );
});
