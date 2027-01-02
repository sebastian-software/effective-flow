import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  APPROVAL_KINDS,
  DECISION_SOURCES,
  DECISION_STATES,
  EMPTY_NORMATIVE_PAYLOAD,
  HIDDEN_ACTIVATION_ARTIFACT_ID,
  PRE_OFFER_CHECKS,
  SERIALIZATION_VERSION,
  VIEW_LINE_BUDGET,
  approvalDigest,
  approvalViewFromText,
  canonicalJson,
  canonicalPayload,
  canonicalViewText,
  decideForgeEvidence,
  decideReceipt,
  digestPrefix,
  executeOperation,
  exitCodeFor,
  intentApprovalLine,
  mergeDecisions,
  normativePayloadFromText,
  readPersonReceipt,
  readPlanWithdrawals,
  receiptRevokedBy,
  verifyMergePlanApproval,
  verifySquashPlanReceipt,
} from '../src/scripts/plan-approval-core.mjs';
import {
  canonicalRecord,
  parseSpec,
  requirementHash,
} from '../src/scripts/capability-specs-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { precheckDeltas } from '../src/scripts/requirement-deltas-core.mjs';
import { buildMigrationPrMarkerLine } from '../src/scripts/remote-tracker-core.mjs';
import { buildPlanPrMarkerLine } from '../src/scripts/plan-publication-core.mjs';

// ---------------------------------------------------------------------------------------------
// Fixtures: the approval view, its formatted twin, and plan text around them

const ARTIFACT_ID = '2026-12-08-demo-plan';
const PLAN_DIR = 'docs/plan';
const PLAN_FILE = `${PLAN_DIR}/${ARTIFACT_ID}.md`;
const REPOSITORY = 'github.com/acme/widgets';

const VIEW = [
  '**Intent:** Let a person approve the plan in one short step.',
  '',
  '**Requirements:** R-1, R-2',
  '',
  '**Non-goals:** No agent approval.',
  '',
  '| Decision | Reason |',
  '| --- | --- |',
  '| Digest binds the view | Technical edits stay possible |',
  '',
  '- Risk: a forged comment.',
  '- Risk: a stale receipt.',
].join('\n');

// What a formatter (line wrapping, table alignment, bullet style, CRLF checkouts, stray blanks)
// does to VIEW without changing its meaning. Trailing spaces stand only at a block's end: two inside
// a paragraph are a hard break, which the formatter keeps.
const VIEW_FORMATTED = [
  '**Intent:**   Let a person approve the plan',
  'in one short step.',
  '',
  '',
  '**Requirements:**\tR-1,   R-2   ',
  '',
  '**Non-goals:** No agent approval.',
  '',
  '| Decision              | Reason                        |',
  '| --------------------- | ----------------------------- |',
  '| Digest binds the view | Technical edits stay possible |',
  '',
  '* Risk: a forged comment.',
  '* Risk: a stale receipt.   ',
].join('\r\n');

function planText(view = VIEW, { body = 'Ship it behind `src/shared/demo.md`.', heading } = {}) {
  return [
    '# Demo plan',
    '',
    '**Plan status:** Not implemented',
    '',
    heading ?? '## Approval view',
    '',
    view,
    '',
    '## Requirement',
    '',
    body,
    '',
  ].join('\n');
}

const digestOf = (view = VIEW, kind = 'plan', payload) => approvalDigest({ kind, view, payload });
const DIGEST = digestOf();
const OTHER_DIGEST = digestOf(VIEW.replace('R-2', 'R-3'));

// ---------------------------------------------------------------------------------------------
// Digest: golden vectors, canonical serialization, formatting versus meaning

test('golden vector: the canonical text and digest of the reference view are pinned', () => {
  // A change of either value is a new serialization version, never an edit of v1.
  assert.equal(SERIALIZATION_VERSION, 'plan-approval-view/v1');
  assert.equal(
    canonicalViewText(VIEW),
    [
      '**Intent:** Let a person approve the plan in one short step.',
      '**Requirements:** R-1, R-2',
      '**Non-goals:** No agent approval.',
      '| Decision | Reason |',
      '| --- | --- |',
      '| Digest binds the view | Technical edits stay possible |',
      '- Risk: a forged comment.',
      '- Risk: a stale receipt.',
    ].join('\n'),
  );
  assert.equal(DIGEST, '739571a874ea52687e2f6a06172a4ac676c954f2df33d76ef99a363e6e243ac6');
  assert.equal(
    digestOf(VIEW, 'concept'),
    'ebeba2ec73c0b11a0f343be57f3e9a13425cf2f53ebdac150fc856f9e03e645b',
  );
  assert.match(DIGEST, /^[0-9a-f]{64}$/);
});

test('golden vector: formatter output of an unchanged view keeps its digest', () => {
  assert.notEqual(VIEW_FORMATTED, VIEW);
  assert.equal(digestOf(VIEW_FORMATTED), DIGEST);
  assert.equal(canonicalViewText(VIEW_FORMATTED), canonicalViewText(VIEW));
});

const MIGRATION_RECORD = 'docs/system/migration-v2.md';
const MIGRATION_PAYLOAD = Object.freeze({ version: 2, candidateDigest: 'a'.repeat(64) });
const MIGRATION_DIGEST = digestOf(VIEW, 'migration', MIGRATION_PAYLOAD);

test('migration digest binds the candidate and canonical view under its own kind', () => {
  assert.equal(digestOf(VIEW_FORMATTED, 'migration', MIGRATION_PAYLOAD), MIGRATION_DIGEST);
  assert.notEqual(
    digestOf(VIEW, 'migration', { ...MIGRATION_PAYLOAD, candidateDigest: 'b'.repeat(64) }),
    MIGRATION_DIGEST,
  );
  assert.notEqual(
    digestOf(VIEW.replace('R-2', 'R-3'), 'migration', MIGRATION_PAYLOAD),
    MIGRATION_DIGEST,
  );
  assert.notEqual(DIGEST, MIGRATION_DIGEST);
  for (const payload of [
    undefined,
    EMPTY_NORMATIVE_PAYLOAD,
    { ...MIGRATION_PAYLOAD, version: 1 },
    { ...MIGRATION_PAYLOAD, candidateDigest: 'A'.repeat(64) },
    { ...MIGRATION_PAYLOAD, extra: true },
  ]) {
    assert.throws(() => digestOf(VIEW, 'migration', payload), { code: 'INVALID_INPUT' });
  }
});

// The same view before and after `oxfmt` (the repository formatter, `pnpm format`) ran over a plan
// that carries it: the unformatted text as an author types it, and the formatter's verbatim output.
const OXFMT_BEFORE = [
  '**Intent:**   Let a person approve the plan in one short step,',
  'with no agent involved.',
  '',
  '**Requirements:** R-1,   R-2',
  '',
  '| Decision | Reason |',
  '|---|---|',
  '| Digest binds the view | Technical edits stay possible |',
  '| Receipt is local | Short and verifiable |',
  '',
  '* Risk: a forged comment.',
  '* Risk: a stale receipt.   ',
  '    * Nested risk: a force push.',
  '',
  '1) First step',
  '2) Second step',
].join('\n');
const OXFMT_AFTER = [
  '**Intent:** Let a person approve the plan in one short step,',
  'with no agent involved.',
  '',
  '**Requirements:** R-1, R-2',
  '',
  '| Decision              | Reason                        |',
  '| --------------------- | ----------------------------- |',
  '| Digest binds the view | Technical edits stay possible |',
  '| Receipt is local      | Short and verifiable          |',
  '',
  '- Risk: a forged comment.',
  '- Risk: a stale receipt.',
  '  - Nested risk: a force push.',
  '',
  '1. First step',
  '2. Second step',
].join('\n');

test('golden vector: the output of the repository formatter keeps the digest of an unchanged view', () => {
  assert.notEqual(OXFMT_BEFORE, OXFMT_AFTER);
  assert.equal(digestOf(OXFMT_BEFORE), digestOf(OXFMT_AFTER));
  const before = approvalViewFromText(planText(OXFMT_BEFORE), { kind: 'plan' });
  const after = approvalViewFromText(planText(OXFMT_AFTER), { kind: 'plan' });
  assert.equal(before.digest, after.digest);
  assert.equal(after.offer, 'ready');
  // A meaning change next to the same formatting still changes the digest.
  assert.notEqual(digestOf(OXFMT_AFTER.replace('R-2', 'R-3')), digestOf(OXFMT_BEFORE));
  assert.notEqual(
    digestOf(OXFMT_AFTER.replace('  - Nested risk', '- Nested risk')),
    digestOf(OXFMT_BEFORE),
    'list nesting is meaning',
  );
});

// Markup spellings `oxfmt` rewrites, recorded from a run over a plan carrying MARKUP_BEFORE:
// emphasis (`*x*` to `_x_`, `__x__` to `**x**`, `***x***` to `_**x**_`), bullets (`*`, `+`, and the
// `-`/`*` alternation of adjacent lists), ordered renumbering, task-box case, thematic breaks
// (`***`, `* * *`, `_ _ _`, and one split off a paragraph), link destination padding and `~~~`
// fences. MARKUP_AFTER is the formatter's verbatim output.
const MARKUP_BEFORE = [
  '*Intent:* a __strong__ word, *em*, _em2_, **bold**, ***both*** and ___both2___; snake_case, a_b_c, `_code_`, \\_esc\\_ and a lone _ mark.',
  '',
  '* star one with *em*',
  '* star two',
  '',
  '+ plus one',
  '+ plus two',
  '',
  '1. one',
  '1. two',
  '10. three',
  '',
  '- [X] done',
  '- [ ] todo',
  '',
  'Para under break',
  '***',
  '',
  '* * *',
  '',
  '_ _ _',
  '',
  "See [doc]( docs/x.md ) and [t]( u 'title' ).",
  '',
  '| Decision | Reason |',
  '|:-|-:|',
  '| *Digest* binds | __Edits__ stay |',
  '',
  '~~~js',
  'const a = *b*;',
  '~~~',
  '',
  '> quote *q* and __s__',
].join('\n');
const MARKUP_AFTER = [
  '_Intent:_ a **strong** word, _em_, _em2_, **bold**, _**both**_ and _**both2**_; snake_case, a_b_c, `_code_`, \\_esc\\_ and a lone _ mark.',
  '',
  '- star one with _em_',
  '- star two',
  '',
  '* plus one',
  '* plus two',
  '',
  '1. one',
  '1. two',
  '1. three',
  '',
  '- [x] done',
  '- [ ] todo',
  '',
  'Para under break',
  '',
  '---',
  '',
  '---',
  '',
  '---',
  '',
  "See [doc](docs/x.md) and [t](u 'title').",
  '',
  '| Decision       |         Reason |',
  '| :------------- | -------------: |',
  '| _Digest_ binds | **Edits** stay |',
  '',
  '```js',
  'const a = *b*;',
  '```',
  '',
  '> quote _q_ and **s**',
].join('\n');

test("golden vector: the formatter's emphasis, bullet, break, link and fence rewrites keep the digest", () => {
  assert.notEqual(MARKUP_BEFORE, MARKUP_AFTER);
  assert.equal(canonicalViewText(MARKUP_BEFORE), canonicalViewText(MARKUP_AFTER));
  assert.equal(digestOf(MARKUP_BEFORE), digestOf(MARKUP_AFTER));
  const before = approvalViewFromText(planText(MARKUP_BEFORE), { kind: 'plan' });
  const after = approvalViewFromText(planText(MARKUP_AFTER), { kind: 'plan' });
  assert.equal(before.digest, after.digest);
  assert.equal(after.offer, 'ready');
  // Fenced code stays verbatim: a change inside the fence is meaning.
  assert.notEqual(digestOf(MARKUP_AFTER.replace('*b*', '_b_')), digestOf(MARKUP_BEFORE));
});

test('each normalization rule alone keeps the digest: LF, trailing whitespace, whitespace runs, table padding', () => {
  const variants = {
    'CRLF line endings': VIEW.replace(/\n/g, '\r\n'),
    'lone CR line endings': VIEW.replace(/\n/g, '\r'),
    'a byte order mark': `﻿${VIEW}`,
    'trailing whitespace': VIEW.replace(/\n/g, '  \n'),
    'whitespace runs in a paragraph': VIEW.replace('approve the plan', 'approve   the\tplan'),
    'table padding': VIEW.replace(
      '| Digest binds the view | Technical edits stay possible |',
      '|  Digest binds the view          |     Technical edits stay possible    |',
    ).replace('| --- | --- |', '|-----------|---------|'),
    'extra blank lines between blocks': VIEW.replace(/\n\n/g, '\n\n\n\n'),
  };
  for (const [label, variant] of Object.entries(variants)) {
    assert.notEqual(variant, VIEW, label);
    assert.equal(digestOf(variant), DIGEST, label);
  }
});

test('a change of meaning changes the digest: words, IDs, table cells, list items, emphasis strength', () => {
  const changes = {
    word: VIEW.replace('approve', 'reject'),
    'requirement ID': VIEW.replace('R-2', 'R-3'),
    'table cell': VIEW.replace('stay possible', 'stay impossible'),
    'added list item': `${VIEW}\n- Risk: a new one.`,
    'removed list item': VIEW.replace('\n- Risk: a stale receipt.', ''),
    'list order': VIEW.replace(
      '- Risk: a forged comment.\n- Risk: a stale receipt.',
      '- Risk: a stale receipt.\n- Risk: a forged comment.',
    ),
    'emphasis strength': VIEW.replace('**Non-goals:**', '*Non-goals:*'),
    'emphasis removed': VIEW.replace('**Non-goals:**', 'Non-goals:'),
    'heading level': `${VIEW}\n\n## Extra\n`,
  };
  for (const [label, changed] of Object.entries(changes)) {
    assert.notEqual(digestOf(changed), DIGEST, label);
  }
  // The formatter's own emphasis spellings are no change of meaning (see the markup golden vector).
  assert.equal(digestOf(VIEW.replace('**Non-goals:**', '__Non-goals:__')), DIGEST);
  const emphasised = VIEW.replace('**Non-goals:**', '*Non-goals:*');
  assert.equal(digestOf(emphasised.replace('*Non-goals:*', '_Non-goals:_')), digestOf(emphasised));
  // An intraword underscore is literal text, not emphasis.
  assert.notEqual(digestOf('snake_case_name'), digestOf('snake*case*name'));
});

test('the digest covers the serialization version, the kind and for a plan the payload', () => {
  assert.notEqual(digestOf(VIEW, 'concept'), DIGEST);
  assert.deepEqual([...APPROVAL_KINDS], ['plan', 'concept', 'migration', 'run-concept']);
  // A concept covers only its view: any payload is ignored.
  const members = { scenarios: ['s1'] };
  assert.equal(
    digestOf(VIEW, 'concept', { version: 'normative-payload/v1', members }),
    digestOf(VIEW, 'concept'),
  );
  assert.throws(() => approvalDigest({ kind: 'epic', view: VIEW }), { code: 'INVALID_INPUT' });
  assert.throws(() => approvalDigest({ kind: 'plan', view: 7 }), { code: 'INVALID_INPUT' });
});

test('the explicit empty payload is the default of a plan digest', () => {
  assert.equal(digestOf(VIEW, 'plan', EMPTY_NORMATIVE_PAYLOAD), DIGEST);
  assert.deepEqual(EMPTY_NORMATIVE_PAYLOAD, { version: 'normative-payload/v0', members: {} });
});

test('synthetic payload: changing scenarios or preconditions changes the digest, an implementation note or test technique does not', () => {
  const payload = (members) => ({ version: 'normative-payload/v1', members });
  const base = {
    scenarios: [{ id: 'S1', then: 'the plan is approved' }],
    preconditions: [{ id: 'P1', text: 'the view is within budget' }],
  };
  const baseDigest = digestOf(VIEW, 'plan', payload(base));
  assert.notEqual(baseDigest, DIGEST, 'a non-empty payload is part of the digest');

  const changedScenario = payload({
    ...base,
    scenarios: [{ id: 'S1', then: 'the plan is rejected' }],
  });
  assert.notEqual(digestOf(VIEW, 'plan', changedScenario), baseDigest);
  const changedPrecondition = payload({
    ...base,
    preconditions: [{ id: 'P1', text: 'the view is over budget' }],
  });
  assert.notEqual(digestOf(VIEW, 'plan', changedPrecondition), baseDigest);
  assert.notEqual(
    digestOf(VIEW, 'plan', payload({ ...base, scenarios: [] })),
    baseDigest,
    'dropping a member changes the digest',
  );
  assert.notEqual(
    digestOf(VIEW, 'plan', { version: 'normative-payload/v2', members: base }),
    baseDigest,
    'the payload version is covered',
  );

  // Key order inside the payload is no meaning.
  const reordered = payload({ preconditions: base.preconditions, scenarios: base.scenarios });
  assert.equal(digestOf(VIEW, 'plan', reordered), baseDigest);

  // Implementation notes and test techniques live in the plan body, outside view and payload.
  const first = approvalViewFromText(planText(VIEW, { body: 'Implementation note: use a map.' }), {
    kind: 'plan',
    payload: payload(base),
  });
  const second = approvalViewFromText(
    planText(VIEW, { body: 'Implementation note: use a set.\n\nTest technique: golden vectors.' }),
    { kind: 'plan', payload: payload(base) },
  );
  assert.equal(first.digest, baseDigest);
  assert.equal(second.digest, first.digest);
});

test('the payload is opaque but must be { version, members }; canonical JSON refuses what JSON cannot state', () => {
  for (const bad of [
    null,
    [],
    {},
    { version: '', members: {} },
    { version: 'v', members: [] },
    { version: 'v', members: {}, extra: 1 },
    { version: 'v', members: null },
  ]) {
    assert.throws(() => canonicalPayload(bad), { code: 'INVALID_INPUT' }, JSON.stringify(bad));
  }
  assert.throws(() => canonicalJson({ a: undefined }), { code: 'INVALID_INPUT' });
  assert.throws(() => canonicalJson({ a: Number.NaN }), { code: 'INVALID_INPUT' });
  assert.throws(() => canonicalJson({ a: () => 1 }), { code: 'INVALID_INPUT' });
  assert.equal(
    canonicalJson({ b: 1, a: { d: [2, 1], c: null } }),
    '{"a":{"c":null,"d":[2,1]},"b":1}',
  );
});

test('fenced code in a view keeps its lines verbatim apart from trailing whitespace', () => {
  const fenced = ['Text', '', '```', 'a   b', '```'].join('\n');
  const collapsed = ['Text', '', '```', 'a b', '```'].join('\n');
  assert.notEqual(digestOf(fenced), digestOf(collapsed));
  assert.equal(digestOf(fenced), digestOf(fenced.replace('a   b', 'a   b   ')));
});

// ---------------------------------------------------------------------------------------------
// View extraction and budget

test('the view is the body of the single Approval view section, in both languages', () => {
  const english = approvalViewFromText(planText(), { kind: 'plan' });
  assert.equal(english.offer, 'ready');
  assert.equal(english.blocker, null);
  assert.equal(english.digest, DIGEST);
  assert.equal(english.viewText, VIEW);
  assert.equal(english.viewLines, VIEW.split('\n').length);
  assert.equal(english.viewBudget, VIEW_LINE_BUDGET);
  assert.deepEqual(english.preOffer, []);
  // The synchronous view runs no pre-offer check; the requirement-delta precheck is the one
  // asynchronous check, run only on the offer path of `view`.
  assert.deepEqual(
    PRE_OFFER_CHECKS.map((check) => check.name),
    ['requirementDeltaCheck'],
  );
  assert.ok(Object.isFrozen(PRE_OFFER_CHECKS));

  const german = approvalViewFromText(planText(VIEW, { heading: '## Freigabeansicht' }), {
    kind: 'plan',
  });
  assert.equal(german.digest, DIGEST);
});

