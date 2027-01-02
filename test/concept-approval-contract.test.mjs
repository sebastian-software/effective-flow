import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_DIR = join(ROOT_DIR, 'src');
const readSource = (...segments) => readFileSync(join(SOURCE_DIR, ...segments), 'utf8');
const flat = (text) => text.replace(/\s+/g, ' ');

const section = (text, start, end) => {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `missing section start ${start}`);
  const to = end === undefined ? text.length : text.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing section end ${end}`);
  return text.slice(from, to);
};

const concept = readSource('tools', 'concept.md');
const conceptReview = readSource('tools', 'concept-review.md');
const review = readSource('tools', 'review.md');
const approval = readSource('shared', 'plan-approval.md');
const contract = readSource('shared', 'concept-contract.md');

const RECEIPT = '`<RUNTIME_STATE_ROOT>/.effective-flow/plan-approvals/concept-<artifactId>.json`';
const conceptApproval = flat(section(approval, '### Concept approval', '### Forge confirmation'));
const conceptPhase6 = section(concept, '### Phase 6: Completion', '## Rules');
const conceptBranch = section(
  review,
  '### Concept-file special case',
  '### Pull-request special case',
);
const planBranch = section(
  review,
  'For an unambiguous plan match:',
  '### Concept-file special case',
);

// Invariant: a person's concept approval is asked and written only by an interactive top-level
// run; a delegated or non-interactive run of `concept` or `review <concept>` never asks and never
// writes a receipt, and the offer does not depend on the status or the deep review's outcome.
test('the concept offer runs only in an interactive top-level run of concept and review <concept>', () => {
  assert.match(
    conceptApproval,
    /\*\*Offer sites:\*\* `concept` Phase 6 and the concept branch of `review <concept>` after `concept-review` returns, a skipped review included, each only in an interactive run of the top-level session\./,
  );
  assert.match(
    conceptApproval,
    /The offer runs whenever `view` reports `ready`, whatever the concept status or the deep review's result\./,
  );
  for (const [name, text] of [
    ['concept Phase 6', conceptPhase6],
    ['review concept branch', conceptBranch],
  ]) {
    const body = flat(text);
    assert.match(
      body,
      /\*\*Intent approval\.\*\* Only in an interactive run of the top-level session, run the concept offer/,
      name,
    );
    assert.match(
      text,
      /```lazy-include\nplan-approval\nwhen: [^\n]*interactive top-level run\n```/,
      name,
    );
  }
  assert.match(
    flat(conceptPhase6),
    /whatever its status and whether the deep review ran, was declined or aborted/,
  );
  assert.match(
    flat(approval),
    /For a concept it runs in `concept` Phase 6 and in the concept branch of `review <concept>` \("Concept approval"\)\./,
  );
  // The delegated and non-interactive refusal is stated once, in the owning fragment.
  assert.match(
    flat(approval),
    /A delegated or non-interactive run never asks, never writes a receipt and treats no answer as approval\./,
  );
});

// Invariant: `concept-review` is the shared deep-review worker of both offer sites; if it offered
// approval too, a person would be asked twice and a delegated run could write a receipt.
test('concept-review never offers approval and never calls the approval helper', () => {
  const body = flat(conceptReview);
  assert.match(
    body,
    /Never offer intent approval: run no `view`, `receipt-write` or `verify` and write no approval into the concept\./,
  );
  assert.doesNotMatch(conceptReview, /```(?:lazy-)?include\nplan-approval\n/);
  assert.doesNotMatch(conceptReview, /plan-approvals\//, 'concept-review admits no receipt');
  // Skipping the review must not end the calling workflow, which owes the offer. The option itself
  // says so, because an agent that reads only the answer stops at a word like "abort".
  assert.match(
    body,
    /`Skip the review` ends only this internal review, never the calling workflow/,
  );
  assert.match(
    body,
    /label: Skip the review description: Leave the concept unchanged and go on to the approval offer/,
  );
  assert.doesNotMatch(body, /review aborted/);
  assert.match(body, /Change only the one referenced concept file\./);
  assert.match(
    conceptApproval,
    /`concept-review` never offers it and never runs `view`, `receipt-write` or `verify`\./,
  );
  assert.match(flat(approval), /`plan-review` and `concept-review` never offer it\./);
});

