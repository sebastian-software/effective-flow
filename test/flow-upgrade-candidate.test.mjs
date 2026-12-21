import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  flowUpgradeCandidateDigest,
  flowUpgradeResolutionId,
  stageFlowUpgradeCandidate as stageCandidate,
  writeVisibleFlowUpgradeCandidate as writeCandidate,
} from '../src/scripts/flow-upgrade-candidate-core.mjs';
import { collectFlowUpgradeInventory } from '../src/scripts/flow-upgrade-inventory-core.mjs';
import { parseActivationRecord } from '../src/scripts/flow-upgrade-record-core.mjs';
import { approvalDigest } from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { hiddenActivationCandidateDigest } from '../src/scripts/system-state-writer-core.mjs';

const runner = createProcessRunner();
const stageFlowUpgradeCandidate = (input, deps) => stageCandidate(input, { runner, ...deps });
const writeVisibleFlowUpgradeCandidate = (input, deps) =>
  writeCandidate(input, { runner, ...deps });

const SETUP = 'docs/adr/effective-flow-project-setup.md';
const ENTRY = 'docs/system/index.md';
const ARCHIVE = 'docs/plan/archive/old.md';
const OLD_PLAN = 'docs/plan/old.md';
const SPEC = 'docs/system/specs/greeting.md';
const HIDDEN_SETUP = '.effective-flow/project-setup.md';
const setup = (rows = '') =>
  `# Setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${rows}\n`;
const version = '| structure.version | 2 |';
const planned = '# Old plan\n\n**Plan status:** Not implemented\n\n## Goal\n\nOne goal.\n';
const check = { 'system-state': true, 'capability-specs': true, 'plan-lint': true };
const validateCandidateTree = async () => check;

function verifier(source = 'receipt') {
  return async (offer) => ({
    ok: true,
    data: {
      state: 'approved',
      kind: offer.kind,
      artifactId: offer.recordPath,
      source,
      digest: approvalDigest(offer),
    },
  });
}