test('a technical edit outside the view keeps the digest, a view edit changes it', () => {
  const base = approvalViewFromText(planText(), { kind: 'plan' }).digest;
  const technical = planText(VIEW, { body: 'Completely different implementation details.' });
  assert.equal(approvalViewFromText(technical, { kind: 'plan' }).digest, base);
  assert.equal(
    approvalViewFromText(technical.replace('Not implemented', 'Implemented'), { kind: 'plan' })
      .digest,
    base,
  );
  assert.notEqual(
    approvalViewFromText(planText(VIEW.replace('R-2', 'R-9')), { kind: 'plan' }).digest,
    base,
  );
});

test('a 40-line view is offered; a 41-line view is blocked with approval-view-over-budget', () => {
  const lines = (count) => Array.from({ length: count }, (_, index) => `- Point ${index + 1}`);
  const fits = approvalViewFromText(planText(lines(40).join('\n')), { kind: 'plan' });
  assert.equal(fits.viewLines, 40);
  assert.equal(fits.offer, 'ready');
  assert.equal(fits.blocker, null);

  const over = approvalViewFromText(planText(lines(41).join('\n')), { kind: 'plan' });
  assert.equal(over.viewLines, 41);
  assert.equal(over.offer, 'blocked');
  assert.equal(over.blocker, 'approval-view-over-budget');
  assert.match(over.digest, /^[0-9a-f]{64}$/, 'the full delta stays inspectable');
});

test('blank lines inside the view and table or delta summary lines count against the budget', () => {
  const paragraphs = Array.from({ length: 21 }, (_, index) => `Paragraph ${index + 1}`).join(
    '\n\n',
  );
  // 21 paragraphs plus 20 separators is 41 lines as written.
  const over = approvalViewFromText(planText(paragraphs), { kind: 'plan' });
  assert.equal(over.viewLines, 41);
  assert.equal(over.blocker, 'approval-view-over-budget');
  // Leading and trailing blank lines around the body are not part of the view.
  const padded = approvalViewFromText(planText(`\n\n${VIEW}\n\n\n`), { kind: 'plan' });
  assert.equal(padded.viewLines, VIEW.split('\n').length);
});

test('a missing, empty, duplicated or fenced Approval view blocks the offer', () => {
  const blocked = (text) => approvalViewFromText(text, { kind: 'plan' });
  const missing = blocked('# T\n\n## Requirement\n\nBody.\n');
  assert.equal(missing.offer, 'blocked');
  assert.equal(missing.blocker, 'approval-view-missing');
  assert.equal(missing.digest, null);
  assert.equal(
    blocked('# T\n\n## Approval view\n\n\n## Requirement\n\nBody.\n').blocker,
    'approval-view-missing',
  );
  assert.equal(
    blocked(`${planText()}\n## Approval view\n\nSecond.\n`).blocker,
    'approval-view-ambiguous',
  );
  assert.equal(
    blocked('# T\n\n```\n## Approval view\n\nHidden.\n```\n').blocker,
    'approval-view-missing',
  );
});

test('the informational line prints state, source and the digest prefix and is never evidence', () => {
  assert.equal(digestPrefix(DIGEST), DIGEST.slice(0, 12));
  assert.equal(digestPrefix(null), '-');
  assert.equal(
    intentApprovalLine({ state: 'approved', source: 'receipt', digest: DIGEST }),
    `Intent approval: approved (receipt, ${DIGEST.slice(0, 12)})`,
  );
  assert.equal(
    intentApprovalLine({ state: 'absent', source: null, digest: null }),
    'Intent approval: absent (none, -)',
  );
});

// ---------------------------------------------------------------------------------------------
// Receipt decision

const IDENTITY = { kind: 'plan', repository: REPOSITORY, artifactId: ARTIFACT_ID, digest: DIGEST };
const receiptOf = (overrides = {}) => ({
  kind: 'plan',
  repository: REPOSITORY,
  artifactId: ARTIFACT_ID,
  digest: DIGEST,
  serializationVersion: SERIALIZATION_VERSION,
  time: '2026-12-10T10:00:00.000Z',
  source: 'interactive',
  ...overrides,
});

test('decideReceipt: absent, approved, stale, and identity-bound', () => {
  assert.deepEqual(decideReceipt(null, IDENTITY), { ...IDENTITY, state: 'absent', source: null });
  assert.deepEqual(decideReceipt(receiptOf(), IDENTITY), {
    ...IDENTITY,
    state: 'approved',
    source: 'receipt',
  });
  assert.equal(decideReceipt(receiptOf({ digest: OTHER_DIGEST }), IDENTITY).state, 'stale');
  for (const [field, value] of [
    ['repository', 'github.com/acme/other'],
    ['artifactId', '2026-12-08-other-plan'],
    ['kind', 'concept'],
  ]) {
    const decision = decideReceipt(receiptOf({ [field]: value }), IDENTITY);
    assert.equal(decision.state, 'invalid', field);
    assert.equal(decision.blocker, 'receipt-identity-mismatch', field);
  }
  const old = decideReceipt(receiptOf({ serializationVersion: 'plan-approval-view/v0' }), IDENTITY);
  assert.equal(old.state, 'invalid');
  assert.equal(old.blocker, 'receipt-serialization-unsupported');
});

test('decideReceipt: a malformed receipt is invalid, never approved', () => {
  for (const bad of [
    'text',
    [],
    receiptOf({ digest: 'ABC' }),
    receiptOf({ source: 'forge' }),
    receiptOf({ extra: 'x' }),
    { ...receiptOf(), token: 'ghp_x' },
    Object.fromEntries(Object.entries(receiptOf()).filter(([key]) => key !== 'time')),
    receiptOf({ time: 5 }),
  ]) {
    const decision = decideReceipt(bad, IDENTITY);
    assert.equal(decision.state, 'invalid', JSON.stringify(bad));
    assert.equal(decision.blocker, 'receipt-malformed', JSON.stringify(bad));
  }
  assert.equal(decideReceipt(receiptOf(), { ...IDENTITY, digest: null }).state, 'blocked');
});

// ---------------------------------------------------------------------------------------------
// Forge evidence decision (provider-neutral evidence, no process)

const COMMIT_1 = '1'.repeat(40);
const COMMIT_2 = '2'.repeat(40);
const T0 = '2026-12-10T09:00:00Z';
const T1 = '2026-12-10T10:00:00Z';
const T2 = '2026-12-10T11:00:00Z';

function human(login) {
  return { login, isBot: false, authorType: 'human' };
}

function approvalComment(overrides = {}) {
  return {
    id: 1,
    author: human('alice'),
    command: { action: 'approve', digest: DIGEST, commit: COMMIT_1 },
    createdAt: T1,
    updatedAt: T1,
    edited: false,
    authorWriteAccess: true,
    ...overrides,
  };
}

function withdrawComment(overrides = {}) {
  return approvalComment({
    id: 2,
    command: { action: 'withdraw', digest: DIGEST },
    createdAt: T2,
    updatedAt: T2,
    ...overrides,
  });
}

function review(overrides = {}) {
  return {
    id: 10,
    author: human('alice'),
    state: 'APPROVED',
    commitSha: COMMIT_1,
    submittedAt: T1,
    edited: false,
    authorWriteAccess: true,
    ...overrides,
  };
}

function evidenceOf(overrides = {}) {
  return {
    provider: 'github',
    evidenceModel: 'provider-edit-history',
    repository: { host: 'github.com', owner: 'acme', repository: 'widgets' },
    pullRequest: { number: 9, planPrMarker: PLAN_FILE },
    trusted: true,
    viewer: { login: 'alice' },
    commits: [COMMIT_1],
    commitsComplete: true,
    reviews: [],
    comments: [],
    ...overrides,
  };
}

function contextOf(digestAt = { [COMMIT_1]: DIGEST }, overrides = {}) {
  return {
    kind: 'plan',
    repository: REPOSITORY,
    artifactId: ARTIFACT_ID,
    artifactDir: PLAN_DIR,
    digest: DIGEST,
    planDigestAt: async (commit) => digestAt[commit] ?? null,
    ...overrides,
  };
}

async function decide(evidence, digestAt, context = {}) {
  return (await decideForgeEvidence(evidence, contextOf(digestAt, context))).decision;
}

test('forge: a human, write-permitted, unedited approval comment of a pull request commit approves', async () => {
  const decision = await decide(evidenceOf({ comments: [approvalComment()] }));
  assert.deepEqual(decision, {
    kind: 'plan',
    repository: REPOSITORY,
    artifactId: ARTIFACT_ID,
    digest: DIGEST,
    state: 'approved',
    source: 'approval-comment',
  });
  assert.ok(DECISION_STATES.includes(decision.state));
  assert.ok(DECISION_SOURCES.includes(decision.source));
});

test('forge: the solo pull request author can confirm, and a separate runner verifies it without a receipt', async () => {
  // The viewer is another login than the approver: GitHub admits any human with write permission.
  const decision = await decide(
    evidenceOf({
      pullRequest: { number: 9, planPrMarker: PLAN_FILE, author: 'alice' },
      viewer: { login: 'runner-bot-owner' },
      comments: [approvalComment({ author: human('alice') })],
    }),
  );
  assert.equal(decision.state, 'approved');
  assert.equal(decision.source, 'approval-comment');
});

test('forge: an approving native review of a pull request commit approves', async () => {
  const decision = await decide(evidenceOf({ reviews: [review()] }));
  assert.equal(decision.state, 'approved');
  assert.equal(decision.source, 'native-review');
});

test('migration forge approval binds a dedicated marker, attributable evidence and commit content', async () => {
  const marker = {
    recordPath: MIGRATION_RECORD,
    candidateDigest: MIGRATION_PAYLOAD.candidateDigest,
  };
  const pullRequest = { number: 9, sameRepository: true, migrationPrMarker: marker };
  const evidence = evidenceOf({
    pullRequest,
    comments: [
      approvalComment({
        command: { action: 'approve', digest: MIGRATION_DIGEST, commit: COMMIT_1 },
      }),
    ],
  });
  const context = {
    kind: 'migration',
    repository: REPOSITORY,
    artifactId: MIGRATION_RECORD,
    digest: MIGRATION_DIGEST,
    candidateDigest: marker.candidateDigest,
    migrationDigestAt: async (commit) => {
      assert.equal(commit, COMMIT_1);
      return MIGRATION_DIGEST;
    },
  };
  assert.equal((await decideForgeEvidence(evidence, context)).decision.state, 'approved');
  const native = await decideForgeEvidence(
    { ...evidence, comments: [], reviews: [review()] },
    context,
  );
  assert.equal(native.decision.source, 'native-review');
  const noCommitEvidence = await decideForgeEvidence(evidence, {
    ...context,
    migrationDigestAt: async () => null,
  });
  assert.equal(noCommitEvidence.decision.blocker, 'digest-commit-mismatch');
  const bot = await decideForgeEvidence(
    {
      ...evidence,
      comments: [{ ...evidence.comments[0], author: { login: 'bot', authorType: 'not-human' } }],
    },
    context,
  );
  assert.equal(bot.decision.blocker, 'approver-not-human');
  for (const foreign of [
    { number: 9, sameRepository: true, planPrMarker: PLAN_FILE },
    { ...pullRequest, planPrMarker: PLAN_FILE },
    { ...pullRequest, sameRepository: false },
    { ...pullRequest, migrationPrMarkerError: 'duplicate' },
    {
      ...pullRequest,
      migrationPrMarker: { ...marker, recordPath: 'docs/elsewhere/migration-v2.md' },
    },
    { ...pullRequest, migrationPrMarker: { ...marker, candidateDigest: 'b'.repeat(64) } },
  ]) {
    const outcome = await decideForgeEvidence(
      { ...evidence, pullRequest: foreign },
      {
        ...context,
        migrationDigestAt: () => assert.fail('foreign evidence reached the commit reader'),
      },
    );
    assert.equal(outcome.decision.blocker, 'pull-request-not-migration');
  }
});

test('forge: a review that is not an approval, and an ordinary comment, never approve', async () => {
  for (const state of ['COMMENTED', 'CHANGES_REQUESTED', 'DISMISSED', 'PENDING']) {
    const decision = await decide(evidenceOf({ reviews: [review({ state })] }));
    assert.equal(decision.state, 'absent', state);
  }
  // Ordinary comments are filtered by the read; one that reaches the decision without a command is
  // not a candidate either.
  const decision = await decide(
    evidenceOf({ comments: [approvalComment({ command: { action: 'other' } })] }),
  );
  assert.equal(decision.state, 'absent');
  assert.equal((await decide(evidenceOf())).state, 'absent');
});

test('forge: a comment the provider states as edited is invalid', async () => {
  const decision = await decide(
    evidenceOf({ comments: [approvalComment({ edited: true, updatedAt: T2 })] }),
  );
  assert.equal(decision.state, 'invalid');
  assert.equal(decision.blocker, 'approval-edited');
});

test('forge: missing edit evidence or missing timestamps are a named blocker, never approval', async () => {
  for (const overrides of [{ edited: null }, { createdAt: null }]) {
    const decision = await decide(evidenceOf({ comments: [approvalComment(overrides)] }));
    assert.equal(decision.state, 'blocked', JSON.stringify(overrides));
    assert.equal(decision.blocker, 'forge-evidence-missing', JSON.stringify(overrides));
  }
});

test('forge: author evidence is required and an agent or bot account is refused', async () => {
  const bot = await decide(
    evidenceOf({
      comments: [approvalComment({ author: { login: 'ci[bot]', isBot: true, authorType: 'bot' } })],
    }),
  );
  assert.equal(bot.state, 'invalid');
  assert.equal(bot.blocker, 'approver-not-human');
  const unknown = await decide(
    evidenceOf({
      comments: [
        approvalComment({ author: { login: 'alice', isBot: null, authorType: 'unknown' } }),
      ],
    }),
  );
  assert.equal(unknown.state, 'blocked');
  assert.equal(unknown.blocker, 'forge-evidence-missing');
  const anonymous = await decide(
    evidenceOf({ comments: [approvalComment({ author: { isBot: false, authorType: 'human' } })] }),
  );
  assert.equal(anonymous.state, 'blocked');
});

test('forge: an unauthorized approver fails, an unreadable permission is a named blocker', async () => {
  const without = await decide(
    evidenceOf({ comments: [approvalComment({ authorWriteAccess: false })] }),
  );
  assert.equal(without.state, 'invalid');
  assert.equal(without.blocker, 'approver-without-write-permission');
  const unknown = await decide(
    evidenceOf({ comments: [approvalComment({ authorWriteAccess: null })] }),
  );
  assert.equal(unknown.state, 'blocked');
  assert.equal(unknown.blocker, 'approver-permission-unavailable');
});

test('forge: a commit outside the pull request, for example after a force push, is invalid', async () => {
  const forced = await decide(
    evidenceOf({
      commits: [COMMIT_2],
      comments: [
        approvalComment({ command: { action: 'approve', digest: DIGEST, commit: COMMIT_1 } }),
      ],
    }),
    { [COMMIT_1]: DIGEST, [COMMIT_2]: DIGEST },
  );
  assert.equal(forced.state, 'invalid');
  assert.equal(forced.blocker, 'commit-not-in-pull-request');
  const staleReview = await decide(
    evidenceOf({ commits: [COMMIT_2], reviews: [review({ commitSha: COMMIT_1 })] }),
    { [COMMIT_1]: DIGEST },
  );
  assert.equal(staleReview.state, 'invalid');
  assert.equal(staleReview.blocker, 'commit-not-in-pull-request');
  const reviewWithoutCommit = await decide(evidenceOf({ reviews: [review({ commitSha: null })] }));
  assert.equal(reviewWithoutCommit.state, 'invalid');
});

test('forge: the digest must be the plan view at the named commit', async () => {
  // The comment names a digest that the plan at that commit does not carry.
  const wrongDigest = await decide(
    evidenceOf({
      comments: [
        approvalComment({ command: { action: 'approve', digest: OTHER_DIGEST, commit: COMMIT_1 } }),
      ],
    }),
  );
  assert.equal(wrongDigest.state, 'invalid');
  assert.equal(wrongDigest.blocker, 'digest-commit-mismatch');
  // No plan or no view at that commit.
  const none = await decide(evidenceOf({ comments: [approvalComment()] }), {});
  assert.equal(none.state, 'invalid');
  assert.equal(none.blocker, 'digest-commit-mismatch');
});

test('forge: valid evidence for an earlier digest is stale, not approved', async () => {
  const decision = await decide(
    evidenceOf({
      commits: [COMMIT_1, COMMIT_2],
      comments: [
        approvalComment({
          command: { action: 'approve', digest: OTHER_DIGEST, commit: COMMIT_1 },
        }),
      ],
    }),
    { [COMMIT_1]: OTHER_DIGEST, [COMMIT_2]: DIGEST },
  );
  assert.equal(decision.state, 'stale');
  assert.equal(decision.source, 'approval-comment');
  assert.equal(decision.digest, DIGEST, 'the decision carries the current digest');
});

test('forge: a current approval wins over a stale or invalid one in the same evidence', async () => {
  const decision = await decide(
    evidenceOf({
      commits: [COMMIT_1, COMMIT_2],
      comments: [
        approvalComment({ id: 1, authorWriteAccess: false }),
        approvalComment({
          id: 2,
          command: { action: 'approve', digest: OTHER_DIGEST, commit: COMMIT_2 },
        }),
        approvalComment({ id: 3 }),
      ],
    }),
    { [COMMIT_1]: DIGEST, [COMMIT_2]: OTHER_DIGEST },
  );
  assert.equal(decision.state, 'approved');
});

test('forge: a later withdrawal by the approval author revokes it; others and earlier ones do not', async () => {
  const revoked = await decideForgeEvidence(
    evidenceOf({ comments: [approvalComment(), withdrawComment()] }),
    contextOf(),
  );
  assert.equal(revoked.decision.state, 'absent');
  assert.equal(revoked.decision.blocker, 'approval-withdrawn');
  assert.equal(revoked.decision.source, null);

  const cases = {
    'another author': withdrawComment({ author: human('mallory') }),
    'another digest': withdrawComment({ command: { action: 'withdraw', digest: OTHER_DIGEST } }),
    'before the approval': withdrawComment({ createdAt: T0 }),
  };
  for (const [label, withdrawal] of Object.entries(cases)) {
    const decision = await decide(evidenceOf({ comments: [approvalComment(), withdrawal] }));
    assert.equal(decision.state, 'approved', label);
  }
  // Author logins compare case-insensitively.
  const mixedCase = await decide(
    evidenceOf({ comments: [approvalComment(), withdrawComment({ author: human('ALICE') })] }),
  );
  assert.equal(mixedCase.state, 'absent');
  // An unusable timestamp fails safe toward revocation.
  const unusable = await decide(
    evidenceOf({ comments: [approvalComment(), withdrawComment({ createdAt: null })] }),
  );
  assert.equal(unusable.state, 'absent');
});

test('forge: a withdrawal also revokes an approving review by the same author', async () => {
  const decision = await decide(evidenceOf({ reviews: [review()], comments: [withdrawComment()] }));
  assert.equal(decision.state, 'absent');
  assert.equal(decision.blocker, 'approval-withdrawn');
});

test('forge: untrusted, foreign-repository, non-plan and incomplete pull requests are refused', async () => {
  const comments = [approvalComment()];
  assert.equal(
    (await decide(evidenceOf({ comments, trusted: false }))).blocker,
    'pull-request-untrusted',
  );
  const foreign = await decide(
    evidenceOf({
      comments,
      repository: { host: 'github.com', owner: 'evil', repository: 'widgets' },
    }),
  );
  assert.equal(foreign.state, 'invalid');
  assert.equal(foreign.blocker, 'repository-mismatch');
  for (const marker of [null, 'docs/plan/2026-12-08-other-plan.md', `other/${ARTIFACT_ID}.md`]) {
    const decision = await decide(
      evidenceOf({ comments, pullRequest: { number: 9, planPrMarker: marker } }),
    );
    assert.equal(decision.state, 'invalid', String(marker));
    assert.equal(decision.blocker, 'pull-request-not-plan', String(marker));
  }
  const incomplete = await decide(evidenceOf({ comments, commitsComplete: false }));
  assert.equal(incomplete.state, 'blocked');
  assert.equal(incomplete.blocker, 'forge-evidence-incomplete');
  const noView = await decide(evidenceOf({ comments }), undefined, { digest: null });
  assert.equal(noView.state, 'blocked');
  assert.equal(noView.blocker, 'approval-view-missing');
});