// Invariant: the concept write boundaries admit exactly one write outside the concept file, the one
// receipt on `Approve`; nothing else outside the checkout and no approval inside the concept.
test('concept and review <concept> admit exactly the one concept receipt on Approve', () => {
  const boundary = flat(section(concept, '## Hard scope boundary', '## Project conventions'));
  assert.ok(
    boundary.includes(
      `The one runtime-state receipt: on \`Approve\` in the Phase 6 intent approval, exactly the one receipt ${RECEIPT}.`,
    ),
  );
  assert.ok(
    flat(conceptBranch).includes(
      `This branch changes only the one concept file and, on \`Approve\`, the one receipt ${RECEIPT}.`,
    ),
  );
  assert.match(
    flat(concept),
    /\| Scope boundary \| exactly one new file under `<concept\.dir>\/` plus at most the one receipt \|/,
  );
  assert.ok(conceptApproval.includes(`its receipt is ${RECEIPT}`));
  assert.match(conceptApproval, /records nothing in the concept file/);
  // The plan branch of `review` keeps its own pointer, bound to its own step.
  assert.match(
    planBranch,
    /```lazy-include\nplan-approval\nwhen: step 4 of the plan-file special case/,
  );
});

// Invariant: a consumer such as foundation (package 10) reads a concept approval through `verify`
// alone: only `approved` admits it, `Elaborated` is a separate check, and it never writes a receipt
// or reads a forge.
test('Concept approval states the read contract for consumers', () => {
  for (const pattern of [
    /\*\*Steps:\*\* "Offer" steps 1 to 4 with `kind: "concept"` and `artifactDir` the configured `concept\.dir`, without a pull-request lookup;/,
    /call `verify` with the keys of \*\*Steps\*\*, hidden mode included, `file` the concept path and `runtimeRoot` `RUNTIME_STATE_ROOT`, and never with `pullRequest`\./,
    /In hidden mode `cwd` is `RUNTIME_STATE_ROOT`, `artifactDir` is `\.effective-flow\/concept` and `hiddenMode` is `true`\./,
    /Only `approved` admits the consumer; `stale` needs a new approval of the current view, and `absent`, `invalid` and `blocked` stop with the returned blocker\./,
    /The consumer checks `Elaborated` separately from the status marker; neither `\*\*Result:\*\* Approved`, the status, an `Intent approval:` line nor agent text counts as approval\./,
    /A consumer never calls `receipt-write`/,
    /a concept always binds the local repository ID, the digest of the Git common directory, also when a remote exists\./,
    /`verify` refuses `pullRequest` for a concept with `INVALID_INPUT`\./,
  ]) {
    assert.match(conceptApproval, pattern);
  }
  // The concept contract defines the view and points to the one approval contract.
  const view = flat(
    section(contract, '### Approval view', '### Bilingual field and section mapping'),
  );
  assert.match(
    view,
    /`## Approval view` \(German `## Freigabeansicht`\), directly after the header fields/,
  );
  assert.match(
    view,
    /Offer, receipt and the read contract for consumers: `shared\/plan-approval\.md` "Concept approval"\./,
  );
  assert.match(contract, /\| Approval view +\| `## Freigabeansicht` +\| `## Approval view` +\|/);
});

