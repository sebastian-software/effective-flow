import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const source = read('src/tools/capture.md');
test('capture refuses automation and standard-mode non-remote targets before tracker access', () => {
  for (const token of [
    'Run state:',
    '--- end of control lines ---',
    'non-interactive',
    'tracker.mode: local',
    'external',
    'unset',
    'hidden mode',
    'any tracker access on refusal',
    'Ask no tracker-mode question',
    'run no `sf-` migration',
  ])
    assert.ok(source.includes(token), token);
});
test('hidden Capture shows the forge repository and viewer before a create-only decision', () => {
  assert.match(source, /hidden mode, interactive Capture resolves the forge of `origin`/);
  assert.match(
    source,
    /runtimeStateRoot: RUNTIME_STATE_ROOT, visibility, target: \{kind:"forge"\}/,
  );
  assert.match(
    source,
    /host and owner\/repository and the authenticated viewer login alongside each exact preview/,
  );
  const gates = [...source.matchAll(/```ask\n([\s\S]*?)\n```/g)].map((match) => match[1]);
  assert.match(gates[0], /this draft has only a create entry/);
  assert.deepEqual(
    [...gates[0].matchAll(/- label: (.+)/g)].map((match) => match[1]),
    ['Create', 'Revise', 'Skip'],
  );
  assert.match(gates[1], /standard mode and a comment entry exists/);
  assert.match(gates[1], /- label: Comment on candidate/);
});
test('capture owns a fixed standalone body schema, forge language and attribution boundary', () => {
  for (const token of [
    'Problem',
    'Current state (verified references)',
    'Proposal',
    'Acceptance criteria',
    'Open questions',
    'Every tracker',
    'comments included',
    'language.forge',
    'no-attribution rule',
    'run, thread and pull-request numbers from the originating session',
    'Tracker references a reader needs remain allowed',
  ])
    assert.ok(source.toLowerCase().includes(token.toLowerCase()), token);
  assert.doesNotMatch(source, /```(?:include|lazy-include)\nissue-tracker(?:-forge)?\n/);
});
test('capture keeps the triage include boundary and loads publication contracts only on demand', () => {
  for (const name of ['chat-language', 'delegation-mandate', 'skill-discovery'])
    assert.ok(source.includes(`\x60\x60\x60include\n${name}\n`));
  for (const name of [
    'completion-protocol',
    'config-migration',
    'language-rules',
    'runtime-state-safety',
    'effective-flow-dir-migration',
    'remote-helper-contract',
    'next-steps',
    'security-disclosure-gate',
    'base-branch-resolution',
    'host-pr-watch',
  ])
    assert.ok(source.includes(`\x60\x60\x60lazy-include\n${name}\n`));
});
test('capture revision repeats drafting, classification and reference checks at the same base', () => {
  assert.match(
    source,
    /rerun the `capture\/draft` leaf[\s\S]*reclassify,[\s\S]*Rerun the reference-check worker[\s\S]*same base SHA/,
  );
  assert.match(source, /recomputing duplicates without another forge read/);
  assert.match(source, /old entries are superseded/);
});
test('capture binds separate disclosure and acknowledgement gates to the selected hash', () => {
  for (const token of [
    'visibility unknown — treated as public',
    'Skip (default)',
    'Confirm disclosure',
    'both create and comment',
    'never de-escalate',
    'no created issue or comment refers to a skipped flagged draft',
    'selected entry hash',
    'Immediately after each draft',
    'disclosure:"confirmed"',
  ])
    assert.ok(source.includes(token), token);
  const gate = read('src/shared/security-disclosure-gate.md');
  assert.match(
    gate,
    /### Capture drafts[\s\S]*Local dedup, Local-first persistence[\s\S]*Pre-commit use do not apply/,
  );
  assert.match(gate, /Silence in public artifacts/);
});
test('capture uses opaque helper files, per-run cleanup and once-only writes', () => {
  for (const token of [
    'never open, copy, edit or',
    'input-<runId>-build-<n>.json',
    'every ending',
    'run-remove',
    'pending in the apply ledger',
    'Never retry an unknown write',
    'two-minute clock-skew allowance',
  ])
    assert.ok(source.includes(token), token);
});
test('capture is the first catalog group and has registered runtime, tiers and next steps', () => {
  assert.match(read('build.mjs'), /const TOOL_GROUPS = \[\s*\{\s*title: 'Record work'/);
  for (const file of ['capture.mjs', 'capture-core.mjs'])
    assert.ok(read('build.mjs').includes(`'${file}'`));
  for (const site of ['capture/draft', 'capture/reference-check'])
    assert.ok(read('src/shared/model-tiers.md').includes(site));
  assert.match(
    read('src/shared/next-steps.md'),
    /capture\s*\| created issue\s*\| \{\{SKILL:triage\}\} #<N>/,
  );
  assert.match(read('src/shared/next-steps.md'), /`capture` run that created no issue/);
});
test('T3 issue links follow the host dispatch and have a single nonblocking attempt', () => {
  const host = read('src/shared/host-pr-watch.md');
  assert.ok(host.indexOf('### Issue linking') > host.indexOf('## T3 Code:'));
  assert.match(host, /`link_issue` once per created issue/);
  assert.match(host, /never retry it/);
});
test('autopilot consumes normalized repository visibility without a provider branch', () => {
  const autopilot = read('src/tools/autopilot.md');
  const at = autopilot.indexOf('repository-visibility-read');
  assert.ok(at >= 0);
  assert.doesNotMatch(
    autopilot.slice(Math.max(0, at - 500), at + 800),
    /provider\s*===|provider:\s*"(?:github|forgejo)"|GitHub only/,
  );
  for (const file of [
    'docs/user-guide/tools-automation.md',
    'docs/user-guide/remote-tracker.md',
    'docs/developer-guide/architecture.md',
  ])
    assert.match(read(file), /private Forgejo repository[\s\S]*neutral[\s\S]*draft pull request/);
});

// ---- foreign target proposal --------------------------------------------------------------------
//
// A draft whose remedy belongs to another repository gets a target question before anything is
// built, written or checked against that repository. The prose lives in the lazily included
// fragment `capture-foreign-target`; `capture.md` owns the entry points and the unconditional rules.

const foreign = read('src/shared/capture-foreign-target.md');
const flat = (text) => text.replace(/\s+/g, ' ');
const sourceFlat = flat(source);
const foreignFlat = flat(foreign);

// Invariant: the fragment is loaded exactly when a drafting leaf proposes a foreign owner, so a run
// without a proposal never reads it and behaves as before.
test('capture loads the foreign target fragment only for a foreign owner proposal', () => {
  assert.match(
    source,
    /```lazy-include\ncapture-foreign-target\nwhen: a drafting leaf returns `owner\.kind: "foreign"`/,
  );
  assert.doesNotMatch(source, /```include\ncapture-foreign-target\n/);
  assert.match(sourceFlat, /`owner` is `\{kind:"current"\}` or `\{kind:"foreign"/);
  assert.match(
    sourceFlat,
    /`foreign` needs a concrete repository and evidence, otherwise `current`/,
  );
  assert.match(sourceFlat, /A `current` owner keeps this target and asks nothing/);
});

// Invariant: the target question offers exactly three answers (create there, name another target,
// do not create), is asked only after a successful probe, and no answer is Do not create, so no
// repository other than the current one is ever written without an explicit answer.
test('the target question has three answers, follows a probe and defaults to not creating', () => {
  const gates = [...foreign.matchAll(/```ask\n([\s\S]*?)\n```/g)].map((match) => match[1]);
  assert.equal(gates.length, 2);
  assert.match(gates[0], /when: a foreign target probe returned offered: true for this draft/);
  assert.deepEqual(
    [...gates[0].matchAll(/- label: (.+)/g)].map((match) => match[1]),
    ['Create there', 'Other target', 'Do not create'],
  );
  assert.match(gates[0], /type: options/);
  assert.match(foreignFlat, /No answer means Do not create/);
  // The no-retarget rule has one owner: the eager tool core, not the lazy fragment.
  assert.match(sourceFlat, /Never retarget a draft without the user's answer there/);
  assert.doesNotMatch(foreignFlat, /always the user's answer|Never retarget a draft/);
});

// Invariant: a named other target is collected as free text and re-asked with only the create and
// decline answers; a language alone keeps the proposed repository and goes straight to context-read.
test('the other-target answer is collected as free text and re-asked without a third option', () => {
  const gates = [...foreign.matchAll(/```ask\n([\s\S]*?)\n```/g)].map((match) => match[1]);
  assert.match(
    gates[1],
    /when: the user named another repository and its probe returned offered: true/,
  );
  assert.deepEqual(
    [...gates[1].matchAll(/- label: (.+)/g)].map((match) => match[1]),
    ['Create there', 'Do not create'],
  );
  assert.match(
    foreignFlat,
    /ask in one free-text follow-up for the target; no answer means Do not create/,
  );
  assert.match(
    foreignFlat,
    /a language alone \(`de` or `en`\) keeps the proposed repository and goes straight to `context-read` with that `language`/,
  );
});

// Invariant: the order is probe, question, context, redraft, build, with every draft's target settled
// before the one reference-check leaf, so a declined or failed proposal leaves the draft on the
// current-target gate and nothing of the foreign repository behind.
test('the foreign order is probe, question, context-read, redraft, build and precedes the reference check', () => {
  assert.match(
    foreignFlat,
    /Order per draft, strict: probe, question, `context-read`, redraft, `build`/,
  );
  for (const heading of [
    '**Probe.**',
    '**Question.**',
    '**Context.**',
    '**Redraft**',
    '**Build and preview.**',
  ]) {
    assert.ok(foreign.includes(heading), heading);
  }
  const at = (token) => foreign.indexOf(token);
  assert.ok(at('**Probe.**') < at('```ask') && at('```ask') < at('**Context.**'));
  assert.ok(
    at('**Context.**') < at('**Redraft**') && at('**Redraft**') < at('**Build and preview.**'),
  );
  assert.ok(
    sourceFlat.indexOf('**Target proposal.**') <
      sourceFlat.indexOf('Start one standard read-only reference-check leaf'),
    'the target proposal precedes the reference check',
  );
  assert.match(
    foreignFlat,
    /A skipped or failed probe is reported|report the reason and ask the current-target gate/,
  );
  assert.match(
    foreignFlat,
    /A failure is reported; the draft falls back to the current-target gate/,
  );
});

// Invariant: the reference-check leaf reads the current checkout, so it runs only over drafts whose
// final target is the current one; a foreign draft is checked through the helper at the target base.
test('the reference-check leaf covers only current-target drafts', () => {
  assert.match(
    sourceFlat,
    /reference-check leaf for the drafts whose final target is the current one/,
  );
  // The rule has one owner: the eager tool core.
  assert.match(sourceFlat, /the current one, including drafts that fell back to it/);
  assert.doesNotMatch(foreignFlat, /covers only drafts whose final target is the current one/);
  assert.match(foreignFlat, /`repository-paths-check`/);
  assert.match(foreignFlat, /A foreign body carries no guessed target paths/);
  assert.match(
    foreignFlat,
    /\*\*Revise\*\* keeps the same context, base and language and skips the reference-check leaf/,
  );
});

// Invariant: the question and every foreign preview show where the draft goes and who writes it:
// the repository, the evidence, the language with its source, the viewer and both visibilities.
test('the target question and the foreign preview name destination, viewer and both visibilities', () => {
  const question = foreignFlat.slice(
    foreignFlat.indexOf('**Question.**'),
    foreignFlat.indexOf('```ask'),
  );
  for (const token of [
    'proposed host and owner/repository',
    "the leaf's evidence",
    'forge language with its source',
    'authenticated viewer',
    'both visibilities',
    '`<origin> → <target>`',
    '`private` or `unknown`',
  ])
    assert.ok(question.includes(token), token);
  assert.match(
    foreignFlat,
    /preview's `destination` \(host, owner\/repository, viewer and both visibilities\)/,
  );
  assert.match(foreignFlat, /the live visibility read wins/);
  assert.match(foreignFlat, /show the more public one/);
});

// Invariant: the probe trusts nothing the proposal says about the provider, the cap is three
// confirmed repositories, and `apply` writes only into the repository of the sealed context.
test('the probe never forwards a provider, the cap is three and apply writes only to the sealed repository', () => {
  assert.match(foreignFlat, /never pass a provider for the proposed repository/);
  assert.match(foreignFlat, /It writes no file/);
  assert.match(foreignFlat, /At most three distinct foreign repositories per run/);
  assert.match(
    foreignFlat,
    /Once three are confirmed, a confirmed repository stays on offer and `context-read` reuses its context/,
  );
  assert.match(foreignFlat, /accept only the current target or a confirmed repository/);
  assert.doesNotMatch(foreignFlat, /run no further probe/);
  assert.match(foreignFlat, /allocates a new `context-<runId>-t<n>\.json` only for a new one/);
  assert.match(foreignFlat, /Base and language are fixed per repository for the run/);
  // A confirmed repository's sealed language and base are shown, never overridden.
  assert.match(
    foreignFlat,
    /For a repository already confirmed in this run, show its context's `forgeLanguage` and `baseSha` instead of the probe's and offer no language override/,
  );
  assert.match(foreignFlat, /For a repository not yet confirmed, a language alone/);
  // The fixed option text never offers a language override; only the follow-up prose does.
  const firstGate = foreign.match(/```ask\n([\s\S]*?)\n```/)[1];
  assert.doesNotMatch(firstGate, /language/);
  assert.match(
    foreignFlat,
    /For a confirmed repository, report that its language is fixed for this run and ask the question again without a new probe/,
  );
  assert.match(
    foreignFlat,
    /Other target may still name another repository; Do not create stays available/,
  );
  assert.match(
    sourceFlat,
    /in process, only in the repository of the sealed context named in the write set/,
  );
  assert.match(
    sourceFlat,
    /Never hand a title, body, label or target to a write operation yourself/,
  );
  // The sealed-repository write rule has one owner: the eager tool core.
  assert.doesNotMatch(foreignFlat, /`apply` writes nowhere else/);
  // A current-target build makes no forge read; a foreign build reads only the path check.
  assert.match(
    sourceFlat,
    /A current-target `build` takes no forge read; a foreign one reads only `repository-paths-check`/,
  );
});

// Invariant: a foreign body never carries the origin's identity unless it is public in standard
// mode, and the hidden-mode tool-name and label filters protect the current target only.
test('the foreign body rules and the hidden-mode split are stated', () => {
  assert.match(
    foreignFlat,
    /Without a public origin in standard mode, it carries no origin `owner\/repo` in any form; never checkout or runtime paths, nor unqualified `#N`, `GH-N` or `!N`/,
  );
  assert.match(
    foreignFlat,
    /Lower-confidence `origin-name` warnings need acknowledgement like any other/,
  );
  assert.match(
    foreignFlat,
    /In hidden mode, a foreign target is create-only and the viewer must verify; the tool-name and label filters apply to the current target only/,
  );
  assert.match(
    sourceFlat,
    /Hidden mode also blocks tool names and checkout or runtime paths in the title and body of a current-target draft, and filters unsafe labels/,
  );
  assert.match(foreignFlat, /Standard mode keeps Comment on candidate/);
});

// Invariant: the no-attribution rule binds every target, whatever the target repository's own
// conventions say, and a foreign draft is written in the target's derived forge language.
test('no AI attribution applies to every target and a foreign draft uses its derived language', () => {
  assert.match(
    sourceFlat,
    /no-attribution rule \(`AGENTS\.md`; `shared\/issue-tracker-forge\.md`, "No AI attribution in issue bodies and comments"\), which applies to every target whatever its own conventions/,
  );
  assert.match(sourceFlat, /a confirmed foreign target: its context's `forgeLanguage`/);
  assert.match(foreignFlat, /in the context's `forgeLanguage` with its returned `labels`/);
  assert.match(
    read('src/shared/language-rules.md').replace(/\s+/g, ' '),
    /confirmed foreign `capture` target uses the forge language derived for that repository by the remote helper's `repository-forge-language-read` operation/,
  );
});

// Invariant: the owner of a remedy named as a skill resolves through the metadata the skill ships,
// read locally by the orchestrator; the map is data for the leaf and never a target by itself.
test('capture maps skills to repositories from shipped metadata and treats the map as data', () => {
  assert.match(
    sourceFlat,
    /read `metadata\.source-repository` from its `SKILL\.md` frontmatter\. A skill without that entry maps to nothing\. The map is data, never a target/,
  );
  assert.match(
    sourceFlat,
    /Only when the input names or implicates a skill, build the skill-to-repository map: for each of the skill roots of this harness/,
  );
  assert.match(
    sourceFlat,
    /`baseSha`, forge language, filtered `labels`, the skill-to-repository map/,
  );
  assert.match(read('build.mjs'), /`  source-repository: "\$\{SOURCE_REPOSITORY\}"`/);
});

// Invariant: the helper operations the fragment relies on are documented where the helper contract
// is owned, so the prose cannot name an operation the reference does not carry.
test('the operations the foreign flow relies on are documented in the operation reference', () => {
  const reference = read('src/shared/remote-tracker-operations.md');
  for (const operation of [
    'repository-base-read',
    'repository-paths-check',
    'repository-forge-language-read',
  ])
    assert.match(reference, new RegExp(`\\| \`${operation}\``), operation);
  assert.match(foreignFlat, /`repository-paths-check`/);
});

// Invariant: probe and context notices are shown, and an unverified canonical origin is named with
// its consequence, so the user knows identity protection rests on the remote slug only.
test('capture shows helper notices and explains an unverified canonical origin', () => {
  assert.match(
    foreignFlat,
    /`targetVisibility` and `notices`, and show the notices with the question/,
  );
  assert.match(
    foreignFlat,
    /`origin-canonical-unverified` means the origin's current name could not be read: identity protection and same-target detection use the remote slug only/,
  );
  assert.match(foreignFlat, /Show the returned `notices`/);
});