test('forge: a failing git read of the plan at a commit is blocked, not invalid', async () => {
  const { PlanApprovalError } = await import('../src/scripts/plan-approval-core.mjs');
  const decision = await decide(evidenceOf({ comments: [approvalComment()] }), undefined, {
    planDigestAt: async () => {
      throw new PlanApprovalError('FORGE_READ_FAILED', 'git cat-file failed');
    },
  });
  assert.equal(decision.state, 'blocked');
  assert.equal(decision.blocker, 'forge-read-failed');
});

// Forgejo: only an unedited self-confirmation by the runner's own proven login.

function forgejoEvidence(overrides = {}) {
  return evidenceOf({
    provider: 'forgejo',
    evidenceModel: 'raw-timestamps',
    repository: { host: 'github.com', owner: 'acme', repository: 'widgets' },
    viewer: { login: 'alice' },
    ...overrides,
  });
}

const forgejoAuthor = (login) => ({ login, isBot: null, authorType: 'unknown' });

test('forgejo: an unedited self-confirmation by the runner login verifies', async () => {
  const outcome = await decideForgeEvidence(
    forgejoEvidence({ comments: [approvalComment({ author: forgejoAuthor('Alice') })] }),
    contextOf(),
  );
  assert.equal(outcome.decision.state, 'approved');
  assert.equal(outcome.decision.source, 'approval-comment');
  // The weaker evidence is named in the decision's source detail (ADR "Weaker Forgejo evidence").
  assert.equal(outcome.decision.sourceDetail, 'raw-timestamps');
  assert.match(
    intentApprovalLine(outcome.decision),
    /^Intent approval: approved \(approval-comment: raw-timestamps, [0-9a-f]{12}\)$/,
  );
});

test('forgejo: an edited self-confirmation is invalid', async () => {
  const decision = await decide(
    forgejoEvidence({
      comments: [approvalComment({ author: forgejoAuthor('alice'), edited: true, updatedAt: T2 })],
    }),
  );
  assert.equal(decision.state, 'invalid');
  assert.equal(decision.blocker, 'approval-edited');
});

test('forgejo: a comment by another author returns forge-approval-unsupported', async () => {
  const decision = await decide(
    forgejoEvidence({ comments: [approvalComment({ author: forgejoAuthor('bob') })] }),
  );
  assert.equal(decision.state, 'invalid');
  assert.equal(decision.blocker, 'forge-approval-unsupported');
});

test('forgejo: no native review is admitted, an unproven viewer blocks, a bot self-comment fails', async () => {
  const native = await decide(
    forgejoEvidence({ reviews: [review({ author: forgejoAuthor('alice') })] }),
  );
  assert.equal(native.state, 'invalid');
  assert.equal(native.blocker, 'forge-approval-unsupported');
  const noViewer = await decide(
    forgejoEvidence({
      viewer: null,
      comments: [approvalComment({ author: forgejoAuthor('alice') })],
    }),
  );
  assert.equal(noViewer.state, 'blocked');
  assert.equal(noViewer.blocker, 'forge-evidence-missing');
  const bot = await decide(
    forgejoEvidence({
      comments: [approvalComment({ author: { login: 'alice', isBot: true, authorType: 'bot' } })],
    }),
  );
  assert.equal(bot.state, 'invalid');
  assert.equal(bot.blocker, 'approver-not-human');
});

test('mergeDecisions: approved beats stale beats blocked beats invalid; two absences keep the forge one', () => {
  const make = (state, extra = {}) => ({ ...IDENTITY, state, source: 'receipt', ...extra });
  const order = ['approved', 'stale', 'blocked', 'invalid'];
  for (let index = 0; index < order.length; index += 1) {
    for (let later = index + 1; later < order.length; later += 1) {
      assert.equal(mergeDecisions(make(order[later]), make(order[index])).state, order[index]);
      assert.equal(mergeDecisions(make(order[index]), make(order[later])).state, order[index]);
    }
  }
  const forge = make('absent', { blocker: 'approval-withdrawn', source: null });
  assert.equal(mergeDecisions(make('absent', { source: null }), forge), forge);
});

// ---------------------------------------------------------------------------------------------
// Operations against a real temporary Git repository and a fake GitHub

function git(cwd, ...args) {
  const result = spawnSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    },
  );
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

const REMOTE_URL = 'https://github.com/acme/widgets.git';
const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });

function ghComment(id, login, body, overrides = {}) {
  return {
    id: `comment-${id}`,
    databaseId: id,
    body,
    createdAt: T1,
    updatedAt: T1,
    lastEditedAt: null,
    includesCreatedEdit: false,
    author: { __typename: 'User', login },
    ...overrides,
  };
}

function ghReview(id, login, commit, overrides = {}) {
  return {
    databaseId: id,
    state: 'APPROVED',
    submittedAt: T1,
    lastEditedAt: null,
    includesCreatedEdit: false,
    commit: { oid: commit },
    author: { __typename: 'User', login },
    ...overrides,
  };
}

// The runtime-state guard runs Git as `git -C <cwd> <command> ...`.
const isFetch = (call) => call.executable === 'git' && call.args[2] === 'fetch';

const approveBody = (digest, commit) => `approve-intent ${digest} ${commit}`;

// A throw-away repository holding one committed plan, its fake GitHub, and a recording runner. The
// forge answers `gh`; `git fetch` succeeds without a network; every other Git call is real.
function createWorld(t, { view = VIEW } = {}) {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-plan-approval-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const repo = join(container, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'remote', 'add', 'origin', REMOTE_URL);
  // The runtime-state guard requires the state directory to be ignored.
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '.effective-flow/\n');
  mkdirSync(join(repo, PLAN_DIR), { recursive: true });
  const planPath = join(repo, PLAN_FILE);
  writeFileSync(planPath, planText(view));
  git(repo, 'add', PLAN_FILE);
  git(repo, 'commit', '--quiet', '-m', 'docs: plan');
  const first = git(repo, 'rev-parse', 'HEAD');
  const world = {
    repo,
    planPath,
    first,
    calls: [],
    clock: Date.parse('2026-12-10T12:00:00Z'),
    forge: {
      comments: [],
      reviews: [],
      commits: [first],
      commitTotal: undefined,
      viewer: 'alice',
      prAuthor: 'alice',
      permissions: { alice: 'write' },
      marker: PLAN_FILE,
      graphqlFails: false,
      sameRepository: true,
    },
  };
  world.commit = (view2, message = 'docs: edit view', body) => {
    writeFileSync(world.planPath, planText(view2, body === undefined ? undefined : { body }));
    git(repo, 'add', PLAN_FILE);
    git(repo, 'commit', '--quiet', '-m', message);
    return git(repo, 'rev-parse', 'HEAD');
  };
  world.git = (...args) => git(repo, ...args);
  const real = createProcessRunner();
  const answerForge = (call) => {
    const args = call.args;
    const key = args.join(' ');
    if (args[0] === '--version') return ok('gh version 2.50.0 (2024-05-01)\n');
    if (args[0] === 'auth') return ok('');
    if (args.includes('--help')) return ok('');
    if (args.includes('graphql')) {
      if (world.forge.graphqlFails) return { status: 1, stdout: '', stderr: 'HTTP 403 rate limit' };
      const { query, variables } = JSON.parse(call.stdin);
      if (query.includes('pullRequests(first:') && world.planMarkerNodes) {
        return ok(
          JSON.stringify({
            data: {
              repository: {
                id: 'same-repo',
                pullRequests: {
                  totalCount: world.planMarkerNodes.length,
                  nodes: world.planMarkerNodes,
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            },
          }),
        );
      }
      const forge = world.planRequests?.get(variables.number) ?? world.forge;
      const connection = ['comments', 'reviews', 'commits'].find((name) =>
        query.includes(`${name}(first:100`),
      );
      const nodes =
        connection === 'comments'
          ? forge.comments
          : connection === 'reviews'
            ? forge.reviews
            : forge.commits.map((oid) => ({ commit: { oid } }));
      return ok(
        JSON.stringify({
          data: {
            repository: {
              pullRequest: {
                [connection]: {
                  totalCount:
                    connection === 'commits' ? (forge.commitTotal ?? nodes.length) : nodes.length,
                  nodes,
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            },
          },
        }),
      );
    }
    let match = key.match(/collaborators\/([^/\s]+)\/permission/);
    if (match) {
      const permission = world.forge.permissions[match[1].toLowerCase()];
      return permission === undefined
        ? { status: 1, stdout: '', stderr: 'HTTP 404' }
        : ok(JSON.stringify({ permission }));
    }
    const request = key.match(/\/pulls\/(9|10)(?:\s|$)/);
    if (request) {
      const number = Number(request[1]);
      const forge = world.planRequests?.get(number) ?? world.forge;
      const pull = {
        number,
        title: 'plan',
        body: world.forge.marker === null ? '' : buildPlanPrMarkerLine(world.forge.marker),
        state: forge.state ?? 'open',
        merged: false,
        user: { login: world.forge.prAuthor },
        head: { ref: 'plan', sha: forge.head ?? forge.commits.at(-1) ?? first, repo: { id: 1 } },
        base: {
          ref: forge.base ?? 'main',
          repo: { id: world.forge.sameRepository ? 1 : 2, full_name: 'acme/widgets' },
        },
        changed_files: 1,
      };
      return ok(`HTTP/2 200\r\n\r\n${JSON.stringify(pull)}`);
    }
    if (args.at(-1) === 'user') return ok(JSON.stringify({ login: world.forge.viewer }));
    return { status: 1, stdout: '', stderr: `unhandled gh ${key}` };
  };
  world.runner = async (call) => {
    world.calls.push(call);
    if (call.executable === 'gh') return answerForge(call);
    if (isFetch(call)) return ok();
    return real(call);
  };
  world.deps = () => ({ runner: world.runner, now: () => world.clock });
  world.ghCalls = () => world.calls.filter((call) => call.executable === 'gh');
  world.input = (overrides = {}) => ({
    cwd: repo,
    kind: 'plan',
    artifactDir: PLAN_DIR,
    file: PLAN_FILE,
    ...overrides,
  });
  world.run = (operation, overrides = {}) =>
    executeOperation(operation, world.input(overrides), world.deps());
  world.receiptWrite = (overrides = {}) =>
    world.run('receipt-write', {
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: DIGEST,
      ...overrides,
    });
  world.confirm = async (overrides = {}) => {
    const envelope = await world.receiptWrite(overrides);
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope;
  };
  world.verify = async (overrides = {}) => {
    const envelope = await world.run('verify', overrides);
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope.data;
  };
  world.receiptFile = join(repo, '.effective-flow', 'plan-approvals', `plan-${ARTIFACT_ID}.json`);
  return world;
}

test('view: reports the approval view, its budget, digest and the repository identity', async (t) => {
  const world = createWorld(t);
  const envelope = await world.run('view');
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  const data = envelope.data;
  assert.equal(data.kind, 'plan');
  assert.equal(data.repository, REPOSITORY);
  assert.equal(data.artifactId, ARTIFACT_ID);
  assert.equal(data.serializationVersion, SERIALIZATION_VERSION);
  assert.equal(data.digest, DIGEST);
  assert.equal(data.digestPrefix, DIGEST.slice(0, 12));
  assert.equal(data.offer, 'ready');
  assert.equal(data.viewText, VIEW);
  assert.equal(world.ghCalls().length, 0, 'view never reads the forge');
});

test('view: an over-budget view cannot be offered and no receipt can be written for it', async (t) => {
  const lines = Array.from({ length: 41 }, (_, index) => `- Point ${index + 1}`).join('\n');
  const world = createWorld(t, { view: lines });
  const data = (await world.run('view')).data;
  assert.equal(data.offer, 'blocked');
  assert.equal(data.blocker, 'approval-view-over-budget');
  const written = await world.receiptWrite({ confirmedDigest: data.digest });
  assert.equal(written.ok, false);
  assert.equal(written.error.code, 'APPROVAL_NOT_OFFERABLE');
  assert.equal(written.error.details.blocker, 'approval-view-over-budget');
  assert.equal(existsSync(world.receiptFile), false);
  const verified = await world.verify({ pullRequest: 9 });
  assert.equal(verified.state, 'blocked');
  assert.equal(verified.blocker, 'approval-view-over-budget');
  assert.equal(world.ghCalls().length, 0, 'an unapprovable view reads no forge evidence');
});

test('view: in hidden mode the repository is the local repository root ID', async (t) => {
  const world = createWorld(t);
  const data = (await world.run('view', { hiddenMode: true })).data;
  assert.match(data.repository, /^local:[0-9a-f]{32}$/);
});

test('view and verify fail closed for a missing view, a missing file and unsafe input', async (t) => {
  const world = createWorld(t, { view: VIEW });
  writeFileSync(world.planPath, '# T\n\n## Requirement\n\nBody.\n');
  const missing = await world.run('view');
  assert.equal(missing.ok, true);
  assert.equal(missing.data.blocker, 'approval-view-missing');
  const verified = await world.verify();
  assert.equal(verified.state, 'blocked');
  assert.equal(verified.blocker, 'approval-view-missing');
  assert.equal(verified.line, 'Intent approval: blocked (none, -)');

  const gone = await world.run('view', { file: `${PLAN_DIR}/2026-12-08-nothing.md` });
  assert.equal(gone.ok, false);
  for (const file of ['../escape.md', '/etc/passwd', `${PLAN_DIR}/../x.md`]) {
    const refused = await world.run('view', { file });
    assert.equal(refused.ok, false, file);
  }
  assert.equal((await world.run('view', { kind: 'epic' })).error.code, 'INVALID_INPUT');
  assert.equal((await world.run('view', { surprise: 1 })).error.code, 'INVALID_INPUT');
  assert.equal(
    (await executeOperation('view', { kind: 'plan' }, world.deps())).error.code,
    'INVALID_INPUT',
  );
  assert.equal((await executeOperation('nope', {}, world.deps())).error.code, 'INVALID_INPUT');
  assert.equal((await executeOperation('view', world.input(), {})).error.code, 'INVALID_INPUT');
});

test('receipt-write: an unattended, delegated or otherwise non-interactive call fails with RECEIPT_WRITE_FORBIDDEN', async (t) => {
  const world = createWorld(t);
  const attempts = [
    { runState: 'unattended', invocation: 'top-level' },
    { runState: 'interactive', invocation: 'delegated' },
    { runState: 'interactive', invocation: 'worker' },
    { runState: 'autopilot', invocation: 'top-level' },
    { runState: 'interactive', invocation: 'Top-Level' },
  ];
  for (const attempt of attempts) {
    const envelope = await world.receiptWrite(attempt);
    assert.equal(envelope.ok, false, JSON.stringify(attempt));
    assert.equal(envelope.error.code, 'RECEIPT_WRITE_FORBIDDEN', JSON.stringify(attempt));
    assert.equal(envelope.error.details.reason, 'receipt-write-forbidden');
    assert.equal(exitCodeFor(envelope), 3);
  }
  assert.equal(existsSync(world.receiptFile), false);
  assert.equal(existsSync(join(world.repo, '.effective-flow')), false, 'nothing is created');
});

test('receipt-write: the forbidden check precedes every read, so a bad file or digest cannot mask it', async (t) => {
  const world = createWorld(t);
  const envelope = await world.receiptWrite({
    runState: 'unattended',
    file: `${PLAN_DIR}/2026-12-08-nothing.md`,
    confirmedDigest: 'not-a-digest',
  });
  assert.equal(envelope.error.code, 'RECEIPT_WRITE_FORBIDDEN');
  const missingFields = await executeOperation(
    'receipt-write',
    world.input({ runState: 'unattended' }),
    world.deps(),
  );
  assert.equal(missingFields.error.code, 'INVALID_INPUT', 'the closed schema is checked first');
});

test('receipt-write: only the digest the person confirmed is recorded', async (t) => {
  const world = createWorld(t);
  const wrong = await world.receiptWrite({ confirmedDigest: OTHER_DIGEST });
  assert.equal(wrong.error.code, 'DIGEST_MISMATCH');
  const short = await world.receiptWrite({ confirmedDigest: DIGEST.slice(0, 12) });
  assert.equal(short.error.code, 'INVALID_INPUT');
  const upper = await world.receiptWrite({ confirmedDigest: DIGEST.toUpperCase() });
  assert.equal(upper.error.code, 'INVALID_INPUT');
  assert.equal(existsSync(world.receiptFile), false);
});

// Even an edit outside the digest invalidates the ephemeral offer before a receipt is written.
test('tracked offer rejects changed plan bytes without writing a receipt', async (t) => {
  const world = createWorld(t);
  const view = await world.run('view', { trackOffer: true });
  assert.equal(view.ok, true, JSON.stringify(view.error));
  assert.ok(view.data.offerCheckpoint);
  writeFileSync(world.planPath, planText(VIEW, { body: 'Changed implementation detail.' }));
  const result = await world.receiptWrite({ offerCheckpoint: view.data.offerCheckpoint });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'OFFER_STALE');
  assert.equal(existsSync(world.receiptFile), false);
});

test('tracked offer preserves ordinary approval when the plan remains unchanged', async (t) => {
  const world = createWorld(t);
  const view = await world.run('view', { trackOffer: true });
  assert.equal(view.ok, true, JSON.stringify(view.error));
  const check = await world.run('offer-check', {
    confirmedDigest: view.data.digest,
    offerCheckpoint: view.data.offerCheckpoint,
  });
  assert.equal(check.ok, true, JSON.stringify(check.error));
  const result = await world.receiptWrite({ offerCheckpoint: view.data.offerCheckpoint });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal((await world.verify()).state, 'approved');
});

test('a moved advisory target blocks both the approval hint and receipt at unchanged digest', async (t) => {
  const world = createWorld(t);
  const branch = 'main';
  const configuredBase = `origin/${branch}`;
  const ref = `refs/heads/${branch}`;
  const advisoryTarget = { remote: 'origin', base: branch, oid: world.first };
  const view = await world.run('view', { trackOffer: true, configuredBase });
  assert.equal(view.ok, true, JSON.stringify(view.error));
  assert.equal(view.data.digest, DIGEST);
  assert.deepEqual(view.data.offerCheckpoint.resolvedBase, { remote: 'origin', branch });
  let advertisedHead = world.first;
  const run = world.runner;
  world.runner = (call) =>
    call.executable === 'git' && call.args.includes('ls-remote')
      ? ok(`${advertisedHead}\t${ref}\n`)
      : run(call);
  const offer = { configuredBase, offerCheckpoint: view.data.offerCheckpoint, advisoryTarget };
  const checkHint = () => world.run('offer-check', { confirmedDigest: DIGEST, ...offer });
  assert.equal((await checkHint()).data.current, true);
  advertisedHead = 'f'.repeat(40);
  for (const result of [await checkHint(), await world.receiptWrite(offer)]) {
    assert.equal(result.error.code, 'OFFER_STALE');
    assert.equal(result.error.details.reason, 'target-changed-or-unavailable');
  }
  assert.equal(existsSync(world.receiptFile), false);
});

test('a target moving during the temporary receipt write leaves no receipt', async (t) => {
  const world = createWorld(t);
  const configuredBase = 'origin/main';
  const view = await world.run('view', { trackOffer: true, configuredBase });
  assert.equal(view.ok, true, JSON.stringify(view.error));
  const advisoryTarget = { remote: 'origin', base: 'main', oid: world.first };

  let advertisedHead = world.first;
  const run = world.runner;
  world.runner = (call) =>
    call.executable === 'git' && call.args.includes('ls-remote')
      ? ok(`${advertisedHead}\trefs/heads/main\n`)
      : run(call);

  const handle = await open(world.planPath, 'r');
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  const writeFile = prototype.writeFile;
  const temporaryWrite = t.mock.method(prototype, 'writeFile', async function (...args) {
    const result = await writeFile.apply(this, args);
    advertisedHead = 'f'.repeat(40);
    return result;
  });
  const result = await world.receiptWrite({
    configuredBase,
    offerCheckpoint: view.data.offerCheckpoint,
    advisoryTarget,
  });
  assert.equal(temporaryWrite.mock.callCount(), 1);
  assert.equal(result.error?.code, 'OFFER_STALE');
  assert.equal(result.error.details.reason, 'target-changed-or-unavailable');
  assert.deepEqual(readdirSync(dirname(world.receiptFile)), []);
});

test('receipt-write then verify: a trusted local confirmation approves; the receipt holds only the allowed facts', async (t) => {
  const world = createWorld(t);
  const before = await world.verify();
  assert.equal(before.state, 'absent');
  assert.equal(before.line, `Intent approval: absent (none, ${DIGEST.slice(0, 12)})`);

  const written = await world.confirm();
  assert.equal(written.ok, true, JSON.stringify(written.error));
  assert.equal(written.data.written, true);
  assert.equal(written.data.digest, DIGEST);

  const stored = JSON.parse(readFileSync(world.receiptFile, 'utf8'));
  assert.deepEqual(stored, {
    kind: 'plan',
    repository: REPOSITORY,
    artifactId: ARTIFACT_ID,
    digest: DIGEST,
    serializationVersion: SERIALIZATION_VERSION,
    time: '2026-12-10T12:00:00.000Z',
    source: 'interactive',
  });

  const after = await world.verify();
  assert.equal(after.state, 'approved');
  assert.equal(after.source, 'receipt');
  assert.equal(after.kind, 'plan');
  assert.equal(after.repository, REPOSITORY);
  assert.equal(after.artifactId, ARTIFACT_ID);
  assert.equal(after.digest, DIGEST);
  assert.equal(after.line, `Intent approval: approved (receipt, ${DIGEST.slice(0, 12)})`);
  assert.equal(world.ghCalls().length, 0, 'an approved receipt needs no forge read');
});

test('migration receipts bind a full record path and can be verified from an immutable snapshot', async (t) => {
  const world = createWorld(t);
  world.git('remote', 'remove', 'origin');
  const input = {
    cwd: world.repo,
    kind: 'migration',
    hiddenMode: true,
    recordPath: MIGRATION_RECORD,
    view: VIEW,
    payload: MIGRATION_PAYLOAD,
  };
  const run = (operation, extra = {}) =>
    executeOperation(operation, { ...input, ...extra }, world.deps());
  const offer = (await run('view')).data;
  assert.equal(offer.artifactId, MIGRATION_RECORD);
  assert.equal(offer.digest, MIGRATION_DIGEST);
  assert.match(offer.repository, /^local:[0-9a-f]{32}$/);
  assert.equal(
    (await run('view', { view: '- item\n'.repeat(41) })).data.blocker,
    'approval-view-over-budget',
  );
  assert.equal(
    (await run('view', { recordPath: '../migration-v2.md' })).error.code,
    'INVALID_INPUT',
  );
  assert.equal((await run('verify', { pullRequest: 9 })).error.code, 'INVALID_INPUT');
  const confirm = {
    runState: 'interactive',
    invocation: 'top-level',
    confirmedDigest: offer.digest,
  };
  assert.equal(
    (await run('receipt-write', { ...confirm, invocation: 'delegated' })).error.code,
    'RECEIPT_WRITE_FORBIDDEN',
  );
  const { receipt, receiptSnapshot } = (await run('receipt-write', confirm)).data;
  assert.match(receipt, /^\.effective-flow\/plan-approvals\/migration-[0-9a-f]{64}\.json$/);
  assert.deepEqual(JSON.parse(readFileSync(join(world.repo, receipt), 'utf8')), receiptSnapshot);
  const verified = (await run('verify', { includeReceiptSnapshot: true })).data;
  assert.equal(verified.state, 'approved');
  assert.deepEqual(verified.receiptSnapshot, receiptSnapshot);
  const alias = (await run('verify', { recordPath: 'docs/elsewhere/migration-v2.md' })).data;
  assert.equal(alias.state, 'absent');
  const updated = { ...MIGRATION_PAYLOAD, candidateDigest: 'b'.repeat(64) };
  const updatedDigest = digestOf(VIEW, 'migration', updated);
  assert.equal((await run('verify', { payload: updated })).data.state, 'stale');
  assert.equal(
    (await run('receipt-write', { ...confirm, payload: updated, confirmedDigest: updatedDigest }))
      .ok,
    true,
  );
  assert.equal((await run('verify')).data.state, 'stale');
  const identity = {
    kind: 'migration',
    repository: offer.repository,
    artifactId: MIGRATION_RECORD,
    digest: MIGRATION_DIGEST,
  };
  assert.equal(decideReceipt(receiptSnapshot, identity).state, 'approved');
  assert.equal(decideReceipt({ ...receiptSnapshot, time: 'invalid' }, identity).state, 'invalid');
  assert.equal(
    decideReceipt(receiptSnapshot, { ...identity, digest: updatedDigest }).state,
    'stale',
  );
  assert.equal(world.ghCalls().length, 0);
});

test('only hidden migration approval accepts the exact activation JSON artifact', async (t) => {
  const world = createWorld(t);
  const input = {
    cwd: world.repo,
    kind: 'migration',
    recordPath: HIDDEN_ACTIVATION_ARTIFACT_ID,
    view: VIEW,
    payload: MIGRATION_PAYLOAD,
  };
  for (const hiddenMode of [undefined, false, true]) {
    const result = await executeOperation(
      'view',
      { ...input, ...(hiddenMode === undefined ? {} : { hiddenMode }) },
      world.deps(),
    );
    assert.equal(result.ok, hiddenMode === true);
    if (result.ok) assert.equal(result.data.artifactId, HIDDEN_ACTIVATION_ARTIFACT_ID);
    else assert.equal(result.error.code, 'INVALID_INPUT');
  }
  for (const kind of ['plan', 'concept']) {
    const result = await executeOperation(
      'view',
      { ...input, kind, hiddenMode: true },
      world.deps(),
    );
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_INPUT');
  }
  const alias = await executeOperation(
    'view',
    { ...input, hiddenMode: true, recordPath: '.effective-flow/structure/other.json' },
    world.deps(),
  );
  assert.equal(alias.error.code, 'INVALID_INPUT');
  assert.throws(() =>
    buildMigrationPrMarkerLine({
      recordPath: HIDDEN_ACTIVATION_ARTIFACT_ID,
      candidateDigest: MIGRATION_PAYLOAD.candidateDigest,
    }),
  );
});

test('merge approval accepts an exact local receipt but never uses it for the forge route', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  const input = { ...world.input(), commit: world.first };
  const evidence = { planPath: PLAN_FILE, digest: DIGEST };
  const local = await verifyMergePlanApproval(input, { ...evidence, route: 'local' }, world.deps());
  assert.deepEqual(local, { approved: true, source: 'receipt' });
  assert.equal(world.ghCalls().length, 0);
  const forge = await verifyMergePlanApproval(input, { ...evidence, route: 'forge' }, world.deps());
  assert.equal(forge.approved, false);
  const stale = await verifyMergePlanApproval(
    input,
    { ...evidence, digest: OTHER_DIGEST, route: 'local' },
    world.deps(),
  );
  assert.equal(stale.approved, false);
});

test('merge approval finds the unique same-repository proof after a plan is republished', async (t) => {
  const world = createWorld(t);
  const second = world.commit(VIEW.replace('R-2', 'R-3'));
  const marker = buildPlanPrMarkerLine(PLAN_FILE);
  world.planMarkerNodes = [
    { number: 9, body: marker, headRepository: { id: 'same-repo' } },
    { number: 10, body: marker, headRepository: { id: 'same-repo' } },
    { number: 11, body: marker, headRepository: { id: 'fork' } },
  ];
  world.planRequests = new Map([
    [
      9,
      {
        ...world.forge,
        state: 'closed',
        comments: [ghComment(9, 'alice', approveBody(DIGEST, world.first), { id: 'comment-9' })],
      },
    ],
    [
      10,
      {
        ...world.forge,
        commits: [second],
        comments: [ghComment(10, 'alice', approveBody(OTHER_DIGEST, second), { id: 'comment-10' })],
      },
    ],
  ]);
  const input = { ...world.input(), commit: second };
  const evidence = { planPath: PLAN_FILE, digest: OTHER_DIGEST, route: 'forge' };
  let fetched = false;
  const runner = async (call) => {
    if (call.executable === 'gh' && call.stdin?.includes('pullRequests(first:')) {
      world.git('remote', 'set-url', 'origin', 'https://github.com/acme/other.git');
    }
    if (
      !fetched &&
      call.executable === 'git' &&
      call.args.slice(2).join(' ') === `cat-file -t ${second}`
    ) {
      return { status: 128, stdout: '', stderr: 'missing commit before fetch' };
    }
    if (isFetch(call)) {
      assert.deepEqual(call.args.slice(-2), [REMOTE_URL, 'refs/pull/10/head']);
      fetched = true;
    }
    return world.runner(call);
  };
  assert.deepEqual(await verifyMergePlanApproval(input, evidence, { ...world.deps(), runner }), {
    approved: true,
    source: 'approval-comment',
    pullRequest: 10,
  });
  assert.equal(fetched, true);
  assert.equal(
    world.calls.filter(
      (call) => call.executable === 'git' && call.args.slice(2, 4).join(' ') === 'remote get-url',
    ).length,
    1,
  );
  assert.ok(
    world
      .ghCalls()
      .filter((call) => call.args.includes('graphql'))
      .every((call) => JSON.parse(call.stdin).variables.repo === 'widgets'),
  );
  world.git('remote', 'set-url', 'origin', REMOTE_URL);
  world.planRequests.set(9, { ...world.planRequests.get(10), state: 'closed' });
  assert.deepEqual(await verifyMergePlanApproval(input, evidence, world.deps()), {
    approved: false,
    blocker: 'plan-approval-ambiguous',
  });
});

test('receipt: no token, environment or profile data is written, and nothing enters the plan', async (t) => {
  const world = createWorld(t);
  const planBefore = readFileSync(world.planPath, 'utf8');
  process.env.PLAN_APPROVAL_TEST_SECRET = 'ghp_secret_value_for_test';
  t.after(() => delete process.env.PLAN_APPROVAL_TEST_SECRET);
  await world.confirm();
  const raw = readFileSync(world.receiptFile, 'utf8');
  assert.doesNotMatch(raw, /ghp_secret_value_for_test|HOME|token|password/i);
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), [
    'artifactId',
    'digest',
    'kind',
    'repository',
    'serializationVersion',
    'source',
    'time',
  ]);
  assert.equal(readFileSync(world.planPath, 'utf8'), planBefore, 'the plan is never written');
  assert.equal(world.git('status', '--porcelain', '--', PLAN_FILE), '');
});