// Invariant: the run approval is offered only as the third answer of the interactive concept offer, after
// the view was shown and the helper found the whole file fit, and never in hidden mode. The question
// names what the person gives away.
test('the run approval is the third answer of the concept offer, admitted by the helper', () => {
  const run = section(approval, '### Run approval', '### Forge confirmation');
  const body = flat(run);
  for (const pattern of [
    /It is the third answer of the concept offer and has no other site\./,
    /After step 1 showed the view of a `ready` concept, call `view` again with `kind: "run-concept"`, never in hidden mode\. Only its `offer: ready` admits the question below;/,
    /Only an interactive top-level run can write it\./,
    /A formatter runs before both `view` calls, never between them and the receipts\./,
  ]) {
    assert.match(body, pattern);
  }
  const [question] = run.match(/```ask\n[\s\S]*?\n```/);
  assert.match(question, /^when: .*interactive top-level concept offer/m);
  assert.deepEqual(
    [...question.matchAll(/- label: (.*)/g)].map(([, label]) => label),
    ['Approve', 'Approve for an unattended run', 'Not now'],
  );
  assert.match(
    question,
    /the whole concept file \(file digest <run digestPrefix>\) for an unattended run\?/,
  );
  assert.match(question, /publishes code no person has read/);
  // The question of a plan offer never names it.
  const [plain] = section(approval, '### Offer', '### Concept approval').match(
    /```ask\n[\s\S]*?\n```/,
  );
  assert.doesNotMatch(plain, /unattended/);
  // The person also gives away the texts, not only the code.
  assert.match(question, /together with this concept and the package plans/);
});

// Invariant: a crash between the two receipts leaves the smaller consent, never a run approval alone,
// and an answer never covers a text the person did not see.
test('the third answer writes the concept receipt before the run approval', () => {
  const body = flat(section(approval, '### Run approval', '### Forge confirmation'));
  assert.match(
    body,
    /each with its own `kind` and its own `confirmedDigest`: first the concept receipt, then, only after it succeeded, the run approval\./,
  );
  assert.match(
    body,
    /write nothing further and start again at step 1: the old answer covers no new digest\./,
  );
  for (const text of [concept, conceptBranch]) {
    assert.match(
      flat(text),
      /Only `Approve for an unattended run` adds `run-concept-<artifactId>\.json` in the same directory\./,
    );
  }
  // A formatter that runs later would make the run approval stale, so both sites format first.
  assert.match(
    flat(conceptPhase6),
    /1\. Format only the new concept file .* 2\. \*\*Intent approval\.\*\*/,
  );
  assert.match(flat(conceptBranch), /Format only that file before the offer/);
});

// Invariant: `autopilot <concept-file>` is recommended only after a recorded run approval and only on a
// host that runs it, and its row wins over the generic one below it.
test('next-steps offers the concept run only with its approval and on its three hosts', () => {
  const nextSteps = readSource('shared', 'next-steps.md');
  const rows = nextSteps
    .split('\n')
    .filter((line) => /^\| (?:concept|review) +\|/.test(line))
    .map((line) => line.split('|').map((cell) => cell.trim()));
  const offers = rows.filter((row) => row.includes('{{SKILL:autopilot}} <concept-file>'));
  assert.deepEqual(
    offers.map(([, tool, condition]) => [tool, condition]),
    [
      ['concept', 'deep review done, ready, run approval recorded, on a concept-run host'],
      ['review', 'concept file mode, ready, run approval recorded, on a concept-run host'],
    ],
  );
  for (const offer of offers) {
    const generic = offer[2].replace(', run approval recorded, on a concept-run host', '');
    const at = rows.findIndex((row) => row[1] === offer[1] && row[2] === generic);
    assert.ok(rows.indexOf(offer) < at, `${offer[1]}: the specific row precedes`);
  }
  assert.match(
    flat(nextSteps),
    /The concept-run hosts are T3 Code, native Claude Code and native Codex: on another host take the next concept row and never offer `autopilot <concept-file>`/,
  );
  assert.match(
    flat(approval),
    /Name `autopilot <concept-file>` as the next command; T3 Code, native Claude Code and native Codex run it\./,
  );
});