async function fixture(t, { objectFormat = 'sha1', hidden = false, tracker } = {}) {
  const cwd = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'flow-candidate-')));
  t.after(() => fs.rm(cwd, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync('git', ['-C', cwd, ...args])
      .toString()
      .trim();
  git('init', '--quiet', '--initial-branch=main', `--object-format=${objectFormat}`);
  const write = async (relative, text) => {
    const file = path.join(cwd, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  };
  const setupPath = hidden ? HIDDEN_SETUP : SETUP;
  const entryPath = hidden ? '.effective-flow/system/index.md' : ENTRY;
  const visibility = hidden ? '| visibility | hidden |' : '| delivery.baseBranch | main |';
  await write(setupPath, setup(visibility));
  if (hidden) await write('.gitignore', '.effective-flow/\n');
  await write(OLD_PLAN, planned);
  await write(ARCHIVE, '# Archive\n');
  await write('docs/adr/stable.md', '# Existing ADR\n');
  const collect = () =>
    collectFlowUpgradeInventory(
      {
        cwd,
        tracker: tracker ? 'forge' : 'none',
      },
      { readTracker: tracker },
    );
  const inventory = await collect();
  const prior = (file) => inventory.files.find((entry) => entry.path === file)?.digest ?? 'absent';
  const proposal = (file, content, options = {}) => ({
    path: file,
    expectedDigest: prior(file),
    content,
    action: content === null ? 'delete' : 'write',
    ...options,
  });
  const input = {
    cwd,
    inventory,
    route: hidden ? 'hidden' : 'pr',
    target: hidden ? null : 'origin/main',
    baseTarget: hidden ? null : 'origin/main',
    view: 'Prepare the Effective Flow 2.0 reading layer.',
    expectedRecordDigest: 'absent',
    proposals: [
      proposal(setupPath, setup(`${visibility}\n${version}`)),
      proposal(entryPath, '# System\n\nÜberblick.\n'),
    ],
  };
  return {
    cwd,
    git,
    input,
    proposal,
    write,
    collect,
    read: (file) => fs.readFile(path.join(cwd, file), 'utf8'),
  };
}

for (const objectFormat of ['sha1', 'sha256']) {
  test(`visible ${objectFormat} write proves exact blobs and reports an identical retry`, async (t) => {
    const { git, input, proposal, read } = await fixture(t, { objectFormat });
    input.proposals.push(proposal(OLD_PLAN, null));
    const validate = async (overlay) => {
      assert.deepEqual(overlay.checks, ['system-state', 'capability-specs', 'plan-lint']);
      assert.equal(overlay.files.find((file) => file.path === OLD_PLAN).content, null);
      await assert.rejects(read(ENTRY), { code: 'ENOENT' });
      return check;
    };
    const stage = await stageFlowUpgradeCandidate(input, { validateCandidateTree: validate });
    const candidateDigest = flowUpgradeCandidateDigest(stage);
    const request = { ...input, candidateDigest };
    const options = { validateCandidateTree: validate, verifyApproval: verifier() };
    const result = await writeVisibleFlowUpgradeCandidate(request, options);
    assert.equal(result.status, 'written');
    assert.deepEqual(result.changedPaths, [SETUP, OLD_PLAN, ENTRY, result.recordPath]);
    assert.equal(result.recordBlob, git('hash-object', '--no-filters', result.recordPath));
    const record = parseActivationRecord(await read(result.recordPath), stage.policy);
    assert.equal(record.candidateDigest, candidateDigest);
    assert.equal(record.objectFormat, objectFormat);
    assert.equal(record.confirmation, approvalDigest(stage.approval));
    assert.deepEqual(record.files, [
      { path: SETUP, blob: git('hash-object', '--no-filters', SETUP) },
      { path: OLD_PLAN, blob: 'absent' },
      { path: ENTRY, blob: git('hash-object', '--no-filters', ENTRY) },
    ]);
    assert.equal(git('ls-files'), '');
    await assert.rejects(read(OLD_PLAN), { code: 'ENOENT' });
    assert.equal((await writeVisibleFlowUpgradeCandidate(request, options)).status, 'no-change');
    const tampered = structuredClone(stage);
    tampered.files[1].content = 'new bytes';
    assert.throws(() => flowUpgradeCandidateDigest(tampered), { code: 'INVALID_CANDIDATE' });
  });
}

test('one drifted prior or an unsafe path prevents every visible write', async (t) => {
  const { cwd, input, proposal, read, write } = await fixture(t);
  for (const unsafe of [
    '../escape.md',
    'src/ignored.md',
    'docs/adr/stable.md',
    ARCHIVE,
    'docs/system/.git/config',
  ]) {
    await assert.rejects(
      stageFlowUpgradeCandidate(
        {
          ...input,
          proposals: [...input.proposals, proposal(unsafe, '# Unsafe\n')],
        },
        { validateCandidateTree },
      ),
      { code: 'INVALID_CANDIDATE' },
    );
  }
  await assert.rejects(
    stageFlowUpgradeCandidate(
      {
        ...input,
        proposals: [...input.proposals, proposal('docs/System/INDEX.md', '# Alias\n')],
      },
      { validateCandidateTree },
    ),
    { code: 'INVALID_CANDIDATE' },
  );
  input.proposals.push(proposal(OLD_PLAN, null));
  const stage = await stageFlowUpgradeCandidate(input, { validateCandidateTree });
  const request = { ...input, candidateDigest: stage.candidateDigest };
  const options = { validateCandidateTree, verifyApproval: verifier() };
  const setupBefore = await read(SETUP);
  await write(OLD_PLAN, 'New concurrent bytes');
  await assert.rejects(writeVisibleFlowUpgradeCandidate(request, options), {
    code: 'PRIOR_MISMATCH',
  });
  assert.equal(await read(SETUP), setupBefore);
  await assert.rejects(read(ENTRY), { code: 'ENOENT' });
  await write(OLD_PLAN, planned);
  await fs.symlink(path.join(cwd, 'docs/adr'), path.join(cwd, 'docs/system'));
  await assert.rejects(writeVisibleFlowUpgradeCandidate(request, options), /symlink/iu);
  assert.equal(await read(SETUP), setupBefore);
});

test('missing approval, failed checks and the wrong confirmation route fail before install', async (t) => {
  const { input, read } = await fixture(t);
  const local = { ...input, route: 'local-merge' };
  await assert.rejects(
    stageFlowUpgradeCandidate(local, {
      validateCandidateTree: async () => ({ ...check, 'plan-lint': false }),
    }),
    { code: 'CANDIDATE_CHECK_FAILED' },
  );
  const stage = await stageFlowUpgradeCandidate(local, { validateCandidateTree });
  const request = { ...local, candidateDigest: stage.candidateDigest };
  await assert.rejects(
    writeVisibleFlowUpgradeCandidate(request, {
      validateCandidateTree,
      verifyApproval: verifier('native-review'),
    }),
    { code: 'APPROVAL_REQUIRED' },
  );
  await assert.rejects(
    writeVisibleFlowUpgradeCandidate(
      {
        ...request,
        view: 'Unexpected revision.',
      },
      { validateCandidateTree, verifyApproval: verifier() },
    ),
    { code: 'CANDIDATE_CHANGED' },
  );
  await assert.rejects(read(ENTRY), { code: 'ENOENT' });
  assert.equal(
    (
      await writeVisibleFlowUpgradeCandidate(request, {
        validateCandidateTree,
        verifyApproval: verifier(),
      })
    ).status,
    'written',
  );
});

test('a concurrent visible writer holds the same checkout lock and a retry observes disk', async (t) => {
  const { input, read } = await fixture(t);
  const stage = await stageFlowUpgradeCandidate(input, { validateCandidateTree });
  const request = { ...input, candidateDigest: stage.candidateDigest };
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const initial = writeVisibleFlowUpgradeCandidate(request, {
    verifyApproval: verifier(),
    validateCandidateTree: async () => {
      entered.resolve();
      await resume.promise;
      return check;
    },
  });
  initial.catch(entered.reject);
  await entered.promise;
  const options = { validateCandidateTree, verifyApproval: verifier() };
  try {
    await assert.rejects(writeVisibleFlowUpgradeCandidate(request, options), {
      code: 'WRITE_BUSY',
    });
    await assert.rejects(read(ENTRY), { code: 'ENOENT' });
  } finally {
    resume.resolve();
    assert.equal((await initial).status, 'written');
  }
  assert.equal((await writeVisibleFlowUpgradeCandidate(request, options)).status, 'no-change');
});

test('a clean filter is refused without executing it or modifying the worktree', async (t) => {
  const { input, git, write, read } = await fixture(t);
  await write('.gitattributes', 'docs/system/index.md filter=migration-fixture\n');
  git('config', 'filter.migration-fixture.clean', 'touch executed-by-clean-filter');
  await assert.rejects(stageFlowUpgradeCandidate(input, { validateCandidateTree }), {
    code: 'INVALID_CANDIDATE',
  });
  await assert.rejects(read('executed-by-clean-filter'), { code: 'ENOENT' });
  await assert.rejects(read(ENTRY), { code: 'ENOENT' });
});

test('withheld discrepancies and salt stay private while a draft keeps an empty confirmation', async (t) => {
  const { input, read } = await fixture(t);
  const secret = 'A private discrepancy uses a unique canary';
  const publicDetail = 'The public documentation needs a review.';
  input.discrepancies = [
    { detail: secret, securityRelevant: true },
    { detail: publicDetail, securityRelevant: false },
  ];
  const stage = await stageFlowUpgradeCandidate(input, { validateCandidateTree });
  const { privateReview, ...reviewed } = stage;
  assert.deepEqual(privateReview.discrepancies, [secret]);
  assert.equal(reviewed.record.withheld.count, 1);
  assert.match(reviewed.record.withheld.saltedDigest, /^[a-f0-9]{64}$/u);
  assert.equal(JSON.stringify(reviewed).includes(secret), false);
  assert.equal(JSON.stringify(reviewed).includes(privateReview.salt), false);
  const request = {
    ...input,
    withheldSalt: privateReview.salt,
    candidateDigest: stage.candidateDigest,
  };
  const otherSalt = await stageFlowUpgradeCandidate(
    { ...input, withheldSalt: 'a'.repeat(64) },
    { validateCandidateTree },
  );
  assert.notEqual(otherSalt.candidateDigest, stage.candidateDigest);
  await assert.rejects(
    stageFlowUpgradeCandidate(
      {
        ...request,
        view: `Do not publish this: ${secret}`,
      },
      { validateCandidateTree },
    ),
    { code: 'PRIVATE_DISCLOSURE' },
  );
  const result = await writeVisibleFlowUpgradeCandidate(request, {
    validateCandidateTree,
    verifyApproval: verifier('publish-for-review'),
  });
  const bytes = await read(result.recordPath);
  assert.equal(parseActivationRecord(bytes, stage.policy).confirmation, '');
  assert.ok(bytes.includes(publicDetail));
  assert.ok(!bytes.includes(secret) && !bytes.includes(privateReview.salt));
});

test('only explicit positive requirement decisions can put a proposed requirement in a spec', async (t) => {
  const { input, proposal } = await fixture(t);
  const id = 'GREETING-001';
  const spec = [
    '# Greeting',
    '',
    '## GREETING-001: Greeting',
    '',
    'The system MUST greet.',
    '',
    '### Scenario: A guest arrives',
    '',
    '- WHEN a guest arrives',
    '- THEN the system greets the guest',
    '',
  ].join('\n');
  input.items = [{ id, kind: 'requirement', detail: 'Keep an explicit greeting.' }];
  input.proposals.push(proposal(SPEC, spec, { decisionId: id }));
  const stage = (decisions) =>
    stageFlowUpgradeCandidate({ ...input, decisions }, { validateCandidateTree });
  const pending = await stage([]);
  const rejected = await stage([{ id, decision: 'reject' }]);
  const accepted = await stage([{ id, decision: 'accept' }]);
  assert.equal(
    pending.files.some((file) => file.path === SPEC),
    false,
  );
  assert.deepEqual(
    rejected.record.decisions.map((item) => item.decision),
    ['reject'],
  );
  assert.equal(
    rejected.files.some((file) => file.path === SPEC),
    false,
  );
  assert.equal(
    accepted.files.some((file) => file.path === SPEC),
    true,
  );
  assert.notEqual(pending.candidateDigest, rejected.candidateDigest);
  assert.notEqual(rejected.candidateDigest, accepted.candidateDigest);
  await assert.rejects(stage([{ id, decision: 'close' }]), { code: 'INVALID_CANDIDATE' });
  delete input.proposals.at(-1).decisionId;
  await assert.rejects(stage([]), { code: 'INVALID_CANDIDATE' });
});

function tracker(operation, { number }) {
  assert.ok(number === undefined || [17, 18].includes(number));
  const body = '<!-- effective-flow-plan-issues -->\n\n# Issue plan\n\n**Issue:** #18\n';
  const result = {
    'viewer-read': { login: 'owner' },
    'collaborator-permission-read': { permission: 'write' },
    'label-list': [],
    'issue-list': [17, 18].map((number) => ({ number, state: 'open', labels: [] })),
    'issue-comments-read':
      number === 18 ? [1, 2].map((id) => ({ id, body, author: { login: 'owner' } })) : [],
  }[operation];
  return { ok: true, data: { result } };
}

test('closure decisions bind explicit reasons and unresolved duplicate issue plans stay out', async (t) => {
  const { input, proposal } = await fixture(t, { tracker });
  const [first, second] = input.inventory.tracker.issuePlans;
  const [duplicate] = input.inventory.decisions;
  const conflict = flowUpgradeResolutionId(duplicate);
  const closingId = 'issue:#17';
  input.items = [
    {
      id: closingId,
      kind: 'closure',
      issue: 17,
      detail: 'Superseded by the maintained project policy.',
    },
  ];
  input.proposals.push(
    proposal('docs/plan/import.md', '# Imported\n\n**Issue:** #18\n', {
      issuePlan: { number: first.number, commentId: first.commentId, digest: first.digest },
      decisionId: conflict,
    }),
  );
  const stage = (decisions, trackerMetadata) =>
    stageFlowUpgradeCandidate(
      {
        ...input,
        decisions,
        trackerMetadata,
      },
      { validateCandidateTree },
    );
  const pending = await stage([]);
  assert.deepEqual(pending.record.decisions, []);
  assert.deepEqual(pending.review.imports, []);
  const keeping = await stage([
    { id: closingId, decision: 'keep' },
    { id: conflict, decision: 'reject' },
  ]);
  assert.equal(keeping.record.decisions.find((item) => item.id === closingId).decision, 'keep');
  assert.deepEqual(keeping.review.imports, []);
  const closing = [
    { id: closingId, decision: 'close' },
    { id: conflict, decision: 'accept' },
  ];
  await assert.rejects(stage(closing), { code: 'INVALID_CANDIDATE' });
  const metadata = {
    repository: 'github.com/owner/project',
    comments: [first, second].map(({ number, commentId, digest }) => ({
      number,
      commentId,
      digest,
    })),
    imports: [{ number: 18, commentId: 1, path: 'docs/plan/import.md' }],
    labels: [],
    closures: [{ number: 17, issueDigest: 'a'.repeat(64), updatedAt: '2026-12-01T10:00:00Z' }],
  };
  const approved = await stage(closing, metadata);
  assert.deepEqual(approved.review.imports, metadata.imports);
  assert.equal(
    approved.record.decisions.find((item) => item.id === closingId).detail,
    input.items[0].detail,
  );
  assert.ok(
    approved.record.details.some((detail) => detail.startsWith('tracker-reconciliation/v1 ')),
  );
});

test('hidden staging feeds the existing writer digest and binds the private review through approval', async (t) => {
  const { input, read } = await fixture(t, { hidden: true });
  input.discrepancies = [{ detail: 'A uniquely withheld detail.', securityRelevant: true }];
  input.withheldSalt = 'b'.repeat(64);
  const stage = await stageFlowUpgradeCandidate(input, { validateCandidateTree });
  assert.equal(stage.record, null);
  assert.equal(stage.approval.recordPath, '.effective-flow/structure/activation.json');
  assert.equal(stage.candidateDigest, hiddenActivationCandidateDigest(stage.files));
  const revised = await stageFlowUpgradeCandidate(
    { ...input, withheldSalt: 'c'.repeat(64) },
    { validateCandidateTree },
  );
  assert.equal(revised.candidateDigest, stage.candidateDigest);
  assert.notEqual(approvalDigest(revised.approval), approvalDigest(stage.approval));
  await assert.rejects(read(stage.approval.recordPath), { code: 'ENOENT' });
});

test('first setup can derive a hidden candidate from a visible source inventory', async (t) => {
  const { input, proposal, read } = await fixture(t);
  const stage = await stageFlowUpgradeCandidate(
    {
      ...input,
      route: 'hidden',
      visibility: 'hidden',
      baseTarget: null,
      target: null,
      proposals: [
        proposal(HIDDEN_SETUP, setup(`| visibility | hidden |\n${version}`)),
        proposal('.effective-flow/system/index.md', '# Hidden reading layer\n'),
      ],
    },
    { validateCandidateTree },
  );
  assert.equal(stage.record, null);
  assert.equal(stage.candidateDigest, hiddenActivationCandidateDigest(stage.files));
  assert.equal(input.inventory.visibility, 'standard');
  await assert.rejects(read(HIDDEN_SETUP), { code: 'ENOENT' });
});