test('receipt: a technical edit keeps the approval, a change of the view makes it stale', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  writeFileSync(world.planPath, planText(VIEW, { body: 'Entirely new implementation notes.' }));
  assert.equal((await world.verify()).state, 'approved');
  writeFileSync(world.planPath, planText(VIEW_FORMATTED));
  assert.equal((await world.verify()).state, 'approved', 'a reformatted view keeps the approval');
  writeFileSync(world.planPath, planText(VIEW.replace('R-2', 'R-3')));
  const stale = await world.verify();
  assert.equal(stale.state, 'stale');
  assert.equal(stale.source, 'receipt');
  assert.equal(stale.digest, OTHER_DIGEST);
});

test('receipt: deleting it revokes the approval', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  assert.equal((await world.verify()).state, 'approved');
  rmSync(world.receiptFile);
  const revoked = await world.verify();
  assert.equal(revoked.state, 'absent');
  assert.equal(revoked.source, null);
});

test('receipt: a tracked receipt or one behind a symlinked directory is never trusted', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  assert.equal((await world.verify()).state, 'approved');
  const content = readFileSync(world.receiptFile, 'utf8');

  world.git('add', '-f', '--', world.receiptFile);
  const tracked = await world.verify();
  assert.notEqual(tracked.state, 'approved', 'a committed receipt is no local confirmation');
  world.git('rm', '--cached', '-q', '--', world.receiptFile);
  assert.equal((await world.verify()).state, 'approved');

  const directory = join(world.receiptFile, '..');
  const elsewhere = `${directory}-moved`;
  renameSync(directory, elsewhere);
  symlinkSync(elsewhere, directory);
  const redirected = await world.verify();
  assert.notEqual(redirected.state, 'approved', 'a symlinked state directory is refused');
  assert.equal(content.length > 0, true);
});

test('verify: a withdrawal edited in after the receipt revokes it, and an edit that may have removed one blocks it', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  const body = `withdraw-intent ${DIGEST}`;
  world.forge.comments = [
    ghComment(7, 'alice', body, {
      createdAt: '2026-12-10T08:00:00Z',
      updatedAt: '2026-12-10T13:00:00Z',
      lastEditedAt: '2026-12-10T13:00:00Z',
    }),
  ];
  const revoked = await world.verify({ pullRequest: 9 });
  assert.equal(revoked.state, 'absent');
  assert.equal(revoked.blocker, 'approval-withdrawn');

  // The withdrawal was edited into an ordinary comment after the receipt: it cannot be shown absent.
  world.forge.comments = [
    ghComment(7, 'alice', 'never mind', {
      createdAt: '2026-12-10T12:30:00Z',
      updatedAt: '2026-12-10T13:00:00Z',
      lastEditedAt: '2026-12-10T13:00:00Z',
    }),
  ];
  const unverifiable = await world.verify({ pullRequest: 9 });
  assert.notEqual(unverifiable.state, 'approved');
  assert.equal(unverifiable.blocker, 'approval-withdrawal-unverifiable');
});

test('verify: an edited or undated comment by a stated bot does not block a receipt, a human one does', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  const edited = {
    createdAt: '2026-12-10T12:30:00Z',
    updatedAt: '2026-12-10T13:00:00Z',
    lastEditedAt: '2026-12-10T13:00:00Z',
  };
  world.forge.comments = [
    ghComment(7, 'preview[bot]', 'preview ready', {
      ...edited,
      author: { __typename: 'Bot', login: 'preview' },
    }),
    ghComment(8, 'ci[bot]', 'build ok', {
      includesCreatedEdit: undefined,
      author: { __typename: 'Bot', login: 'ci' },
    }),
  ];
  const approved = await world.verify({ pullRequest: 9 });
  assert.equal(approved.state, 'approved', 'a bot cannot withdraw, whatever its edit evidence');

  world.forge.comments = [ghComment(9, 'alice', 'never mind', edited)];
  const blocked = await world.verify({ pullRequest: 9 });
  assert.equal(blocked.blocker, 'approval-withdrawal-unverifiable');
});

test('receipt: a malformed receipt is invalid and one from another repository is refused', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  writeFileSync(world.receiptFile, '{ not json');
  const malformed = await world.verify();
  assert.equal(malformed.state, 'invalid');
  assert.equal(malformed.blocker, 'receipt-malformed');

  await world.confirm();
  assert.equal((await world.verify()).state, 'approved');
  world.git('remote', 'set-url', 'origin', 'https://github.com/acme/other.git');
  const moved = await world.verify();
  assert.equal(moved.state, 'invalid');
  assert.equal(moved.blocker, 'receipt-identity-mismatch');
});

test('hidden mode admits only the interactive receipt and never reads a forge', async (t) => {
  const world = createWorld(t);
  const hidden = { hiddenMode: true };
  assert.equal((await world.verify(hidden)).state, 'absent');
  const written = await world.receiptWrite(hidden);
  assert.equal(written.ok, true, JSON.stringify(written.error));
  assert.match(written.data.repository, /^local:/);
  const approved = await world.verify(hidden);
  assert.equal(approved.state, 'approved');
  assert.equal(approved.source, 'receipt');
  // A hidden-mode receipt is not valid for the forge identity of the same plan, and a pull request
  // reference is refused outright in hidden mode.
  assert.equal((await world.verify()).state, 'invalid');
  const refused = await world.run('verify', { hiddenMode: true, pullRequest: 9 });
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'INVALID_INPUT');
  assert.equal(world.ghCalls().length, 0);
});

// --- Forge confirmation through the real operation ---------------------------------------------

test('verify: a separate runner approves from the pull request without a local receipt', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(101, 'alice', approveBody(DIGEST, world.first))];
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'approved');
  assert.equal(data.source, 'approval-comment');
  assert.equal(data.digest, DIGEST);
  assert.equal(existsSync(world.receiptFile), false, 'no receipt was needed or written');
  assert.deepEqual(
    world.calls.filter(isFetch).map((call) => call.args.at(-1)),
    ['refs/pull/9/head'],
  );
});

test('verify: an approving native review of the plan commit approves', async (t) => {
  const world = createWorld(t);
  world.forge.reviews = [ghReview(5, 'alice', world.first)];
  const data = await world.verify({ pullRequest: '#9' });
  assert.equal(data.state, 'approved');
  assert.equal(data.source, 'native-review');
});

test('verify: an ordinary comment, a quoted command, a multi-line or short-digest command is no approval', async (t) => {
  const world = createWorld(t);
  const line = approveBody(DIGEST, world.first);
  world.forge.comments = [
    ghComment(1, 'alice', 'LGTM, approved!'),
    ghComment(2, 'alice', `> ${line}`),
    ghComment(3, 'alice', `${line}\nthanks`),
    ghComment(4, 'alice', approveBody(DIGEST.slice(0, 12), world.first)),
    ghComment(5, 'alice', approveBody(DIGEST.toUpperCase(), world.first)),
    ghComment(6, 'alice', `please ${line}`),
  ];
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'absent');
  assert.equal(data.source, null);
});

test('verify: a deleted approval comment is absent, a later withdrawal by its author revokes it', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(1, 'alice', approveBody(DIGEST, world.first))];
  assert.equal((await world.verify({ pullRequest: 9 })).state, 'approved');
  world.forge.comments = [];
  assert.equal((await world.verify({ pullRequest: 9 })).state, 'absent');

  world.forge.comments = [
    ghComment(1, 'alice', approveBody(DIGEST, world.first)),
    ghComment(2, 'alice', `withdraw-intent ${DIGEST}`, { createdAt: T2, updatedAt: T2 }),
  ];
  const revoked = await world.verify({ pullRequest: 9 });
  assert.equal(revoked.state, 'absent');
  assert.equal(revoked.blocker, 'approval-withdrawn');
});

test('verify: rewriting an earlier ordinary comment into a confirmation fails, whichever edit field states it', async (t) => {
  const world = createWorld(t);
  const body = approveBody(DIGEST, world.first);
  for (const edit of [{ lastEditedAt: T2, updatedAt: T2 }, { includesCreatedEdit: true }]) {
    world.forge.comments = [ghComment(1, 'alice', body, edit)];
    const data = await world.verify({ pullRequest: 9 });
    assert.equal(data.state, 'invalid', JSON.stringify(edit));
    assert.equal(data.blocker, 'approval-edited', JSON.stringify(edit));
  }
  // The provider stating no edit evidence at all is no proof either.
  const { lastEditedAt: _drop, ...withoutEvidence } = ghComment(1, 'alice', body);
  world.forge.comments = [withoutEvidence];
  const missing = await world.verify({ pullRequest: 9 });
  assert.equal(missing.state, 'blocked');
  assert.equal(missing.blocker, 'forge-evidence-missing');
});

test('verify: an unauthorized approver fails; an unreadable permission is a named blocker', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(1, 'mallory', approveBody(DIGEST, world.first))];
  world.forge.permissions.mallory = 'read';
  const read = await world.verify({ pullRequest: 9 });
  assert.equal(read.state, 'invalid');
  assert.equal(read.blocker, 'approver-without-write-permission');

  delete world.forge.permissions.mallory;
  const unreadable = await world.verify({ pullRequest: 9 });
  assert.equal(unreadable.state, 'blocked');
  assert.equal(unreadable.blocker, 'approver-permission-unavailable');
});

test('verify: an agent or bot account never approves, even with a perfect command', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [
    ghComment(1, 'ef-agent[bot]', approveBody(DIGEST, world.first), {
      author: { __typename: 'Bot', login: 'ef-agent[bot]' },
    }),
  ];
  world.forge.permissions['ef-agent[bot]'] = 'admin';
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'invalid');
  assert.equal(data.blocker, 'approver-not-human');
});

test('verify: a force push that drops the confirmed commit makes the evidence invalid', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(1, 'alice', approveBody(DIGEST, world.first))];
  const rewritten = world.commit(VIEW, 'docs: rewritten', 'Rewritten implementation notes.');
  world.forge.commits = [rewritten];
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'invalid');
  assert.equal(data.blocker, 'commit-not-in-pull-request');
});

test('verify: a commit unknown to the checkout, or a digest the plan never had, is invalid', async (t) => {
  const world = createWorld(t);
  const ghost = 'f'.repeat(40);
  world.forge.commits = [world.first, ghost];
  world.forge.comments = [ghComment(1, 'alice', approveBody(DIGEST, ghost))];
  const unknownCommit = await world.verify({ pullRequest: 9 });
  assert.equal(unknownCommit.state, 'invalid');
  assert.equal(unknownCommit.blocker, 'digest-commit-mismatch');

  world.forge.comments = [ghComment(1, 'alice', approveBody(OTHER_DIGEST, world.first))];
  const wrongDigest = await world.verify({ pullRequest: 9 });
  assert.equal(wrongDigest.state, 'invalid');
  assert.equal(wrongDigest.blocker, 'digest-commit-mismatch');
});

test('verify: a view changed after the confirmed commit is stale', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(1, 'alice', approveBody(DIGEST, world.first))];
  const second = world.commit(VIEW.replace('R-2', 'R-3'));
  world.forge.commits = [world.first, second];
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'stale');
  assert.equal(data.source, 'approval-comment');
  assert.equal(data.digest, OTHER_DIGEST);
  // A fresh confirmation of the new commit approves again.
  world.forge.comments.push(ghComment(2, 'alice', approveBody(OTHER_DIGEST, second)));
  assert.equal((await world.verify({ pullRequest: 9 })).state, 'approved');
});

test('verify: a forge read failure is blocked and never falls back to a stale or foreign receipt', async (t) => {
  const world = createWorld(t);
  world.forge.graphqlFails = true;
  const noReceipt = await world.verify({ pullRequest: 9 });
  assert.equal(noReceipt.state, 'blocked');
  assert.equal(noReceipt.blocker, 'forge-read-failed');

  // A receipt for the previous view is stale; the failed forge read still decides `blocked`.
  await world.confirm();
  writeFileSync(world.planPath, planText(VIEW.replace('R-2', 'R-3')));
  const stale = await world.verify({ pullRequest: 9 });
  assert.equal(stale.state, 'stale', 'stale outranks blocked in the merge');
  rmSync(world.receiptFile);
  const afterDelete = await world.verify({ pullRequest: 9 });
  assert.equal(afterDelete.state, 'blocked');
  assert.notEqual(afterDelete.state, 'approved');
});

test('verify: a failing fetch of the pull request head objects is blocked', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(1, 'alice', approveBody(DIGEST, world.first))];
  const base = world.runner;
  world.runner = async (call) =>
    isFetch(call) ? { status: 128, stdout: '', stderr: 'unadvertised' } : base(call);
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'blocked');
  assert.equal(data.blocker, 'forge-read-failed');
});

test('verify: a pull request that is not the plan pull request, or an untrusted one, is refused', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(1, 'alice', approveBody(DIGEST, world.first))];
  world.forge.marker = 'docs/plan/2026-12-08-other-plan.md';
  const other = await world.verify({ pullRequest: 9 });
  assert.equal(other.state, 'invalid');
  assert.equal(other.blocker, 'pull-request-not-plan');

  world.forge.marker = null;
  assert.equal((await world.verify({ pullRequest: 9 })).blocker, 'pull-request-not-plan');

  world.forge.marker = PLAN_FILE;
  world.forge.sameRepository = false;
  const fork = await world.verify({ pullRequest: 9 });
  assert.equal(fork.state, 'invalid');
  assert.equal(fork.blocker, 'pull-request-untrusted');
});

test('verify: an incomplete commit list is blocked rather than guessed', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(1, 'alice', approveBody(DIGEST, world.first))];
  world.forge.commitTotal = 250;
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'blocked');
  assert.equal(data.blocker, 'forge-evidence-incomplete');
});

test('verify: input is validated, the pull request number is a positive integer', async (t) => {
  const world = createWorld(t);
  for (const pullRequest of [0, -1, 'x', 1.5, null]) {
    const envelope = await world.run('verify', { pullRequest });
    assert.equal(envelope.ok, false, String(pullRequest));
    assert.equal(envelope.error.code, 'INVALID_INPUT', String(pullRequest));
  }
  const badRemote = await world.run('verify', { pullRequest: 9, remote: '--upload-pack=x' });
  assert.equal(badRemote.error.code, 'INVALID_INPUT');
});

// ---------------------------------------------------------------------------------------------
// Formatter edge cases: tables without outer pipes, hard breaks, ordered start numbers, a number
// that cannot start a list, code-span spacing, link titles and URLs. EDGE_AFTER is the verbatim
// output of `oxfmt` over a plan carrying EDGE_BEFORE; it keeps hard breaks, start numbers, code
// spans, URLs and setext headings, and rewrites the rest.

const EDGE_BEFORE = [
  'Decision | Reason',
  '--- | :-:',
  'Pipe-less *table* | kept',
  '',
  'Single column',
  '|---|',
  '',
  'Line with a hard break  ',
  'and the next line, then a backslash break\\',
  'and the last one.',
  '',
  '7. seventh',
  '8. eighth',
  '',
  'Paragraph with a number',
  '2025. was a year',
  '',
  'Code `a  b` stays; see [doc]( docs/x_y_.md "the _title_" ) and https://x.y/_d_ and <https://e.f/_g_>.',
  '',
  'Setext heading',
  '===',
].join('\n');
const EDGE_AFTER = [
  '| Decision          | Reason |',
  '| ----------------- | :----: |',
  '| Pipe-less _table_ |  kept  |',
  '',
  '| Single column |',
  '| ------------- |',
  '',
  'Line with a hard break  ',
  'and the next line, then a backslash break\\',
  'and the last one.',
  '',
  '7. seventh',
  '8. eighth',
  '',
  'Paragraph with a number 2025. was a year',
  '',
  "Code `a  b` stays; see [doc](docs/x_y_.md 'the _title_') and https://x.y/_d_ and <https://e.f/_g_>.",
  '',
  'Setext heading',
  '===',
].join('\n');

test('golden vector: the formatter output of tables, hard breaks, list starts, code spans and URLs keeps the digest', () => {
  assert.notEqual(EDGE_BEFORE, EDGE_AFTER);
  assert.equal(canonicalViewText(EDGE_BEFORE), canonicalViewText(EDGE_AFTER));
  assert.equal(digestOf(EDGE_BEFORE), digestOf(EDGE_AFTER));
});

test('meaning the formatter keeps stays in the digest: hard breaks, start numbers, code-span spacing, URLs', () => {
  const changes = {
    'hard break removed': EDGE_AFTER.replace('a hard break  \n', 'a hard break\n'),
    'start number': EDGE_AFTER.replace('7. seventh', '1. seventh'),
    'code-span spacing': EDGE_AFTER.replace('`a  b`', '`a b`'),
    'URL underscore': EDGE_AFTER.replace('https://x.y/_d_', 'https://x.y/*d*'),
    'autolink underscore': EDGE_AFTER.replace('<https://e.f/_g_>', '<https://e.f/*g*>'),
    'link destination underscore': EDGE_AFTER.replace('docs/x_y_.md', 'docs/x*y*.md'),
    'code-span underscore': EDGE_AFTER.replace('`a  b`', '`_a  b_`'),
  };
  const base = digestOf(EDGE_AFTER);
  for (const [label, changed] of Object.entries(changes)) {
    assert.notEqual(changed, EDGE_AFTER, label);
    assert.notEqual(digestOf(changed), base, label);
  }
  // Both hard-break spellings are one hard break.
  assert.equal(
    digestOf('Line one  \nline two'),
    digestOf('Line one\\\nline two'),
    'two trailing spaces and a backslash are the same hard break',
  );
  assert.notEqual(digestOf('Line one  \nline two'), digestOf('Line one\nline two'));
});

// ---------------------------------------------------------------------------------------------
// Edited comments after an approval, account classes

test('forge: an edited comment by the approval author after the approval blocks it, since the edit may have removed a withdrawal', async () => {
  const later = { id: 5, author: human('alice'), createdAt: T2, edited: true, editedAt: T2 };
  const blocked = await decide(
    evidenceOf({ comments: [approvalComment()], editedComments: [later] }),
  );
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.blocker, 'approval-withdrawal-unverifiable');

  const unstated = await decide(
    evidenceOf({ comments: [approvalComment()], editedComments: [{ ...later, edited: null }] }),
  );
  assert.equal(
    unstated.blocker,
    'approval-withdrawal-unverifiable',
    'no edit evidence fails closed',
  );

  const earlier = await decide(
    evidenceOf({
      comments: [approvalComment()],
      editedComments: [{ ...later, createdAt: T0, editedAt: T0 }],
    }),
  );
  assert.equal(earlier.state, 'approved', 'an edit before the approval cannot hide a withdrawal');

  const rewritten = await decide(
    evidenceOf({
      comments: [approvalComment()],
      editedComments: [{ ...later, createdAt: T0, editedAt: T2 }],
    }),
  );
  assert.equal(
    rewritten.blocker,
    'approval-withdrawal-unverifiable',
    'a comment written before the approval but edited after it may be a withdrawal now',
  );

  const noEditTime = await decide(
    evidenceOf({
      comments: [approvalComment()],
      editedComments: [{ ...later, createdAt: T0, editedAt: null }],
    }),
  );
  assert.equal(
    noEditTime.blocker,
    'approval-withdrawal-unverifiable',
    'an unknown edit time fails closed',
  );

  const editedWithdrawal = await decide(
    evidenceOf({
      comments: [
        approvalComment(),
        {
          id: 6,
          author: human('alice'),
          command: { action: 'withdraw', digest: DIGEST },
          createdAt: T0,
          updatedAt: T2,
          edited: true,
          editedAt: T2,
          authorWriteAccess: true,
        },
      ],
    }),
  );
  assert.equal(
    editedWithdrawal.state,
    'absent',
    'a comment edited into a withdrawal counts from its edit',
  );
  assert.equal(editedWithdrawal.blocker, 'approval-withdrawn');

  const other = await decide(
    evidenceOf({
      comments: [approvalComment()],
      editedComments: [{ ...later, author: human('bob') }],
    }),
  );
  assert.equal(other.state, 'approved', 'only the approval author can withdraw it');
});

test('forgejo: an edited comment by the runner login after its self-confirmation blocks it', async () => {
  const decision = await decide(
    forgejoEvidence({
      comments: [approvalComment({ author: forgejoAuthor('alice') })],
      editedComments: [{ id: 6, author: forgejoAuthor('Alice'), createdAt: T2, edited: true }],
    }),
  );
  assert.equal(decision.state, 'blocked');
  assert.equal(decision.blocker, 'approval-withdrawal-unverifiable');
});

test('forge: a stated non-human account class is invalid, only a missing class is missing evidence', async () => {
  const mannequin = await decide(
    evidenceOf({
      comments: [approvalComment({ author: { isBot: null, authorType: 'not-human' } })],
    }),
  );
  assert.equal(mannequin.state, 'invalid');
  assert.equal(mannequin.blocker, 'approver-not-human');
  const unknown = await decide(
    evidenceOf({
      comments: [
        approvalComment({ author: { login: 'alice', isBot: null, authorType: 'unknown' } }),
      ],
    }),
  );
  assert.equal(unknown.state, 'blocked');
  assert.equal(unknown.blocker, 'forge-evidence-missing');
});

test('verify: a deleted account or a mannequin never approves', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [
    ghComment(1, 'old', approveBody(DIGEST, world.first), {
      author: { __typename: 'Mannequin', login: 'old' },
    }),
    ghComment(2, 'ghost', approveBody(DIGEST, world.first), { author: null }),
  ];
  world.forge.permissions.old = 'admin';
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'invalid');
  assert.equal(data.blocker, 'approver-not-human');
});

// ---------------------------------------------------------------------------------------------
// Receipt and forge together, bounds, lazy fetch, remotes, runtime root

test('squash receipt: requires local confirmation and a readable matching pull request at the exact head', async (t) => {
  const world = createWorld(t);
  const archive = `${PLAN_DIR}/archive/${ARTIFACT_ID}.md`;
  mkdirSync(join(world.repo, PLAN_DIR, 'archive'));
  await world.confirm();
  world.git('mv', PLAN_FILE, archive);
  world.git('commit', '-m', 'archive approved plan');
  const commit = world.git('rev-parse', 'HEAD');
  world.forge.commits.push(commit);
  const verify = () =>
    verifySquashPlanReceipt(
      world.input({ file: archive, commit, pullRequest: 9 }),
      { planPath: PLAN_FILE, digest: DIGEST, remoteUrl: REMOTE_URL, target: 'main' },
      world.deps(),
    );
  assert.deepEqual(await verify(), { approved: true, source: 'receipt', pullRequest: 9 });

  // The head still appears in the commit list when a newer commit is pushed.
  world.forge.head = 'f'.repeat(40);
  assert.equal((await verify()).blocker, 'pull-request-identity-unproven');
  delete world.forge.head;

  world.forge.base = 'different-target';
  assert.equal((await verify()).blocker, 'pull-request-identity-unproven');
  delete world.forge.base;

  world.forge.marker = `${PLAN_DIR}/2026-12-08-other-plan.md`;
  assert.equal((await verify()).blocker, 'pull-request-identity-unproven');
  world.forge.marker = null;
  assert.deepEqual(await verify(), { approved: true, source: 'receipt', pullRequest: 9 });
  world.forge.marker = PLAN_FILE;
  world.forge.sameRepository = false;
  assert.equal((await verify()).blocker, 'pull-request-identity-unproven');
  world.forge.sameRepository = true;

  world.forge.graphqlFails = true;
  assert.equal((await verify()).blocker, 'forge-read-failed');
  world.forge.graphqlFails = false;
  const later = '2026-12-10T13:00:00Z';
  world.forge.comments = [
    ghComment(7, 'alice', `withdraw-intent ${DIGEST}`, { createdAt: later, updatedAt: later }),
  ];
  assert.equal((await verify()).blocker, 'approval-withdrawn');

  rmSync(world.receiptFile);
  world.forge.comments = [ghComment(8, 'alice', approveBody(DIGEST, world.first))];
  assert.equal((await verify()).blocker, 'receipt-required');
});

// Invariant: only the offer of a new confirmation lists a withdrawal by a deleted account; the squash
// check and a receipt never pass beside one.
test('squash confirmation: a withdrawal by a deleted account is listed only for the offer', async (t) => {
  const world = createWorld(t);
  const archive = `${PLAN_DIR}/archive/${ARTIFACT_ID}.md`;
  mkdirSync(join(world.repo, PLAN_DIR, 'archive'));
  await world.confirm();
  world.git('mv', PLAN_FILE, archive);
  world.git('commit', '-m', 'archive approved plan');
  const commit = world.git('rev-parse', 'HEAD');
  world.forge.commits.push(commit);
  const verify = (confirmation) =>
    verifySquashPlanReceipt(
      world.input({ file: archive, commit, pullRequest: 9 }),
      {
        planPath: PLAN_FILE,
        digest: DIGEST,
        remoteUrl: REMOTE_URL,
        target: 'main',
        ...(confirmation === undefined
          ? {}
          : { confirmation: { digest: DIGEST, ...confirmation } }),
      },
      world.deps(),
    );
  const time = '2026-12-10T13:00:00Z';
  const withdraw = (login, extra = {}) =>
    ghComment(7, login, `withdraw-intent ${DIGEST}`, {
      createdAt: time,
      updatedAt: time,
      ...extra,
    });
  const offer = { state: 'absent', listWithdrawals: true };
  const stored = { state: 'approved', time: '2026-12-10T12:00:00Z', listWithdrawals: false };

  world.forge.comments = [withdraw('ghost', { author: null })];
  const listed = await verify(offer);
  assert.equal(listed.blocker, 'confirmation-required');
  assert.deepEqual(
    listed.withdrawals.map(({ author, time: at }) => [author, Date.parse(at)]),
    [[null, Date.parse(time)]],
  );
  for (const confirmation of [stored, undefined]) {
    const checked = await verify(confirmation);
    assert.equal(checked.blocker, 'forge-evidence-missing');
    assert.equal(checked.withdrawals, undefined);
  }

  // Any other author that cannot be established still blocks the offer.
  world.forge.comments = [withdraw('dave', { author: { login: 'dave' } })];
  world.forge.permissions.dave = 'write';
  assert.equal((await verify(offer)).blocker, 'forge-evidence-missing');
  world.forge.comments = [withdraw('carol')];
  assert.equal((await verify(offer)).blocker, 'approver-permission-unavailable');
});

test('verify: a withdrawal on the pull request revokes an approved receipt; an older or unauthorized one does not', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  const withdraw = (login, createdAt) =>
    ghComment(7, login, `withdraw-intent ${DIGEST}`, { createdAt, updatedAt: createdAt });

  world.forge.comments = [withdraw('alice', '2026-12-10T13:00:00Z')];
  const revoked = await world.verify({ pullRequest: 9 });
  assert.equal(revoked.state, 'absent');
  assert.equal(revoked.blocker, 'approval-withdrawn');

  world.forge.comments = [withdraw('alice', '2026-12-10T08:00:00Z')];
  const older = await world.verify({ pullRequest: 9 });
  assert.equal(older.state, 'approved');
  assert.equal(older.source, 'receipt');

  world.forge.comments = [withdraw('mallory', '2026-12-10T13:00:00Z')];
  world.forge.permissions.mallory = 'read';
  const unauthorized = await world.verify({ pullRequest: 9 });
  assert.equal(unauthorized.state, 'approved', 'a withdrawal needs current write permission');

  // Without a pull request, and in hidden mode, the receipt stands alone.
  world.forge.comments = [withdraw('alice', '2026-12-10T13:00:00Z')];
  assert.equal((await world.verify()).state, 'approved');
  assert.equal(world.calls.filter(isFetch).length, 0, 'no candidate ever needed a commit');
});

test('person receipt: only a receipt of exactly this view counts, and no forge is read', async (t) => {
  const world = createWorld(t);
  const read = (expected, overrides = {}) =>
    readPersonReceipt(
      { cwd: world.repo, artifactDir: PLAN_DIR, file: PLAN_FILE, ...overrides },
      expected,
      world.deps(),
    );
  assert.deepEqual(await read(), { state: 'absent', blocker: 'receipt-required' });
  await world.confirm();
  const approved = {
    state: 'approved',
    repository: 'github.com/acme/widgets',
    digest: DIGEST,
    time: '2026-12-10T12:00:00.000Z',
  };
  assert.deepEqual(await read(), approved);
  assert.deepEqual(await read({ digest: DIGEST }, { commit: world.first }), approved);
  assert.deepEqual(await read({ digest: '0'.repeat(64) }), {
    state: 'stale',
    blocker: 'approval-digest-mismatch',
  });
  const changed = world.commit(VIEW.replace('**Intent:**', '**Intent:** Really:'));
  assert.deepEqual(await read({}, { commit: changed }), {
    state: 'stale',
    blocker: 'receipt-stale',
  });
  assert.deepEqual(await read({}, { commit: world.first }), approved);
  assert.equal((await read({}, { commit: 'f'.repeat(40) })).state, 'blocked');
  writeFileSync(world.receiptFile, '{');
  assert.notEqual((await read({}, { commit: world.first })).state, 'approved');
  assert.equal(world.ghCalls().length, 0);
});

test('plan withdrawals: author, edit and permission rules decide without a plan marker', async (t) => {
  const world = createWorld(t);
  world.forge.marker = null;
  const repository = 'github.com/acme/widgets';
  const read = (overrides = {}) =>
    readPlanWithdrawals(
      { cwd: world.repo, pullRequest: 9, repository, remoteUrl: REMOTE_URL, ...overrides },
      world.deps(),
    );
  const revocation = async (comments, time = '2026-12-10T12:00:00.900Z') => {
    world.forge.comments = comments;
    const result = await read();
    assert.equal(result.blocker, null, JSON.stringify(result));
    return result.revocation({ digest: DIGEST, time });
  };
  const comment = (login, body, createdAt = '2026-12-10T13:00:00Z', overrides = {}) =>
    ghComment(7, login, body, { createdAt, updatedAt: createdAt, ...overrides });
  const withdraw = `withdraw-intent ${DIGEST}`;
  assert.equal(await revocation([]), null);
  assert.equal(await revocation([comment('alice', withdraw)]), 'withdrawn');
  // The forge states whole seconds: the receipt's own second counts as later.
  assert.equal(await revocation([comment('alice', withdraw, '2026-12-10T12:00:00Z')]), 'withdrawn');
  assert.equal(await revocation([comment('alice', withdraw, '2026-12-10T11:59:59Z')]), null);
  assert.equal(await revocation([comment('alice', `withdraw-intent ${'0'.repeat(64)}`)]), null);
  assert.equal(await revocation([comment('alice', 'Fine.')]), null);
  const edited = { lastEditedAt: '2026-12-10T14:00:00Z', includesCreatedEdit: true };
  assert.equal(
    await revocation([comment('alice', 'Fine.', undefined, edited)]),
    'approval-withdrawal-unverifiable',
  );
  world.forge.permissions.mallory = 'read';
  assert.equal(await revocation([comment('mallory', withdraw)]), null);
  assert.equal(await revocation([comment('stranger', withdraw)]), 'forge-read-failed');
  assert.equal(
    await revocation([comment('alice', withdraw, undefined, { author: null })]),
    'forge-read-failed',
  );

  assert.equal(
    (await read({ repository: 'github.com/acme/other' })).blocker,
    'pull-request-identity-unproven',
  );
  world.forge.sameRepository = false;
  assert.equal((await read()).blocker, 'pull-request-identity-unproven');
  world.forge.sameRepository = true;
  world.forge.graphqlFails = true;
  assert.equal((await read()).blocker, 'forge-read-failed');
});

test('a listed withdrawal revokes a receipt that is not newer, unless its author is unknown', () => {
  const time = '2026-12-10T12:00:00.900Z';
  const listed = (author, at) => [{ author, time: at }];
  assert.equal(receiptRevokedBy([], time), false);
  assert.equal(receiptRevokedBy(listed('alice', '2026-12-10T13:00:00.000Z'), time), true);
  assert.equal(receiptRevokedBy(listed('alice', '2026-12-10T12:00:00.000Z'), time), true);
  assert.equal(receiptRevokedBy(listed('alice', '2026-12-10T11:59:59.000Z'), time), false);
  assert.equal(receiptRevokedBy(listed(null, '2026-12-10T13:00:00.000Z'), time), false);
});

test('verify: with a pull request an approved receipt never stands in for an unread forge', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  world.forge.graphqlFails = true;
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'blocked');
  assert.equal(data.blocker, 'forge-read-failed');
});

test('verify: an evidence read past its author bound is blocked with its own blocker', async (t) => {
  const world = createWorld(t);
  const many = Array.from({ length: 21 }, (_, index) => `user${index}`);
  world.forge.comments = many.map((login, index) =>
    ghComment(index + 1, login, approveBody(DIGEST, world.first)),
  );
  for (const login of many) world.forge.permissions[login] = 'write';
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'blocked');
  assert.equal(data.blocker, 'forge-evidence-bound-exceeded');
});

test('verify: the pull request head is fetched only when a candidate that passed every other check needs a commit', async (t) => {
  const world = createWorld(t);
  await world.verify({ pullRequest: 9 });
  assert.equal(world.calls.filter(isFetch).length, 0, 'no candidate');

  world.forge.sameRepository = false;
  world.forge.comments = [ghComment(1, 'alice', approveBody(DIGEST, world.first))];
  const untrusted = await world.verify({ pullRequest: 9 });
  assert.equal(untrusted.blocker, 'pull-request-untrusted');
  assert.equal(world.calls.filter(isFetch).length, 0, 'an untrusted pull request');

  world.forge.sameRepository = true;
  world.forge.comments = [
    ghComment(1, 'alice', approveBody(DIGEST, world.first)),
    ghComment(2, 'alice', approveBody(DIGEST, world.first)),
  ];
  assert.equal((await world.verify({ pullRequest: 9 })).state, 'approved');
  assert.equal(world.calls.filter(isFetch).length, 1, 'fetched once for two candidates');
});

test('verify and view: the named remote is read, and a non-GitHub host resolves without a provider guess', async (t) => {
  const world = createWorld(t);
  world.git('remote', 'add', 'upstream', 'https://github.com/acme/other.git');
  const data = await world.verify({ pullRequest: 9, remote: 'upstream' });
  assert.equal(data.repository, 'github.com/acme/other');
  const graphql = world.ghCalls().filter((call) => call.args.includes('graphql'));
  assert.ok(graphql.length > 0);
  assert.ok(
    graphql.every((call) => JSON.stringify(JSON.parse(call.stdin).variables).includes('other')),
    'the evidence is read from the named remote',
  );

  world.git('remote', 'set-url', 'origin', 'https://code.example.org/acme/widgets.git');
  const view = await world.run('view');
  assert.equal(view.ok, true, JSON.stringify(view.error));
  assert.equal(view.data.repository, 'code.example.org/acme/widgets');
});

test('verify: a linked worktree without runtimeRoot leaves the receipt unavailable instead of failing', async (t) => {
  const world = createWorld(t);
  const linked = join(world.repo, '..', 'linked');
  world.git('worktree', 'add', '--quiet', '-b', 'linked', linked);
  const envelope = await executeOperation(
    'verify',
    world.input({ cwd: realpathSync(linked) }),
    world.deps(),
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(envelope.data.state, 'absent');
  assert.equal(envelope.data.blocker, 'receipt-unavailable');
});

// ---------------------------------------------------------------------------------------------
// Reserved characters, setext headings, receipt withdrawals that cannot be attributed, foreign
// pull requests

test('a view carrying the reserved private-use characters is refused, so no placeholder can be injected', () => {
  const injected = 'Use `rm -rf` then \uE0000\uE001 now';
  assert.throws(() => canonicalViewText(injected), { code: 'INVALID_CONTENT' });
  assert.throws(() => digestOf(injected), { code: 'INVALID_CONTENT' });
  assert.throws(() => canonicalViewText('stray \uE001'), { code: 'INVALID_CONTENT' });
  // The would-be collision partner keeps its own, ordinary digest.
  assert.match(digestOf('Use `rm -rf` then `rm -rf` now'), /^[0-9a-f]{64}$/);
  const view = approvalViewFromText(planText(injected), { kind: 'plan' });
  assert.equal(view.offer, 'blocked');
  assert.equal(view.blocker, 'approval-view-invalid-character');
  assert.equal(view.digest, null);
});

test('a setext heading is a heading, never the paragraph text its underline would read as', () => {
  assert.notEqual(digestOf('x\n---'), digestOf('x ---'));
  assert.notEqual(digestOf('x\n==='), digestOf('x ==='));
  assert.notEqual(digestOf('x\n==='), digestOf('x\n---'), 'the level is meaning');
  assert.equal(digestOf('x\n==='), digestOf('# x'));
  assert.equal(digestOf('x\n---'), digestOf('## x'));
  assert.equal(canonicalViewText('Setext heading\n==='), '# Setext heading');
});

test('verify: a withdrawal of the current digest whose author cannot be established blocks an approved receipt', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  const after = '2026-12-10T13:00:00Z';
  world.forge.comments = [
    ghComment(7, 'carol', `withdraw-intent ${DIGEST}`, { createdAt: after, updatedAt: after }),
  ];
  const unreadable = await world.verify({ pullRequest: 9 });
  assert.equal(unreadable.state, 'blocked');
  assert.equal(unreadable.blocker, 'approver-permission-unavailable');

  world.forge.comments = [
    ghComment(7, 'dave', `withdraw-intent ${DIGEST}`, {
      createdAt: after,
      updatedAt: after,
      author: { login: 'dave' },
    }),
  ];
  world.forge.permissions.dave = 'write';
  const unknown = await world.verify({ pullRequest: 9 });
  assert.equal(unknown.state, 'blocked');
  assert.equal(unknown.blocker, 'forge-evidence-missing');
});

test("verify: a receipt never approves beside a pull request that is not this plan's", async (t) => {
  const world = createWorld(t);
  await world.confirm();
  world.forge.marker = `${PLAN_DIR}/2026-12-08-other-plan.md`;
  const data = await world.verify({ pullRequest: 9 });
  assert.equal(data.state, 'invalid');
  assert.equal(data.blocker, 'pull-request-not-plan');
});

test('forge: an untrusted pull request is invalid, one whose author permission cannot be read is blocked', async () => {
  const untrusted = await decide(
    evidenceOf({ trusted: false, reason: 'not-same-repository', comments: [approvalComment()] }),
  );
  assert.equal(untrusted.state, 'invalid');
  assert.equal(untrusted.blocker, 'pull-request-untrusted');
  const unreadable = await decide(
    evidenceOf({
      trusted: false,
      reason: 'author-permission-unavailable',
      comments: [approvalComment()],
    }),
  );
  assert.equal(unreadable.state, 'blocked');
  assert.equal(unreadable.blocker, 'pull-request-trust-unavailable');
});

test('verify: an approved receipt never wins beside an untrusted pull request or one whose trust cannot be read', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  world.forge.sameRepository = false;
  const fork = await world.verify({ pullRequest: 9 });
  assert.equal(fork.state, 'invalid');
  assert.equal(fork.blocker, 'pull-request-untrusted');

  world.forge.sameRepository = true;
  delete world.forge.permissions.alice;
  const unreadable = await world.verify({ pullRequest: 9 });
  assert.equal(unreadable.state, 'blocked');
  assert.equal(unreadable.blocker, 'pull-request-trust-unavailable');
});

// --- verify with `commit`: the view digest of committed objects --------------------------------

test('verify with commit: the view is read from the commit, never from the working tree', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  // An uncommitted edit of the view changes the working tree only.
  writeFileSync(world.planPath, planText(VIEW.replace('R-2', 'R-3')));
  assert.equal((await world.verify()).state, 'stale');
  const atCommit = await world.verify({ commit: world.first });
  assert.equal(atCommit.state, 'approved');
  assert.equal(atCommit.digest, DIGEST);
  assert.equal(atCommit.commit, world.first, 'the verified commit is echoed for the push binding');
  assert.equal(world.ghCalls().length, 0);
});

test('verify with commit: the archive path at a delivery head verifies after the working copy is gone', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  mkdirSync(join(world.repo, PLAN_DIR, 'archive'), { recursive: true });
  const archived = `${PLAN_DIR}/archive/${ARTIFACT_ID}.md`;
  world.git('mv', PLAN_FILE, archived);
  world.git('commit', '--quiet', '-m', 'docs: archive plan');
  const head = world.git('rev-parse', 'HEAD');
  // The delivery worktree is withdrawn: the archived file is no longer in any working tree.
  rmSync(join(world.repo, archived));
  const data = await world.verify({ commit: head, file: archived });
  assert.equal(data.state, 'approved');
  assert.equal(data.artifactId, ARTIFACT_ID);
});

test('verify with commit: a delivery head whose merge changed the view is stale, not approved', async (t) => {
  const world = createWorld(t);
  await world.confirm();
  const merged = world.commit(VIEW.replace('R-2', 'R-3'), 'Merge base edit of the view');
  // The working tree is reset to the approved view; only the delivery head carries the change.
  writeFileSync(world.planPath, planText(VIEW));
  assert.equal((await world.verify()).state, 'approved');
  const atHead = await world.verify({ commit: merged });
  assert.equal(atHead.state, 'stale');
  assert.equal(atHead.digest, OTHER_DIGEST);
});

test('verify with commit: forge evidence still decides beside the committed view', async (t) => {
  const world = createWorld(t);
  world.forge.comments = [ghComment(101, 'alice', approveBody(DIGEST, world.first))];
  const data = await world.verify({ pullRequest: 9, commit: world.first });
  assert.equal(data.state, 'approved');
  assert.equal(data.source, 'approval-comment');
  assert.equal(data.commit, world.first);
});

test('verify with commit: hidden mode, a malformed or absent commit and a path outside the plan directory are refused', async (t) => {
  const world = createWorld(t);
  const hidden = await world.run('verify', { hiddenMode: true, commit: world.first });
  assert.equal(hidden.ok, false);
  assert.equal(hidden.error.code, 'INVALID_INPUT');
  assert.equal(hidden.error.details.field, 'commit');
  for (const commit of ['HEAD', world.first.slice(0, 12), world.first.toUpperCase(), 7]) {
    const malformed = await world.run('verify', { commit });
    assert.equal(malformed.error.code, 'INVALID_INPUT', String(commit));
  }
  const absent = await world.run('verify', { commit: 'f'.repeat(40) });
  assert.equal(absent.ok, false);
  assert.equal(absent.error.code, 'COMMIT_NOT_FOUND');
  assert.equal(absent.error.details.reason, 'commit-absent');
  const noFile = await world.run('verify', {
    commit: world.first,
    file: `${PLAN_DIR}/2026-12-08-nothing.md`,
  });
  assert.equal(noFile.error.code, 'NOT_FOUND');
  assert.equal(noFile.error.details.reason, 'file-absent-at-commit');
  for (const file of ['../escape.md', '/etc/passwd', `${PLAN_DIR}/../x.md`, 'README.md']) {
    const refused = await world.run('verify', { commit: world.first, file });
    assert.equal(refused.error.code, 'UNSAFE_PATH', file);
  }
  assert.equal(world.ghCalls().length, 0);
});

// ---------------------------------------------------------------------------------------------
// Concept approval: receipt only, always bound to the local repository ID

const CONCEPT_ID = '2026-12-08-demo-concept';
const CONCEPT_DIR = 'docs/concept';
const CONCEPT_FILE = `${CONCEPT_DIR}/${CONCEPT_ID}.md`;
const HIDDEN_CONCEPT_DIR = '.effective-flow/concept';
const CONCEPT_VIEW = [
  '- **Outcome.** A person approves a concept from its short view.',
  '- **Boundaries.** No forge confirmation for concepts.',
  '- **Decisions.** The receipt binds the local repository ID.',
  '- **Risks.** An immature draft can be approved.',
  '- **Checks.** Foundation verifies the receipt and `Elaborated` separately.',
].join('\n');

function conceptText(
  view = CONCEPT_VIEW,
  { status = 'Draft', body = 'The long concept body.' } = {},
) {
  return [
    '# Demo concept',
    '',
    `**Concept status:** ${status}`,
    '**Source:** effective-flow concept',
    '',
    '## Approval view',
    '',
    view,
    '',
    '## Problem and motivation',
    '',
    body,
    '',
  ].join('\n');
}

// A fresh repository without any remote holding one uncommitted concept, the greenfield case
// foundation starts from. Every process is real; `gh` calls are recorded so a test can show that
// no forge is ever read for a concept.
function createConceptWorld(t, { view = CONCEPT_VIEW, status = 'Draft' } = {}) {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-concept-approval-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const repo = join(container, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '.effective-flow/\n');
  mkdirSync(join(repo, CONCEPT_DIR), { recursive: true });
  const conceptPath = join(repo, CONCEPT_FILE);
  writeFileSync(conceptPath, conceptText(view, { status }));
  const real = createProcessRunner();
  const world = { container, repo, conceptPath, calls: [] };
  world.runner = async (call) => {
    world.calls.push(call);
    return real(call);
  };
  world.ghCalls = () => world.calls.filter((call) => call.executable === 'gh');
  world.deps = () => ({ runner: world.runner, now: () => Date.parse('2026-12-13T12:00:00Z') });
  world.input = (overrides = {}) => ({
    cwd: repo,
    kind: 'concept',
    artifactDir: CONCEPT_DIR,
    file: CONCEPT_FILE,
    ...overrides,
  });
  world.run = (operation, overrides = {}) =>
    executeOperation(operation, world.input(overrides), world.deps());
  world.ok = async (operation, overrides = {}) => {
    const envelope = await world.run(operation, overrides);
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope.data;
  };
  // The real pair: the digest `view` returned is the one the person confirmed.
  world.approve = async (overrides = {}) => {
    const viewed = await world.ok('view', overrides);
    assert.equal(viewed.offer, 'ready');
    return world.ok('receipt-write', {
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: viewed.digest,
      ...overrides,
    });
  };
  world.receiptFile = join(repo, '.effective-flow', 'plan-approvals', `concept-${CONCEPT_ID}.json`);
  return world;
}

test('concept: a ready view and an over-budget or missing view report their offer state', async (t) => {
  const world = createConceptWorld(t);
  const ready = await world.ok('view');
  assert.equal(ready.kind, 'concept');
  assert.equal(ready.offer, 'ready');
  assert.equal(ready.digest, approvalDigest({ kind: 'concept', view: CONCEPT_VIEW }));
  const over = Array.from({ length: 41 }, (_, index) => `- Point ${index + 1}`).join('\n');
  writeFileSync(world.conceptPath, conceptText(over));
  const blocked = await world.ok('view');
  assert.equal(blocked.offer, 'blocked');
  assert.equal(blocked.blocker, 'approval-view-over-budget');
  writeFileSync(
    world.conceptPath,
    '# Demo concept\n\n**Concept status:** Draft\n\n## Problem\n\nX.\n',
  );
  const missing = await world.ok('view');
  assert.equal(missing.blocker, 'approval-view-missing');
  assert.equal((await world.ok('verify')).blocker, 'approval-view-missing');
});

test('concept: view, receipt-write and verify approve in a fresh repository without a remote', async (t) => {
  // Invariant: a concept binds the local repository ID, so the greenfield case of foundation, a
  // repository without `origin`, can approve, and the status marker plays no part in the decision.
  const world = createConceptWorld(t, { status: 'Draft' });
  const before = readFileSync(world.conceptPath, 'utf8');
  const absent = await world.ok('verify');
  assert.equal(absent.state, 'absent');
  assert.match(absent.repository, /^local:[0-9a-f]{32}$/);
  const written = await world.approve();
  assert.equal(written.written, true);
  assert.equal(written.receipt, `.effective-flow/plan-approvals/concept-${CONCEPT_ID}.json`);
  assert.equal(JSON.parse(readFileSync(world.receiptFile, 'utf8')).kind, 'concept');
  const approved = await world.ok('verify');
  assert.equal(approved.state, 'approved', 'a Draft concept with a valid receipt is approved');
  assert.equal(approved.source, 'receipt');
  assert.equal(approved.repository, absent.repository);
  assert.equal(readFileSync(world.conceptPath, 'utf8'), before, 'nothing enters the concept');
  assert.equal(world.ghCalls().length, 0, 'a concept never reads a forge');
});

test('concept: an Elaborated concept without a receipt is absent', async (t) => {
  const world = createConceptWorld(t, { status: 'Elaborated' });
  const decision = await world.ok('verify');
  assert.equal(decision.state, 'absent');
  assert.match(readFileSync(world.conceptPath, 'utf8'), /\*\*Concept status:\*\* Elaborated/);
});

test('concept: adding a remote after approval keeps the receipt approved', async (t) => {
  const world = createConceptWorld(t);
  const written = await world.approve();
  git(world.repo, 'remote', 'add', 'origin', REMOTE_URL);
  const decision = await world.ok('verify');
  assert.equal(decision.state, 'approved');
  assert.equal(decision.repository, written.repository);
  assert.equal((await world.ok('view')).repository, written.repository);
});

test('concept: a view change makes the receipt stale, a change outside the view keeps it', async (t) => {
  const world = createConceptWorld(t);
  await world.approve();
  writeFileSync(world.conceptPath, conceptText(CONCEPT_VIEW, { body: 'A deepened body.' }));
  assert.equal((await world.ok('verify')).state, 'approved');
  writeFileSync(world.conceptPath, conceptText(CONCEPT_VIEW, { status: 'Elaborated' }));
  assert.equal((await world.ok('verify')).state, 'approved', 'a status change is outside the view');
  writeFileSync(world.conceptPath, conceptText(CONCEPT_VIEW.replace('local', 'shared')));
  const stale = await world.ok('verify');
  assert.equal(stale.state, 'stale');
  assert.equal(stale.source, 'receipt');
});

test('concept: a linked worktree of the repository has the same local ID and reads the receipt', async (t) => {
  const world = createConceptWorld(t);
  git(world.repo, 'add', CONCEPT_FILE);
  git(world.repo, 'commit', '--quiet', '-m', 'docs: concept');
  const written = await world.approve();
  const linked = join(world.container, 'linked');
  git(world.repo, 'worktree', 'add', '--quiet', '-b', 'linked', linked);
  const cwd = realpathSync(linked);
  assert.equal((await world.ok('view', { cwd })).repository, written.repository);
  const decision = await world.ok('verify', { cwd, runtimeRoot: world.repo });
  assert.equal(decision.state, 'approved');
});

test('concept: verify refuses a pullRequest in standard and hidden mode, receipt-write refuses the key', async (t) => {
  // Invariant: a concept is confirmed only through the local receipt; there is no concept PR marker.
  const world = createConceptWorld(t);
  for (const overrides of [{ pullRequest: 9 }, { pullRequest: 9, hiddenMode: true }]) {
    const refused = await world.run('verify', overrides);
    assert.equal(refused.ok, false, JSON.stringify(overrides));
    assert.equal(refused.error.code, 'INVALID_INPUT');
    assert.equal(refused.error.details.field, 'pullRequest');
  }
  const viewed = await world.ok('view');
  const write = await world.run('receipt-write', {
    runState: 'interactive',
    invocation: 'top-level',
    confirmedDigest: viewed.digest,
    pullRequest: 9,
  });
  assert.equal(write.error.code, 'INVALID_INPUT');
  assert.equal(existsSync(world.receiptFile), false);
  assert.equal(world.ghCalls().length, 0);
});

test('concept: hidden mode binds the same local ID, so a later hidden or standard session verifies', async (t) => {
  const world = createConceptWorld(t);
  mkdirSync(join(world.repo, HIDDEN_CONCEPT_DIR), { recursive: true });
  // In hidden mode `cwd` is the runtime state root and the concept lives under runtime state.
  const hidden = {
    hiddenMode: true,
    artifactDir: HIDDEN_CONCEPT_DIR,
    file: `${HIDDEN_CONCEPT_DIR}/${CONCEPT_ID}.md`,
  };
  writeFileSync(join(world.repo, hidden.file), conceptText());
  assert.equal((await world.ok('verify', hidden)).state, 'absent');
  const written = await world.approve(hidden);
  assert.match(written.repository, /^local:[0-9a-f]{32}$/);
  assert.equal((await world.ok('verify', hidden)).state, 'approved');
  // Invariant (cross-mode, deliberate): the receipt is keyed by repository identity, concept ID and
  // view digest, never by mode. The standard-mode concept file carries the same ID and the same view,
  // so it verifies `approved` off the receipt written in hidden mode, without its own approval.
  assert.equal((await world.ok('verify')).state, 'approved');
  assert.equal((await world.ok('verify', { hiddenMode: false })).repository, written.repository);
});

test('concept: a directory outside a Git repository keeps REPOSITORY_UNRESOLVED; a plan there still needs its remote', async (t) => {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-concept-nogit-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  mkdirSync(join(container, CONCEPT_DIR), { recursive: true });
  writeFileSync(join(container, CONCEPT_FILE), conceptText());
  const deps = { runner: createProcessRunner() };
  const outside = await executeOperation(
    'view',
    { cwd: container, kind: 'concept', artifactDir: CONCEPT_DIR, file: CONCEPT_FILE },
    deps,
  );
  assert.equal(outside.ok, false);
  assert.equal(outside.error.code, 'REPOSITORY_UNRESOLVED');

  // Plan identity is unchanged: a plan in a repository without a remote still fails to resolve.
  const world = createConceptWorld(t);
  mkdirSync(join(world.repo, PLAN_DIR), { recursive: true });
  writeFileSync(join(world.repo, PLAN_FILE), planText());
  const plan = await executeOperation(
    'view',
    { cwd: world.repo, kind: 'plan', artifactDir: PLAN_DIR, file: PLAN_FILE },
    world.deps(),
  );
  assert.equal(plan.error.code, 'REPOSITORY_UNRESOLVED');
});

test("concept: the 2.0 concept's approval view is offered within the 40-line budget", async (t) => {
  // Invariant: the readability fixture, the 2.0 concept's view at bf406222, stays approvable.
  const fixture = readFileSync(
    new URL('./fixtures/concept-approval/2-0-concept-approval-view.md', import.meta.url),
    'utf8',
  );
  const world = createConceptWorld(t);
  writeFileSync(
    world.conceptPath,
    `# Living system state\n\n**Concept status:** Elaborated\n\n${fixture}\n## Problem\n\nX.\n`,
  );
  const viewed = await world.ok('view');
  assert.equal(viewed.offer, 'ready');
  assert.ok(viewed.viewLines <= VIEW_LINE_BUDGET, `${viewed.viewLines} lines`);
});

// ---------------------------------------------------------------------------------------------
// Requirement deltas: payload v1, golden vectors, the offer precheck and the no-target-read paths

const SPEC_FIXTURES = fileURLToPath(
  new URL('./fixtures/capability-specs/english/', import.meta.url),
);
const BILLING = readFileSync(join(SPEC_FIXTURES, 'billing.md'), 'utf8');
const BASE_HASH = 'a'.repeat(64);

const MODIFY_LINES = [
  '## BILL-001: Invoice numbers are sequential',
  '',
  'Every issued invoice carries the next number of its series, with no gap.',
  '',
  '### Scenario: Two invoices in a row',
  '',
  '- WHEN an invoice is issued with number `2026-0041`',
  '- THEN the next invoice carries number `2026-0042`',
];

function deltaBlock(heading, fields, lines) {
  return [
    `### ${heading}`,
    '',
    ...fields.flatMap((field) => [field, '']),
    ...(lines ? ['```markdown', ...lines, '```', ''] : []),
  ];
}

function deltaPlanText({ deltas, base = 'origin/main', view = VIEW, body = 'Ship it.' }) {
  return [
    '# Demo plan',
    '',
    '**Plan status:** Not implemented',
    `**Base branch:** ${base}`,
    '',
    '## Approval view',
    '',
    view,
    '',
    ...(deltas === null ? [] : ['## Requirement deltas', '', ...deltas]),
    '## Requirement',
    '',
    body,
    '',
  ].join('\n');
}

// The canonical payload and digest of GOLDEN_PLAN, pinned as the oracle of `normative-payload/v1`.
const GOLDEN_V1_PAYLOAD =
  '{"members":{"deltas":[{"base":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","capability":null,"id":"BILL-001","operation":"modify","record":{"id":"BILL-001","name":"Invoice numbers are sequential","scenarios":[{"name":"Two invoices in a row","then":["the next invoice carries number `2026-0042`"],"when":["an invoice is issued with number `2026-0041`"]}],"serialization":"capability-requirement/v1","text":"Every issued invoice carries the next number of its series, with no gap."}}]},"version":"normative-payload/v1"}';
const GOLDEN_V1_DIGEST = 'b57f51f72c9d60aea1e96bfb1d9ad04ae39c3419dcdfc7a9c6e5fb07d01475bc';
const GOLDEN_DELTAS = deltaBlock('modify BILL-001', [`Base: ${BASE_HASH}`], MODIFY_LINES);
const GOLDEN_PLAN = deltaPlanText({ deltas: GOLDEN_DELTAS });
const hashOfRecord = (text, id) =>
  requirementHash(canonicalRecord(parseSpec(text).requirements.find((entry) => entry.id === id)));

// Invariant: the digest of a plan with deltas binds `normative-payload/v1`, the ordered
// `{operation, id, capability, base, record}` list; a change to this serialization or to a digest
// below is a new payload version, never an edit of v1.
test('golden vector: a plan with deltas binds normative-payload/v1 and its pinned digest', () => {
  const { payload, deltas, failures } = normativePayloadFromText(GOLDEN_PLAN);
  assert.deepEqual(failures, []);
  assert.equal(deltas.length, 1);
  assert.equal(payload.version, 'normative-payload/v1');
  assert.deepEqual(Object.keys(payload.members), ['deltas']);
  assert.deepEqual(Object.keys(payload.members.deltas[0]).sort(), [
    'base',
    'capability',
    'id',
    'operation',
    'record',
  ]);
  assert.equal(canonicalJson(payload), GOLDEN_V1_PAYLOAD);
  const view = approvalViewFromText(GOLDEN_PLAN, { kind: 'plan' });
  assert.equal(view.offer, 'ready');
  assert.equal(view.digest, GOLDEN_V1_DIGEST);
  assert.equal(view.digest, digestOf(VIEW, 'plan', payload));
  assert.notEqual(view.digest, DIGEST, 'the deltas change the digest of the same view');
  assert.deepEqual(
    view.requirementDeltas.map((entry) => [entry.operation, entry.id, entry.base, entry.name]),
    [['modify', 'BILL-001', BASE_HASH, 'Invoice numbers are sequential']],
  );
});

// Invariant: a plan without the section keeps the empty v0 payload, so every digest and approval of
// a delta-free plan is the one it had before requirement deltas existed.
test('golden vector: a delta-free plan keeps normative-payload/v0 and its existing digest', () => {
  const text = deltaPlanText({ deltas: null });
  const normative = normativePayloadFromText(text);
  assert.equal(normative.payload, EMPTY_NORMATIVE_PAYLOAD);
  assert.equal(normative.deltas, null);
  const view = approvalViewFromText(text, { kind: 'plan' });
  assert.equal(view.digest, '739571a874ea52687e2f6a06172a4ac676c954f2df33d76ef99a363e6e243ac6');
  assert.equal(view.requirementDeltas, undefined);
  assert.equal(approvalViewFromText(planText(), { kind: 'plan' }).digest, view.digest);
  assert.equal(
    approvalViewFromText(planText(VIEW, { heading: '## Approval view' }), { kind: 'concept' })
      .digest,
    'ebeba2ec73c0b11a0f343be57f3e9a13425cf2f53ebdac150fc856f9e03e645b',
  );
});

// Invariant: every normative member of a delta is bound; text outside the view and the deltas, and
// the layout of a record, are not.
test('the digest changes with a scenario, base, operation or order of a delta, never with unrelated text', () => {
  const digestFor = (deltas, options = {}) =>
    approvalViewFromText(deltaPlanText({ deltas, ...options }), { kind: 'plan' }).digest;
  const base = digestFor(GOLDEN_DELTAS);
  assert.equal(base, GOLDEN_V1_DIGEST);

  const edited = MODIFY_LINES.map((line) => line.replace('`2026-0042`', '`2026-0043`'));
  assert.notEqual(digestFor(deltaBlock('modify BILL-001', [`Base: ${BASE_HASH}`], edited)), base);
  const reworded = MODIFY_LINES.map((line) => line.replace('THEN the next', 'THEN the following'));
  assert.notEqual(digestFor(deltaBlock('modify BILL-001', [`Base: ${BASE_HASH}`], reworded)), base);
  assert.notEqual(
    digestFor(deltaBlock('modify BILL-001', [`Base: ${'b'.repeat(64)}`], MODIFY_LINES)),
    base,
  );
  assert.notEqual(
    digestFor(deltaBlock('rename BILL-001', [`Base: ${BASE_HASH}`], MODIFY_LINES)),
    base,
  );

  // Layout of the fenced record is not meaning: trailing blanks and extra blank lines keep the digest.
  const spaced = MODIFY_LINES.map((line) => (line === '' ? '' : `${line}  `));
  assert.equal(digestFor(deltaBlock('modify BILL-001', [`Base: ${BASE_HASH}`], spaced)), base);

  // Technical text outside the view and the deltas keeps the digest, a base-branch change too.
  assert.equal(digestFor(GOLDEN_DELTAS, { body: 'Another implementation note.' }), base);
  assert.equal(digestFor(GOLDEN_DELTAS, { base: 'origin/other' }), base);

  // Two deltas bind their order.
  const second = deltaBlock('remove BILL-002', [`Base: ${'c'.repeat(64)}`]);
  const first = digestFor([...GOLDEN_DELTAS, ...second]);
  assert.notEqual(first, base);
  assert.notEqual(digestFor([...second, ...GOLDEN_DELTAS]), first);
});

// Invariant: a deltas section that does not parse has no payload and therefore no digest, so no
// approval can bind it, and receipt-write and verify refuse it.
test('an unparseable deltas section yields no digest, requirement-deltas-invalid and its failures', async (t) => {
  const broken = deltaPlanText({
    deltas: [
      ...deltaBlock('modify BILL-001', [`Base: ${BASE_HASH}`], MODIFY_LINES),
      ...deltaBlock('modify BILL-001', [`Base: ${BASE_HASH}`], MODIFY_LINES),
    ],
  });
  const view = approvalViewFromText(broken, { kind: 'plan' });
  assert.equal(view.digest, null);
  assert.equal(view.offer, 'blocked');
  assert.equal(view.blocker, 'requirement-deltas-invalid');
  assert.deepEqual(
    view.deltaFailures.map((entry) => [entry.code, entry.id]),
    [['delta-repeated-id', 'BILL-001']],
  );
  assert.equal(view.viewText, null);

  const world = createWorld(t);
  writeFileSync(world.planPath, broken);
  const offered = (await world.run('view')).data;
  assert.equal(offered.offer, 'blocked');
  assert.equal(offered.blocker, 'requirement-deltas-invalid');
  assert.equal(offered.digest, null);
  assert.equal(offered.digestPrefix, null);
  assert.ok(Array.isArray(offered.preamble), 'deltaFailures subjects are quoted data');
  const written = await world.receiptWrite({ confirmedDigest: GOLDEN_V1_DIGEST });
  assert.equal(written.ok, false);
  assert.equal(written.error.code, 'APPROVAL_NOT_OFFERABLE');
  assert.equal(written.error.details.blocker, 'requirement-deltas-invalid');
  assert.equal(existsSync(world.receiptFile), false);
  const verified = await world.verify();
  assert.equal(verified.state, 'blocked');
  assert.equal(verified.blocker, 'requirement-deltas-invalid');
  assert.equal(world.calls.filter(isFetch).length, 0, 'a structural failure reads no target');
});

// A repository with the spec set of the target, its origin on the forge URL, and the target itself
// as a local bare repository that every `git fetch origin` is redirected to. The recording runner
// sees every call, so a test can count target reads.
function createDeltaWorld(t, { modifyBase } = {}) {
  const container = realpathSync(
    mkdtempSync(join(tmpdir(), 'effective-flow-plan-approval-deltas-')),
  );
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const repo = join(container, 'repo');
  mkdirSync(join(repo, 'docs/system/specs'), { recursive: true });
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'remote', 'add', 'origin', REMOTE_URL);
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '.effective-flow/\n');
  writeFileSync(join(repo, 'docs/system/specs/billing.md'), BILLING);
  writeFileSync(join(repo, 'docs/system/index.md'), '# Fixture\n\n## Glossary\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'docs: specs');
  const target = join(container, 'target.git');
  git(container, 'clone', '--quiet', '--bare', repo, target);
  const world = { repo, container, target, calls: [], fetchFails: false };
  const deltas = deltaBlock(
    'modify BILL-001',
    [`Base: ${modifyBase ?? hashOfRecord(BILLING, 'BILL-001')}`],
    MODIFY_LINES,
  );
  world.planPath = join(repo, PLAN_FILE);
  mkdirSync(join(repo, PLAN_DIR), { recursive: true });
  writeFileSync(world.planPath, deltaPlanText({ deltas }));
  const real = createProcessRunner();
  world.runner = async (call) => {
    world.calls.push(call);
    if (isFetch(call)) {
      if (world.fetchFails) return { status: 128, stdout: '', stderr: 'unreachable' };
      const args = call.args.map((arg) => (arg === 'origin' ? target : arg));
      return real({ ...call, args });
    }
    return real(call);
  };
  // The precheck is injected as the shipped `plan-approval.mjs` entry injects it.
  world.deps = () => ({
    runner: world.runner,
    precheckDeltas,
    now: () => Date.parse('2026-12-10T12:00:00Z'),
  });
  world.run = (operation, overrides = {}) =>
    executeOperation(
      operation,
      { cwd: repo, kind: 'plan', artifactDir: PLAN_DIR, file: PLAN_FILE, ...overrides },
      world.deps(),
    );
  // A second clone lands a change on the target after the plan was approved.
  world.moveTarget = (edit) => {
    const clone = join(container, `clone-${world.calls.length}`);
    git(container, 'clone', '--quiet', '--branch', 'main', target, clone);
    edit(clone);
    git(clone, 'commit', '--quiet', '-am', 'target moves');
    git(clone, 'push', '--quiet', 'origin', 'main');
  };
  world.targetCalls = () =>
    world.calls.filter(
      (call) =>
        call.executable === 'git' &&
        (isFetch(call) || call.args.some((arg) => String(arg).includes('refs/remotes/origin'))),
    );
  return world;
}

// Invariant: the approval offer prechecks the deltas against the fetched target, and a ready offer
// names the check it passed.
test('view: a plan whose Base matches the fetched target is offered, with its precheck recorded', async (t) => {
  const world = createDeltaWorld(t);
  const data = (await world.run('view')).data;
  assert.equal(data.offer, 'ready', JSON.stringify(data));
  assert.equal(data.blocker, null);
  assert.equal(data.preOffer.length, 1);
  assert.equal(data.preOffer[0].check, 'requirement-deltas');
  assert.equal(data.preOffer[0].passed, true);
  assert.deepEqual(data.preOffer[0].failures, []);
  assert.match(data.preOffer[0].oid, /^[0-9a-f]{40}$/);
  assert.equal(world.calls.filter(isFetch).length, 1);
  assert.ok(data.digest && data.digest !== DIGEST);
  // Delta names, capabilities and subjects are quoted data under the preamble.
  assert.match(data.preamble.join(' '), /requirementDeltas, deltaFailures, preOffer/);
  // A delta-free plan runs no precheck, fetches nothing and keeps its envelope shape.
  writeFileSync(world.planPath, deltaPlanText({ deltas: null }));
  const free = (await world.run('view')).data;
  assert.equal(free.offer, 'ready');
  assert.deepEqual(free.preOffer, []);
  assert.equal(free.preamble, undefined);
  assert.equal(world.calls.filter(isFetch).length, 1);
});

// Invariant: a delta approved against a target that has since moved is never offered; the offer
// states the failure code and the repair path, and no receipt is trusted for it.
test('view: a Base that differs from the fetched target blocks the offer with its code and repair path', async (t) => {
  const world = createDeltaWorld(t, { modifyBase: BASE_HASH });
  const data = (await world.run('view')).data;
  assert.equal(data.offer, 'blocked');
  assert.equal(data.blocker, 'delta-base-stale');
  assert.equal(data.preOffer[0].passed, false);
  assert.equal(data.preOffer[0].blocker, 'delta-base-stale');
  assert.equal(
    data.preOffer[0].repair,
    'rebase the delta on the current target and renew approval',
  );
  assert.deepEqual(
    data.preOffer[0].failures.map((entry) => [entry.code, entry.id]),
    [['delta-base-stale', 'BILL-001']],
  );
  assert.ok(data.digest, 'the digest is still computed for a blocked offer');

  // The target moves after a matching Base was approved.
  const moved = createDeltaWorld(t);
  assert.equal((await moved.run('view')).data.offer, 'ready');
  moved.moveTarget((clone) => {
    const file = join(clone, 'docs/system/specs/billing.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('no gap and no reuse', 'no gap, ever'));
  });
  const stale = (await moved.run('view')).data;
  assert.equal(stale.offer, 'blocked');
  assert.equal(stale.blocker, 'delta-base-stale');
});

// Invariant: a target that cannot be read is a blocked offer, never a pass.
test('view: an unreadable target blocks the offer with its code and repair path', async (t) => {
  const world = createDeltaWorld(t);
  world.fetchFails = true;
  const data = (await world.run('view')).data;
  assert.equal(data.offer, 'blocked');
  assert.equal(data.blocker, 'delta-target-unreadable');
  assert.equal(data.preOffer[0].passed, false);
  assert.equal(
    data.preOffer[0].repair,
    'rebase the delta on the current target and renew approval',
  );

  // A plan without a base branch has no target to read.
  world.fetchFails = false;
  writeFileSync(
    world.planPath,
    readFileSync(world.planPath, 'utf8').replace(/\*\*Base branch:\*\*.*\n/, ''),
  );
  const headerless = (await world.run('view')).data;
  assert.equal(headerless.offer, 'blocked');
  assert.equal(headerless.blocker, 'delta-base-branch-missing');
  assert.match(headerless.preOffer[0].repair, /add a valid \*\*Base branch:\*\* header/);
});

// Invariant: the target is read on the offer path only. `receipt-write`, `verify` and publication
// derive the digest from the plan text alone and make no Git call against the target.
test('receipt-write and verify make no target read; the offer is the only fetch', async (t) => {
  const world = createDeltaWorld(t);
  const offered = (await world.run('view')).data;
  assert.equal(offered.offer, 'ready');
  assert.equal(world.targetCalls().length > 0, true, 'the offer reads the target (control)');
  world.calls.length = 0;

  const written = await world.run('receipt-write', {
    runState: 'interactive',
    invocation: 'top-level',
    confirmedDigest: offered.digest,
  });
  assert.equal(written.ok, true, JSON.stringify(written.error));
  const verified = await world.run('verify');
  assert.equal(verified.ok, true, JSON.stringify(verified.error));
  assert.equal(verified.data.state, 'approved');
  assert.equal(verified.data.digest, offered.digest);

  // Even a target that moved or vanished does not change what these read.
  world.fetchFails = true;
  world.moveTarget((clone) => {
    const file = join(clone, 'docs/system/specs/billing.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('seven days', 'five days'));
  });
  world.calls.length = 0;
  const again = await world.run('verify');
  assert.equal(again.data.state, 'approved');
  assert.equal(
    world.targetCalls().length,
    0,
    JSON.stringify(world.targetCalls().map((c) => c.args)),
  );
  assert.equal(world.calls.filter(isFetch).length, 0);
  const rewritten = await world.run('receipt-write', {
    runState: 'interactive',
    invocation: 'top-level',
    confirmedDigest: offered.digest,
  });
  assert.equal(rewritten.ok, true);
  assert.equal(world.calls.filter(isFetch).length, 0);

  // The synchronous digest derivation publication uses takes no runner at all.
  const plan = readFileSync(world.planPath, 'utf8');
  const result = approvalViewFromText(plan, { kind: 'plan' });
  assert.equal(typeof result.then, 'undefined');
  assert.equal(result.digest, offered.digest);
});

// Invariant: publication computes the approval digest through the synchronous, target-free
// derivation and never through a pre-offer check or a delta precheck.
test('publication derives its digest without the pre-offer checks', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/scripts/plan-publication-core.mjs', import.meta.url)),
    'utf8',
  );
  assert.match(
    source,
    /approvalViewFromText\(decodePlanBytes\(bytes\), \{ kind: 'plan' \}\)\.digest/,
  );
  assert.doesNotMatch(source, /PRE_OFFER_CHECKS|precheckDeltas|requirement-deltas-core/);
});

// ---------------------------------------------------------------------------------------------
// Run approval: kind `run-concept`, a receipt over the raw bytes of a whole concept file

describe('kind run-concept', () => {
  const RUN_CONCEPT_ID = '2026-12-20-demo-concept';
  const CONCEPT_VIEW = '**Intent:** Deliver the demo concept unattended.';

  function conceptText({
    id = RUN_CONCEPT_ID,
    status = '**Concept status:** Elaborated',
    view = CONCEPT_VIEW,
    packages = [
      `1. First package`,
      `   - Dependencies: none`,
      `   - Handoff: \`Work package 1 of ${id}.md\``,
      `2. Second package`,
      `   - Dependencies: 1`,
      `   - Handoff: \`Work package 2 of ${id}.md\``,
    ],
    openPoints = ['## Open points', '', '- No open points.'],
  } = {}) {
    return [
      '# Demo concept',
      '',
      ...(status === null ? [] : [status, '']),
      ...(view === null ? [] : ['## Approval view', '', view, '']),
      '## Roadmap and work packages',
      '',
      ...packages,
      '',
      ...openPoints,
      '',
    ].join('\n');
  }

  const sha256 = (content) => createHash('sha256').update(content).digest('hex');
  // The digest is derived here independently of the helper: canonical JSON with sorted keys over the
  // serialization version, the kind and the SHA-256 of the raw file bytes.
  const runDigest = (content) =>
    sha256(
      `{"contentSha256":"${sha256(content)}","kind":"run-concept","serialization":"concept-file/v1"}`,
    );

  function createConceptWorld(t, { id = RUN_CONCEPT_ID, text = conceptText({ id }) } = {}) {
    const world = createWorld(t);
    mkdirSync(join(world.repo, CONCEPT_DIR), { recursive: true });
    world.conceptFile = `${CONCEPT_DIR}/${id}.md`;
    world.conceptPath = join(world.repo, world.conceptFile);
    world.text = text;
    writeFileSync(world.conceptPath, text);
    world.conceptInput = (overrides = {}) => ({
      cwd: world.repo,
      kind: 'run-concept',
      artifactDir: CONCEPT_DIR,
      file: world.conceptFile,
      ...overrides,
    });
    world.concept = (operation, overrides = {}) =>
      executeOperation(operation, world.conceptInput(overrides), world.deps());
    world.writeRun = (overrides = {}) =>
      world.concept('receipt-write', {
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: runDigest(readFileSync(world.conceptPath)),
        ...overrides,
      });
    world.verifyRun = async (overrides = {}) => {
      const envelope = await world.concept('verify', overrides);
      assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
      return envelope.data;
    };
    world.receipts = join(world.repo, '.effective-flow', 'plan-approvals');
    world.runReceipt = join(world.receipts, `run-concept-${id}.json`);
    return world;
  }

  test('run approval: a finished concept is offered under its own serialization and local identity', async (t) => {
    const world = createConceptWorld(t);
    const envelope = await world.concept('view');
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    const data = envelope.data;
    assert.equal(data.offer, 'ready');
    assert.equal(data.blocker, null);
    assert.equal(data.kind, 'run-concept');
    assert.equal(data.artifactId, RUN_CONCEPT_ID);
    assert.equal(data.serializationVersion, 'concept-file/v1');
    assert.equal(data.viewText, CONCEPT_VIEW);
    assert.equal(data.digest, runDigest(world.text));
    assert.equal(data.digestPrefix, data.digest.slice(0, 12));
    assert.match(data.repository, /^local:[0-9a-f]{32}$/);
    assert.equal(
      approvalDigest({ kind: 'run-concept', contentSha256: sha256(world.text) }),
      data.digest,
    );
    for (const contentSha256 of [undefined, 'abc', sha256(world.text).toUpperCase()]) {
      assert.throws(() => approvalDigest({ kind: 'run-concept', contentSha256 }), {
        code: 'INVALID_INPUT',
      });
    }
  });

  test('run approval: receipt-write records one receipt and verify approves with its own line', async (t) => {
    const world = createConceptWorld(t);
    const absent = await world.verifyRun();
    assert.equal(absent.state, 'absent');
    assert.equal(absent.line, `Run approval: absent (none, ${runDigest(world.text).slice(0, 12)})`);

    const written = await world.writeRun();
    assert.equal(written.ok, true, JSON.stringify(written.error));
    assert.equal(
      written.data.receipt,
      `.effective-flow/plan-approvals/run-concept-${RUN_CONCEPT_ID}.json`,
    );
    const stored = JSON.parse(readFileSync(world.runReceipt, 'utf8'));
    assert.deepEqual(stored, {
      kind: 'run-concept',
      repository: written.data.repository,
      artifactId: RUN_CONCEPT_ID,
      digest: runDigest(world.text),
      serializationVersion: 'concept-file/v1',
      time: '2026-12-10T12:00:00.000Z',
      source: 'interactive',
    });

    const approved = await world.verifyRun();
    assert.equal(approved.state, 'approved');
    assert.equal(approved.source, 'receipt');
    assert.equal(approved.serializationVersion, 'concept-file/v1');
    assert.equal(
      approved.line,
      `Run approval: approved (receipt, ${runDigest(world.text).slice(0, 12)})`,
    );
    assert.doesNotMatch(approved.line, /Intent approval/);
    assert.equal(world.ghCalls().length, 0);
  });

  test('run approval: any changed byte of a readable file is stale, whatever it breaks', async (t) => {
    const world = createConceptWorld(t);
    assert.equal((await world.writeRun()).ok, true);
    const original = world.text;
    const changes = {
      'one byte': original.replace('Deliver', 'deliver'),
      'trailing newline': `${original}\n`,
      'line endings': original.replace(/\n/g, '\r\n'),
      'byte order mark': `\uFEFF${original}`,
      'view removed': conceptText({ view: null }),
      'view over budget': conceptText({
        view: Array.from({ length: 41 }, (_, index) => `- Point ${index}`).join('\n'),
      }),
      'view ambiguous': `${original}\n## Approval view\n\nSecond.\n`,
      'status draft': conceptText({ status: '**Concept status:** Draft' }),
      'packages broken': conceptText({ packages: ['1. Only', '   - Dependencies: 7'] }),
      'open point': conceptText({ openPoints: ['## Open points', '', '- Who pays?'] }),
      emptied: '',
    };
    for (const [label, changed] of Object.entries(changes)) {
      writeFileSync(world.conceptPath, changed);
      const data = await world.verifyRun();
      assert.equal(data.state, 'stale', label);
      assert.equal(data.digest, runDigest(changed), label);
    }
    writeFileSync(world.conceptPath, original);
    assert.equal((await world.verifyRun()).state, 'approved');
  });

  test('run approval: a file that is not valid UTF-8 is an error and never approved', async (t) => {
    const world = createConceptWorld(t);
    assert.equal((await world.writeRun()).ok, true);
    writeFileSync(world.conceptPath, Buffer.concat([Buffer.from(world.text), Buffer.from([0xff])]));
    for (const operation of ['verify', 'view']) {
      const envelope = await world.concept(operation);
      assert.equal(envelope.ok, false, operation);
      assert.equal(envelope.error.code, 'INVALID_CONTENT', operation);
    }
  });

  test('run approval: a non-interactive or delegated write is refused and creates nothing', async (t) => {
    const world = createConceptWorld(t);
    for (const attempt of [
      { runState: 'unattended', invocation: 'top-level' },
      { runState: 'autopilot', invocation: 'top-level' },
      { runState: 'interactive', invocation: 'delegated' },
      { runState: 'interactive', invocation: 'worker' },
    ]) {
      const envelope = await world.writeRun(attempt);
      assert.equal(envelope.error?.code, 'RECEIPT_WRITE_FORBIDDEN', JSON.stringify(attempt));
      assert.equal(exitCodeFor(envelope), 3);
    }
    assert.equal(existsSync(join(world.repo, '.effective-flow')), false);
  });

  test('run approval: an unfinished concept is not offered and no receipt can be written', async (t) => {
    const world = createConceptWorld(t);
    const overBudget = Array.from({ length: 41 }, (_, index) => `- Point ${index}`).join('\n');
    const cases = {
      'concept-not-elaborated': [
        conceptText({ status: '**Concept status:** Draft' }),
        conceptText({ status: null }),
      ],
      'approval-view-missing': [conceptText({ view: null })],
      'approval-view-over-budget': [conceptText({ view: overBudget })],
      'approval-view-ambiguous': [`${conceptText()}\n## Approval view\n\nSecond.\n`],
      'concept-open-points': [conceptText({ openPoints: ['## Open points', '', '- Who pays?'] })],
      'concept-open-points-missing': [conceptText({ openPoints: [] })],
      'concept-packages-invalid': [
        conceptText({ packages: [] }),
        conceptText({ packages: ['1. Only', '   - Dependencies: none'] }),
        conceptText({
          packages: [
            '1. Only',
            '   - Dependencies: 1',
            `   - Handoff: \`Work package 1 of ${RUN_CONCEPT_ID}.md\``,
          ],
        }),
      ],
    };
    for (const [blocker, texts] of Object.entries(cases)) {
      for (const text of texts) {
        writeFileSync(world.conceptPath, text);
        const data = (await world.concept('view')).data;
        assert.equal(data.offer, 'blocked', blocker);
        assert.equal(data.blocker, blocker, text);
        assert.equal(
          data.digest,
          runDigest(text),
          'the file digest is stated whatever the outcome',
        );
        if (blocker === 'concept-packages-invalid') assert.ok(data.packageProblems.length > 0);
        else assert.equal(data.packageProblems, undefined, text);
        const written = await world.writeRun();
        assert.equal(written.error?.code, 'APPROVAL_NOT_OFFERABLE', blocker);
        assert.equal(written.error.details.blocker, blocker);
      }
    }
    assert.equal(existsSync(world.runReceipt), false);
  });

  test('run approval: `- No open points.` counts as empty and only the current digest is recorded', async (t) => {
    const world = createConceptWorld(t);
    assert.equal((await world.concept('view')).data.offer, 'ready');
    const wrong = await world.writeRun({ confirmedDigest: runDigest('other') });
    assert.equal(wrong.error.code, 'DIGEST_MISMATCH');
    assert.equal(existsSync(world.runReceipt), false);
  });

  test('run approval: offer-check, forge, commit, remote and hidden mode inputs are refused', async (t) => {
    const world = createConceptWorld(t);
    const write = { runState: 'interactive', invocation: 'top-level', confirmedDigest: DIGEST };
    const refused = [
      ['offer-check', { confirmedDigest: DIGEST, offerCheckpoint: {} }, 'kind'],
      ['verify', { pullRequest: 9 }, 'pullRequest'],
      ['verify', { commit: world.first }, 'commit'],
      ['verify', { remote: 'origin' }, 'remote'],
      ['verify', { hiddenMode: true }, 'hiddenMode'],
      ['view', { remote: 'origin' }, 'remote'],
      ['view', { hiddenMode: true }, 'hiddenMode'],
      ['receipt-write', { ...write, remote: 'origin' }, 'remote'],
      ['receipt-write', { ...write, hiddenMode: true }, 'hiddenMode'],
      ['receipt-write', { ...write, offerCheckpoint: {} }, 'offerCheckpoint'],
      ['receipt-write', { ...write, advisoryTarget: {} }, 'advisoryTarget'],
    ];
    for (const [operation, extra, field] of refused) {
      const envelope = await world.concept(operation, extra);
      assert.equal(envelope.error?.code, 'INVALID_INPUT', `${operation} ${field}`);
      assert.equal(envelope.error.details.field, field, `${operation} ${field}`);
      assert.equal(exitCodeFor(envelope), 2);
    }
    assert.equal((await world.concept('view', { hiddenMode: false })).data.offer, 'ready');
    assert.equal(existsSync(world.runReceipt), false);
  });

  test('run approval: a foreign serialization, a malformed time or a broken receipt is never approved', async (t) => {
    const world = createConceptWorld(t);
    assert.equal((await world.writeRun()).ok, true);
    const receipt = JSON.parse(readFileSync(world.runReceipt, 'utf8'));
    for (const [change, blocker] of [
      [{ serializationVersion: SERIALIZATION_VERSION }, 'receipt-serialization-unsupported'],
      [{ time: '2026-12-10' }, 'receipt-malformed'],
      [{ kind: 'concept' }, 'receipt-identity-mismatch'],
      [{ artifactId: 'other' }, 'receipt-identity-mismatch'],
      [{ repository: `local:${'0'.repeat(32)}` }, 'receipt-identity-mismatch'],
    ]) {
      writeFileSync(world.runReceipt, JSON.stringify({ ...receipt, ...change }));
      const data = await world.verifyRun();
      assert.equal(data.state, 'invalid', JSON.stringify(change));
      assert.equal(data.blocker, blocker, JSON.stringify(change));
    }
    writeFileSync(world.runReceipt, '{ not json');
    assert.equal((await world.verifyRun()).state, 'invalid');
  });

  test('run and concept approval never satisfy each other, in either direction', async (t) => {
    const world = createConceptWorld(t);
    const conceptInput = { kind: 'concept' };
    const view = (await world.concept('view', conceptInput)).data;
    const confirm = {
      ...conceptInput,
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: view.digest,
    };
    assert.equal((await world.concept('receipt-write', confirm)).ok, true);
    assert.equal((await world.verifyRun(conceptInput)).state, 'approved');
    assert.equal((await world.verifyRun()).state, 'absent');

    const conceptReceipt = join(world.receipts, `concept-${RUN_CONCEPT_ID}.json`);
    writeFileSync(world.runReceipt, readFileSync(conceptReceipt));
    const copied = await world.verifyRun();
    assert.equal(copied.state, 'invalid');
    assert.notEqual(copied.state, 'approved');

    rmSync(conceptReceipt);
    rmSync(world.runReceipt);
    assert.equal((await world.writeRun()).ok, true);
    assert.equal((await world.verifyRun()).state, 'approved');
    const concept = await world.verifyRun(conceptInput);
    assert.equal(concept.state, 'absent');
    assert.match(concept.line, /^Intent approval: absent /);
    writeFileSync(conceptReceipt, readFileSync(world.runReceipt));
    assert.equal((await world.verifyRun(conceptInput)).state, 'invalid');
  });

  test('a concept named `run-X` shares no receipt file with the run approval of concept X', async (t) => {
    const world = createConceptWorld(t);
    const other = `${CONCEPT_DIR}/run-${RUN_CONCEPT_ID}.md`;
    writeFileSync(join(world.repo, other), conceptText({ id: `run-${RUN_CONCEPT_ID}` }));
    const input = { kind: 'concept', file: other };
    const view = (await world.concept('view', input)).data;
    const ordinary = await world.concept('receipt-write', {
      ...input,
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: view.digest,
    });
    const run = await world.writeRun();
    assert.equal(run.ok, true, JSON.stringify(run.error));
    assert.notEqual(ordinary.data.receipt, run.data.receipt);
    assert.equal((await world.verifyRun(input)).state, 'approved');
    assert.equal((await world.verifyRun()).state, 'approved');
  });

  test('decideReceipt: a run approval is compared under its own serialization version', () => {
    const identity = { ...IDENTITY, kind: 'run-concept', repository: 'local:x' };
    const receipt = receiptOf({
      kind: 'run-concept',
      repository: 'local:x',
      serializationVersion: 'concept-file/v1',
    });
    assert.equal(decideReceipt(receipt, identity).state, 'approved');
    assert.equal(decideReceipt(receipt, { ...identity, digest: OTHER_DIGEST }).state, 'stale');
    assert.equal(
      decideReceipt({ ...receipt, serializationVersion: SERIALIZATION_VERSION }, identity).blocker,
      'receipt-serialization-unsupported',
    );
  });
});
