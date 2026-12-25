import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  link,
  mkdtemp,
  mkdir,
  readFile,
  readlink,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import test from 'node:test';
import { canonicalJson } from '../src/scripts/canonical-json-core.mjs';
import {
  canonicalRecord,
  parseSpec,
  requirementHash,
} from '../src/scripts/capability-specs-core.mjs';
import { slugify, uncappedSlug } from '../src/scripts/dated-name-allocation.mjs';
import { bindSelectionManifest } from '../src/scripts/delivery-selection-core.mjs';
import {
  approvalViewFromText,
  executeOperation as approval,
} from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import {
  bindHiddenDeltas,
  cleanHiddenDeltas,
  listHiddenDeltas,
  processHiddenDelivery,
  publicationMatches,
  recordHiddenDeltas,
} from '../src/scripts/requirement-deltas-hidden-core.mjs';
import { main as cli } from '../src/scripts/requirement-deltas.mjs';
import { HIDDEN_SYSTEM_DIR } from '../src/scripts/system-state-core.mjs';

const REPOSITORY = 'example.invalid/project/effective-flow';
const ENGLISH = '### Scenario: An example\n\n- WHEN work starts\n- THEN work finishes';
const GERMAN = '### Szenario: Ein Beispiel\n\n- WENN die Arbeit beginnt\n- DANN endet die Arbeit';
const BILLING = 'specs/billing.md';
const EXPORTS = 'specs/exports.md';
const INDEX = 'index.md';
const LOCK_DIRECTORY = '.effective-flow/requirement-deltas';

function command(fixture, runner = fixture.deps.runner, deps) {
  const { cwd, tool } = fixture.input;
  return async (operation, input = {}) => {
    let stdout = '';
    let exitCode = 0;
    await cli([operation], {
      input: { cwd, tool, ...input },
      runner,
      deps,
      stdout: { write: (text) => (stdout += text) },
      stderr: { write() {} },
      setExitCode: (code) => (exitCode = code),
    });
    const result = JSON.parse(stdout);
    assert.equal(exitCode === 0, result.ok, stdout);
    return result;
  };
}

function githubFixture(f, { squashHead } = {}) {
  const slug = 'example/flow';
  f.git('remote', 'add', 'origin', `https://github.com/${slug}.git`);
  const repository = { id: 17, full_name: slug };
  const state = {
    number: 7,
    node_id: 'PR_test',
    state: 'open',
    merged: false,
    head: { ref: 'feature', sha: squashHead ?? f.delivery.head, repo: repository },
    base: { ref: 'main', repo: repository },
  };
  const reads = { history: 0, merge: 0, historicalTarget: 'main' };
  if (squashHead) {
    state.base.sha = f.delivery.head;
    state.title = 'fix: preserve the approved subject';
    state.draft = false;
    state.mergeable_state = 'clean';
  }
  const response = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' });
  const runner = async (call) => {
    if (call.executable === 'git') {
      if (squashHead && call.args[0] === 'ls-remote')
        return {
          status: 0,
          stdout: `${reads.targetTip ?? state.merge_commit_sha ?? state.base.sha}\trefs/heads/main\n`,
        };
      return f.deps.runner(call);
    }
    assert.equal(call.executable, 'gh');
    const { args } = call;
    if (args[0] === '--version') return { status: 0, stdout: 'gh version 2.90.0\n', stderr: '' };
    if (args[0] === 'auth') return { status: 0, stdout: '', stderr: '' };
    if (args.some((arg) => arg.includes('/pulls?'))) {
      if (reads.listFailed) return { status: 1, stdout: '', stderr: 'offline' };
      return response([reads.list ?? [state]]);
    }
    if (args.includes('PUT') && args.includes('repos/example/flow/pulls/7/merge')) {
      reads.merge++;
      assert.deepEqual(JSON.parse(call.stdin), {
        sha: state.head.sha,
        merge_method: 'squash',
        commit_title: state.title,
      });
      return reads.onMerge();
    }
    if (args.some((arg) => arg.includes('/pulls/7'))) {
      if (!args.includes('--include')) return response(state);
      return { status: 0, stdout: `HTTP/2 200 OK\r\n\r\n${JSON.stringify(state)}`, stderr: '' };
    }
    if (args.includes('graphql')) {
      const { query } = JSON.parse(call.stdin);
      if (query.includes('MERGED_EVENT')) {
        reads.history++;
        const nodes =
          reads.historicalTarget === null
            ? []
            : [
                {
                  mergeRefName: reads.historicalTarget,
                  createdAt: state.merged_at,
                  commit: { oid: state.merge_commit_sha },
                },
              ];
        return response({
          data: {
            node: {
              id: state.node_id,
              number: state.number,
              merged: state.merged,
              mergeCommit: { oid: state.merge_commit_sha },
              headRefOid: state.head.sha,
              headRefName: state.head.ref,
              repository: { nameWithOwner: slug, databaseId: repository.id },
              timelineItems: { totalCount: 5, pageInfo: { hasNextPage: false }, nodes },
            },
          },
        });
      }
      return response({
        data: {
          repository: {
            pullRequest: {
              number: state.number,
              state: 'OPEN',
              headRefOid: state.head.sha,
              baseRefName: reads.statusTarget ?? state.base.ref,
            },
          },
        },
      });
    }
    if (args[0] === 'pr' && args[1] === 'merge') {
      reads.merge++;
      assert.equal(args[args.indexOf('--match-head-commit') + 1], state.head.sha);
      await reads.onMerge?.();
      return { status: 0, stdout: 'Merged pull request', stderr: '' };
    }
    assert.fail(`unexpected gh argv: ${args.join(' ')}`);
  };
  const delivery = { route: 'pr', branch: 'feature', target: 'main', head: state.head.sha };
  f.git('branch', delivery.branch, delivery.head);
  return { state, reads, delivery, runner, run: command(f, runner) };
}

test('CLI publication guard checks the final public surfaces and leaves the private record alone', async (t) => {
  const f = await fixture(t);
  const { run, delivery } = githubFixture(f);
  const check = (texts, candidate = delivery) =>
    run('pending-publication-check', { delivery: candidate, texts });
  const clean = { title: 'Improve invoice processing', body: 'Describe the shipped behavior.' };
  assert.deepEqual((await check(clean)).data, { status: 'clear' });
  assert.ok(!(await readdir(join(f.root, '.effective-flow'))).includes('requirement-deltas'));
  assert.equal(
    (
      await run('pending-check', {
        number: 7,
        expectedHead: delivery.head,
        expectedTarget: delivery.target,
      })
    ).error?.code,
    'receipt-missing',
  );
  const name = 'Private invoice sequence protocol';
  const { artifactDir, file } = await f.plan(f.change('BILL-001', name));
  const recorded = await run('pending-record', { artifactDir, file, delivery });
  assert.equal(recorded.data?.status, 'recorded', JSON.stringify(recorded));
  const before = await run('pending-list');
  for (const [texts, token, matches] of [
    [{ ...clean, title: 'Implement BILL-001' }, 'BILL-001', [{ surface: 'title', class: 'id' }]],
    [
      { ...clean, body: `${clean.body}\n\nRequirement deltas: pending — delta-hidden-pending` },
      'delta-hidden-pending',
      [{ surface: 'body', class: 'machine-line' }],
    ],
    [
      { commits: ['fix: unrelated', `feat: use ${name}`] },
      name,
      [{ surface: 'commit', index: 1, class: 'requirement-name' }],
    ],
    [
      { comments: ['Follow the approved requirement.'] },
      'Follow the approved requirement.',
      [{ surface: 'comment', index: 0, class: 'requirement-text' }],
    ],
  ]) {
    const result = await check(texts);
    assert.equal(result.error?.code, 'publication-private', JSON.stringify(result));
    assert.ok(!JSON.stringify(result).includes(token));
    assert.deepEqual(result.error.details.matches, matches, JSON.stringify(result));
  }
  // A three-word excerpt of the 4-word name passes in prose.
  assert.deepEqual((await check({ commits: ['feat: use invoice sequence protocol'] })).data, {
    status: 'clear',
  });
  assert.deepEqual((await check(clean)).data, { status: 'clear' });
  assert.deepEqual(await run('pending-list'), before);
  f.git('remote', 'set-url', '--push', 'origin', 'https://github.com/example/other.git');
  assert.equal((await check(clean)).error?.code, 'delivery-mismatch');
  f.git('config', '--unset', 'remote.origin.pushurl');
  const directory = join(f.root, LOCK_DIRECTORY);
  const pending = (await readdir(directory)).find((name) => name.startsWith('pending-'));
  await writeFile(join(directory, pending), name);
  const corrupt = await check(clean);
  assert.equal(corrupt.error?.code, 'invalid-record', JSON.stringify(corrupt));
  assert.ok(!JSON.stringify(corrupt).includes(name));
  assert.equal(corrupt.error.details, undefined);
});

test('CLI publication guard retains same-source protection across stale heads and retargets', async (t) => {
  const f = await fixture(t);
  const { run, delivery } = githubFixture(f);
  const check = (candidate, title) =>
    run('pending-publication-check', { delivery: candidate, texts: { title } });
  const name = 'Private invoice sequence protocol';
  const { artifactDir, file } = await f.plan(f.change('BILL-001', name));
  const recorded = await run('pending-record', { artifactDir, file, delivery });
  const { key, attemptId } = recorded.data;
  const clean = 'Improve invoice processing';
  const retargeted = { ...delivery, target: 'other' };
  const unexpectedBase = await check(retargeted, clean);
  assert.equal(unexpectedBase.error?.code, 'unexpected-base');
  assert.equal(unexpectedBase.error.details, undefined);
  const retargetedPrivate = await check(retargeted, name);
  assert.equal(retargetedPrivate.error?.code, 'publication-private');
  assert.deepEqual(retargetedPrivate.error.details.matches, [
    { surface: 'title', class: 'requirement-name' },
  ]);
  assert.ok(!JSON.stringify(retargetedPrivate).includes(name));

  const head = commit(
    f,
    'commit-tree',
    `${delivery.head}^{tree}`,
    '-p',
    delivery.head,
    '-m',
    'advance',
  );
  f.git('update-ref', 'refs/heads/feature', head, delivery.head);
  const advanced = { ...delivery, head };
  assert.equal((await check(delivery, clean)).error?.code, 'delivery-mismatch');
  assert.equal((await check(advanced, clean)).error?.code, 'delivery-lineage');
  assert.equal((await check(advanced, name)).error?.code, 'publication-private');
  const bound = await run('pending-bind', { key, attemptId, number: 7 });
  assert.equal(bound.data?.status, 'bound', JSON.stringify(bound));
  assert.deepEqual((await check(advanced, clean)).data, { status: 'clear' });
  assert.equal((await check(advanced, name)).error?.code, 'publication-private');
});

test('CLI publication guard detects the generated branch slug before any text is supplied', async (t) => {
  const f = await fixture(t);
  const { run, delivery } = githubFixture(f);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'Überprüfe private Nummern'));
  const branch = 'delivery/ueberpruefe-private-nummern';
  f.git('branch', branch, delivery.head);
  assert.equal((await run('pending-record', { artifactDir, file })).data?.status, 'captured');
  const result = await run('pending-publication-check', {
    delivery: { ...delivery, branch },
    texts: {},
  });
  assert.equal(result.error?.code, 'publication-private', JSON.stringify(result));
  assert.ok(!JSON.stringify(result).includes(branch));
  assert.deepEqual(result.error.details.matches, [
    { surface: 'branch', class: 'requirement-name' },
  ]);
});

// A captured record has no delivery attempts, so every candidate branch is checked against it.
function scenarioText(name, when, then) {
  return `### Scenario: ${name}\n\n${when.map((line) => `- WHEN ${line}`).join('\n')}\n${then.map((line) => `- THEN ${line}`).join('\n')}`;
}

function customChange(f, id, name, note, scenarios, text = f.billing) {
  return edit(
    'modify',
    id,
    `Base: ${hashOf(text, id)}`,
    `## ${id}: ${name}\n\n${note}\n\n${scenarios.join('\n\n')}\n`,
  );
}

async function capturedFixture(t, records) {
  const f = await fixture(t);
  const { run, delivery } = githubFixture(f);
  for (const [index, record] of records.entries()) {
    const edits = customChange(f, record.id, record.name, record.note ?? 'Keep it tidy.', [
      ...(record.scenarios ?? [scenarioText('Plain case', ['it starts'], ['it ends'])]),
    ]);
    const { artifactDir, file } = await f.plan(edits, `capture-${index}`);
    const captured = await run('pending-record', { artifactDir, file });
    assert.equal(captured.data?.status, 'captured', JSON.stringify(captured));
  }
  const check = (texts = {}, branch = delivery.branch) => {
    // Packed refs keep distinct branch spellings exact on case-insensitive recording hosts.
    f.git('pack-refs', '--all');
    try {
      f.git('rev-parse', '--verify', '--quiet', `refs/heads/${branch}`);
    } catch {
      f.git('branch', branch, delivery.head);
    }
    return run('pending-publication-check', { delivery: { ...delivery, branch }, texts });
  };
  return { f, run, delivery, check };
}

const matchKey = (match) => `${match.surface}:${match.index ?? ''}:${match.class}`;
function assertPrivate(result, expected, ...tokens) {
  const text = JSON.stringify(result);
  assert.equal(result.error?.code, 'publication-private', text);
  assert.deepEqual(result.error.details.matches.map(matchKey).sort(), expected.sort(), text);
  for (const token of tokens) assert.ok(!text.includes(token), `${token} leaked: ${text}`);
}
const assertClear = (result) => assert.deepEqual(result.data, { status: 'clear' });

test('publication check lets ordinary prose pass and blocks ids and 4-word phrases as whole word sequences', async (t) => {
  const { check } = await capturedFixture(t, [
    {
      id: 'BILL-001',
      name: 'Zorbel',
      note: 'Quibble frobnicates widgets today.',
      scenarios: [
        scenarioText(
          'Whitespace-only name',
          ['a blank name arrives'],
          ['the default name gets applied'],
        ),
        scenarioText('Surrounding whitespace', ['padding arrives'], ['padding is trimmed']),
      ],
    },
  ]);
  // The #1044 shape: 2-3 word scenario names and requirement name pass in commit and body.
  assertClear(
    await check({
      commits: ['fix: empty or whitespace-only name falls back to default', 'chore: zorbel'],
      body: 'surrounding whitespace is trimmed',
      title: 'fix: whitespace-only name',
      comments: ['please trim a blank name'],
    }),
  );
  // Ids block at any length and spelling that normalizes to the same words; a longer id does not.
  for (const id of ['Implements BILL-001', 'see bill 001 here', 'uses BILL_001 now']) {
    assertPrivate(await check({ body: id }), ['body::id'], 'BILL');
  }
  assertClear(await check({ body: 'Implements BILL-0012 and BILL-0011' }));
  // A 4-word `then` line blocks as a whole phrase, anywhere in a longer text; the words inside a
  // longer word do not.
  assertPrivate(
    await check({ commits: ['fix: one', 'fix: so the default name gets applied now'] }),
    ['commit:1:scenario-step'],
    'gets applied',
  );
  assertClear(await check({ commits: ['fix: the default name gets appliedx now'] }));
  assertClear(await check({ commits: ['fix: the default name gets'] }));
  // A 4-word requirement text line blocks; the whole text and each line are tokens.
  assertPrivate(
    await check({ comments: ['note: Quibble frobnicates widgets today.'] }),
    ['comment:0:requirement-text'],
    'Quibble',
  );
  assertClear(await check({ comments: ['note: Quibble frobnicates widgets'] }));
});

test('publication check blocks a 4-word requirement or scenario name as a phrase and passes 2-3 word names', async (t) => {
  const { check } = await capturedFixture(t, [
    {
      id: 'BILL-001',
      name: 'Gamma ledger rotation policy',
      scenarios: [
        scenarioText('Omega seal handling routine', ['it starts'], ['it ends']),
        scenarioText('Delta seal', ['it starts'], ['it ends']),
      ],
    },
  ]);
  assertPrivate(
    await check({ title: 'use the Gamma Ledger rotation policy' }),
    ['title::requirement-name'],
    'Gamma',
  );
  assertPrivate(
    await check({ body: 'about omega seal handling routine.' }),
    ['body::scenario-name'],
    'Omega',
  );
  assertClear(await check({ title: 'gamma ledger rotation', body: 'omega seal handling' }));
  assertClear(await check({ commits: ['delta seal', 'the delta seal is fine'] }));
  assertClear(
    await check({ body: 'omega seal handling routines and gamma ledger rotation policies' }),
  );
});

test('publication check matches a branch by slug segments and keeps ordinary branches clear', async (t) => {
  const { check } = await capturedFixture(t, [
    {
      id: 'BILL-001',
      name: 'Billing',
      scenarios: [
        scenarioText('Whitespace-only name', ['a blank name arrives'], ['the default applies']),
        scenarioText('Omega seal handling routine', ['a sealed batch arrives'], ['it ends']),
      ],
    },
  ]);
  // Passing branches are paired with blocking ones on the same record setup.
  assertPrivate(await check({}, 'feat/billing-export'), ['branch::requirement-name'], 'billing');
  // A scenario name or step of 4 or more words blocks a branch; 2-3 word ones pass below.
  assertPrivate(
    await check({}, 'feat/omega-seal-handling-routine'),
    ['branch::scenario-name'],
    'omega',
  );
  assertPrivate(await check({}, 'fix/a-sealed-batch-arrives'), ['branch::scenario-step'], 'sealed');
  assertPrivate(await check({}, 'feat/Billing-Export'), ['branch::requirement-name'], 'Billing');
  assertPrivate(await check({}, 'feat/BILL-001-export'), ['branch::id'], 'BILL');
  assertPrivate(await check({}, 'feat/bill-001'), ['branch::id'], 'bill-001');
  assertClear(await check({}, 'feat/rebilling'));
  assertClear(await check({}, 'feat/billings'));
  assertClear(await check({}, 'fix/whitespace-only-name'));
  assertClear(await check({}, 'feat/bill-0012'));
});

test('publication check blocks a branch with the slug of a requirement name of any length and a raw umlaut', async (t) => {
  const { check } = await capturedFixture(t, [{ id: 'BILL-001', name: 'Größe prüfen' }]);
  assertPrivate(await check({}, 'feat/groesse-pruefen'), ['branch::requirement-name'], 'prüfen');
  assertPrivate(await check({}, 'feat/GRÖSSE-PRÜFEN-now'), ['branch::requirement-name'], 'PRÜFEN');
  assertClear(await check({}, 'feat/groessen-pruefen'));
});

test('publication check blocks a hand-typed branch with a non-Latin requirement name', async (t) => {
  const { check } = await capturedFixture(t, [{ id: 'BILL-001', name: 'Оплата' }]);
  assertPrivate(await check({}, 'feat/оплата'), ['branch::requirement-name'], 'оплата');
  assertClear(await check({}, 'feat/other'));
});

test('publication check blocks no-space script tokens of any length in every surface', async (t) => {
  const { check } = await capturedFixture(t, [
    {
      id: 'BILL-001',
      name: 'Zorbel',
      note: 'ชำระเงินแล้ว',
      scenarios: [scenarioText('請求書', ['ปุ่มกด'], ['支払い完了'])],
    },
  ]);
  assertPrivate(
    await check({ commits: ['fix: 請求書 handling'], body: 'ok' }),
    ['commit:0:scenario-name'],
    '請求書',
  );
  assertPrivate(await check({ comments: ['x', 'ปุ่มกด'] }), ['comment:1:scenario-step'], 'ปุ่ม');
  assertPrivate(await check({ title: '支払い完了' }), ['title::scenario-step'], '支払い');
  assertPrivate(await check({ body: 'ชำระเงินแล้ว' }), ['body::requirement-text'], 'ชำระ');
  assertClear(await check({ title: 'plain title', body: 'plain body', comments: ['a'] }));
});

test('publication check blocks the generated branch of a name longer than 80 characters', async (t) => {
  const name =
    'Alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar';
  assert.ok(uncappedSlug(name).length > 80);
  const { check } = await capturedFixture(t, [{ id: 'BILL-001', name }]);
  const generated = `delivery/${slugify(name)}`;
  assertPrivate(await check({}, generated), ['branch::requirement-name'], 'alpha');
  // A shorter prefix of the generated slug is not the whole name and the same setup passes.
  assertClear(await check({}, 'delivery/alpha-bravo-charlie'));
});

test('uncapped slug equals slugify for inputs under 80 characters and slugify caps only the long ones', () => {
  for (const text of [
    'Überprüfe private Nummern',
    'Größe  prüfen!',
    '  Edge--hyphens  ',
    'Ünïcode ßtraße',
    '',
    'a'.repeat(79),
  ])
    assert.equal(uncappedSlug(text), slugify(text), text);
  const long = `${'abcd '.repeat(30)}end`;
  assert.ok(uncappedSlug(long).length > 80);
  assert.ok(slugify(long).length <= 80);
  assert.ok(uncappedSlug(long).startsWith(slugify(long)));
});

test('publication check reports the matches of every matching record in one refusal', async (t) => {
  const { check } = await capturedFixture(t, [
    { id: 'BILL-001', name: 'Private invoice sequence protocol' },
    { id: 'BILL-002', name: 'Hidden ledger rotation policy' },
  ]);
  const result = await check({
    commits: ['feat: use Private invoice sequence protocol'],
    comments: ['also hidden ledger rotation policy'],
    title: 'Implements BILL-002',
  });
  assertPrivate(
    result,
    ['commit:0:requirement-name', 'comment:0:requirement-name', 'title::id'],
    'ledger',
    'sequence',
  );
  assertClear(await check({ commits: ['feat: use invoice sequence'] }));
});

test('a machine line refuses as publication-private even when a record file is corrupt, and a corrupt file alone is invalid-record', async (t) => {
  const { f, check } = await capturedFixture(t, [{ id: 'BILL-001', name: 'Zorbel' }]);
  const directory = join(f.root, LOCK_DIRECTORY);
  const pending = (await readdir(directory)).find((name) => name.startsWith('pending-'));
  await writeFile(join(directory, pending), 'not json');
  const refused = await check({ body: 'Requirement deltas: pending' });
  assertPrivate(refused, ['body::machine-line'], 'Zorbel');
  const corrupt = await check({ body: 'plain' });
  assert.equal(corrupt.error?.code, 'invalid-record', JSON.stringify(corrupt));
  assert.equal(corrupt.error.details, undefined);
});

test('a record that fails token validation after an earlier match keeps the publication-private refusal', async (t) => {
  const forge = async (f, position) => {
    const directory = join(f.root, LOCK_DIRECTORY);
    const names = (await readdir(directory)).filter((name) => name.startsWith('pending-')).sort();
    const target = join(directory, names.at(position));
    const { value } = JSON.parse(await readFile(target, 'utf8'));
    const [delta] = value.snapshot.payload.members.deltas;
    delta.record.scenarios[0].when = 'not a list';
    value.payloadHash = digest(value.snapshot);
    await writeFile(target, canonicalJson({ value, version: digest(value) }));
    return delta.id;
  };
  const digest = (value) => createHash('sha256').update(canonicalJson(value)).digest('hex');
  const records = [
    { id: 'BILL-001', name: 'Private invoice sequence protocol' },
    { id: 'BILL-002', name: 'Hidden ledger rotation policy' },
  ];
  // Records are scanned in file-name order, so the forged last file is scanned after the valid
  // one has matched the title. Its own id stands alone in the body: the exact match list shows
  // that the forged record adds no match.
  const later = await capturedFixture(t, records);
  const forgedId = await forge(later.f, -1);
  const valid = records.find(({ id }) => id !== forgedId);
  const texts = { title: `feat: use ${valid.name}`, body: `Implements ${forgedId}` };
  assertPrivate(await later.check(texts), ['title::requirement-name'], valid.name, forgedId);
  // The forged record before any match is the record-level failure it always was.
  const earlier = await capturedFixture(t, records);
  await forge(earlier.f, 0);
  assert.equal((await earlier.check(texts)).error?.code, 'invalid-record');
});

// The refusal carries only the allowed surface, index and class values, never a token or excerpt.
test('publication matches keep only allowed fields and values', () => {
  assert.deepEqual(
    publicationMatches({
      matches: [
        { surface: 'body', class: 'id', token: 'BILL-001', excerpt: 'Implements BILL-001' },
        { surface: 'commit', index: 2, class: 'scenario-step', token: 'it ends' },
        { surface: 'title', index: 3, class: 'requirement-name' },
        { surface: 'comment', index: 0, class: 'machine-line' },
        { surface: 'readme', class: 'id' },
        { surface: 'body', class: 'excerpt' },
        { surface: 'commit', index: -1, class: 'id' },
        { surface: 'commit', index: 1.5, class: 'id' },
        { surface: 'commit', index: '1', class: 'id' },
        { surface: 'comment', class: 'id' },
        null,
      ],
    }),
    [
      { surface: 'body', class: 'id' },
      { surface: 'commit', index: 2, class: 'scenario-step' },
      { surface: 'title', class: 'requirement-name' },
      { surface: 'comment', index: 0, class: 'machine-line' },
    ],
  );
  assert.deepEqual(publicationMatches(undefined), []);
  assert.deepEqual(publicationMatches({ matches: 'body' }), []);
});

function block(id, name, language = 'en', note = 'Follow this requirement.') {
  return `## ${id}: ${name}\n\n${note}\n\n${language === 'de' ? GERMAN : ENGLISH}\n`;
}

function edit(operation, id, field, content = null) {
  return `### ${operation} ${id}\n\n${field}\n\n${content ? `\`\`\`markdown\n${content.trimEnd()}\n\`\`\`\n\n` : ''}`;
}

function hashOf(text, id) {
  return requirementHash(
    canonicalRecord(parseSpec(text).requirements.find((entry) => entry.id === id)),
  );
}

async function write(target, text) {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, text);
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'effective-flow-hidden-replay-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const fixtureHome = await mkdtemp(join(tmpdir(), 'effective-flow-hidden-home-'));
  t.after(() => rm(fixtureHome, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '--quiet',
    '--allow-empty',
    '-m',
    'fixture',
  );
  await write(join(root, '.git/info/exclude'), '.effective-flow/\n');
  await write(
    join(root, '.effective-flow/project-setup.md'),
    '# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |\n',
  );
  const system = (...parts) => join(root, HIDDEN_SYSTEM_DIR, ...parts);
  const bill1 = block('BILL-001', 'Invoice numbers follow a sequence');
  const bill2 = block('BILL-002', 'Posted invoices are immutable');
  const billing = `# Billing\n\n${bill1}\n${bill2}`;
  await write(system(BILLING), billing);
  await write(system(INDEX), '# Fixture\n\n## Glossary\n\n## Architecture\n\n## Decisions\n');
  const head = git('rev-parse', 'HEAD');
  const input = { cwd: root, tool: 'build', artifactDir: 'docs/plan' };
  const delivery = { route: 'pr', repository: REPOSITORY, target: 'main', branch: 'feature', head };
  const stub = { state: 'open', target: 'main', errors: false, number: 7 };
  const observed = new Map();
  const realRunner = createProcessRunner();
  const deps = {
    runner: (call) =>
      realRunner({
        ...call,
        env: { ...call.env, HOME: fixtureHome, XDG_CONFIG_HOME: join(fixtureHome, '.config') },
      }),
    observeDelivery: async ({ delivery: candidate, number }) => {
      if (stub.errors) throw new Error('offline');
      const state = observed.get(candidate.branch) ?? stub;
      return {
        ...candidate,
        ...state,
        number: state.number ?? number,
        mergedAt: state.mergedAt ?? 1000,
      };
    },
  };
  async function plan(edits, name = 'demo', base = '**Base branch:** origin/main\n\n') {
    const file = `docs/plan/2026-12-14-${name}.md`;
    const deltaSection = edits === null ? '' : `## Requirement deltas\n\n${edits}\n`;
    const text = `# Delivery\n\n${base}## Approval view\n\n**Intent:** Change billing.\n\n${deltaSection}## Requirement\n\nShip it.\n`;
    await write(join(root, file), text);
    const receipt = await approval(
      'receipt-write',
      {
        cwd: root,
        kind: 'plan',
        artifactDir: input.artifactDir,
        file,
        hiddenMode: true,
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: approvalViewFromText(text, { kind: 'plan' }).digest,
      },
      deps,
    );
    assert.equal(receipt.ok, true, JSON.stringify(receipt));
    return { ...input, file, delivery };
  }
  const change = (id, name, text = billing) =>
    edit(
      'modify',
      id,
      `Base: ${hashOf(text, id)}`,
      block(id, name, 'en', 'Follow the approved requirement.'),
    );
  async function record(planInput, activeDeps = deps) {
    const recorded = await recordHiddenDeltas(planInput, activeDeps);
    return { ...input, ...recorded, number: stub.number };
  }
  const run = (operation, selector, options = {}) =>
    processHiddenDelivery(operation, selector, { ...deps, ...options });
  return {
    root,
    git,
    system,
    input,
    delivery,
    stub,
    observed,
    deps,
    plan,
    billing,
    change,
    record,
    run,
  };
}

function commit(f, ...args) {
  return f.git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args);
}

test('CLI requires an exact first PR head and accepts a verified descendant after binding', async (t) => {
  const f = await fixture(t);
  const forge = githubFixture(f);
  const { run, state, delivery } = forge;
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'Bound delivery'));
  const recorded = await run('pending-record', { artifactDir, file, delivery });
  assert.equal(recorded.data?.status, 'recorded', JSON.stringify(recorded));
  const { key, attemptId } = recorded.data;
  const descendant = commit(
    f,
    'commit-tree',
    f.git('rev-parse', 'HEAD^{tree}'),
    '-p',
    delivery.head,
    '-m',
    'descendant',
  );
  state.head.sha = descendant;
  assert.equal(
    (await run('pending-bind', { key, attemptId, number: 7 })).error?.code,
    'delivery-lineage',
  );
  state.head.sha = delivery.head;
  assert.equal((await run('pending-bind', { key, attemptId, number: 7 })).data?.status, 'bound');
  state.head.sha = descendant;
  const precheck = await run('pending-check', {
    number: 7,
    expectedHead: descendant,
    expectedTarget: 'main',
  });
  assert.equal(precheck.data?.status, 'passed', JSON.stringify(precheck));
  assert.equal(precheck.data.observation.head, descendant);
});

test('CLI refuses a plan without a Base branch on a PR and accepts no-delta local delivery', async (t) => {
  const f = await fixture(t);
  const { run, delivery } = githubFixture(f);
  const { artifactDir, file } = await f.plan(null, 'no-base', '');
  const rejected = await run('pending-record', { artifactDir, file, delivery });
  assert.equal(rejected.error?.code, 'unexpected-base', JSON.stringify(rejected));
  const kept = await run('pending-record', {
    artifactDir,
    file,
    delivery: { ...delivery, route: 'keep' },
  });
  assert.equal(kept.data?.noDelta, true, JSON.stringify(kept));
  const { key, attemptId } = kept.data;
  const checked = await run('pending-check', { key, attemptId });
  assert.equal(checked.data?.status, 'no-delta', JSON.stringify(checked));
});

test('records a real 8a approval and replays English, German, retirement and the index exactly once', async (t) => {
  const f = await fixture(t);
  const plan = await f.plan(
    f.change('BILL-001', 'Invoice numbers carry a prefix') +
      edit('remove', 'BILL-002', `Base: ${hashOf(f.billing, 'BILL-002')}`) +
      edit('add', 'EXP-001', 'Capability: exports', block('EXP-001', 'Export files use UTF-8')) +
      edit('add', 'ARC-001', 'Capability: archive', block('ARC-001', 'Archive sind lesbar', 'de')),
  );
  const key = await f.record(plan);
  assert.equal((await bindHiddenDeltas(key, f.deps)).status, 'bound');
  assert.equal((await f.run('precheck', key)).status, 'passed');
  await assert.rejects(f.run('merge', key), { code: 'unqualified-merge-route' });
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  f.stub.state = 'merged';
  const result = await f.run('replay', key);
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.touched, [BILLING, EXPORTS, 'specs/archive.md', INDEX]);
  assert.match(await readFile(f.system(BILLING), 'utf8'), /## Retired\n\n- BILL-002/);
  assert.match(
    await readFile(f.system('specs/archive.md'), 'utf8'),
    /Szenario[\s\S]*WENN[\s\S]*DANN/,
  );
  assert.match(await readFile(f.system(EXPORTS), 'utf8'), /Scenario[\s\S]*WHEN[\s\S]*THEN/);
  assert.match(await readFile(f.system(INDEX), 'utf8'), /\(specs\/archive\.md\)/);
  assert.equal((await f.run('replay', key)).status, 'completed');
  assert.equal((await bindHiddenDeltas(key, f.deps)).status, 'completed');
  assert.equal((await recordHiddenDeltas(plan, f.deps)).status, 'completed');
  const names = await readdir(join(f.root, LOCK_DIRECTORY));
  assert.equal(names.filter((name) => name.startsWith('pending-')).length, 0);
  assert.equal(names.filter((name) => name.startsWith('receipt-')).length, 1);
});

// Invariant: in hidden mode the replay of the first plan's deltas ends the pre-implementation
// state, as standard-mode `apply` does at archival; a `## State` naming another plan stays.
test('replay clears a hidden entry state that names the replayed plan and keeps any other', async (t) => {
  for (const names of [true, false]) {
    const f = await fixture(t);
    const file = 'docs/plan/2026-12-14-demo.md';
    const target = posix.relative(
      HIDDEN_SYSTEM_DIR,
      names ? file : 'docs/plan/2026-12-14-other.md',
    );
    const entry = `# Fixture\n\n## State\n\nPre-implementation — first plan: [Demo](${target})\n\n## Glossary\n\n## Architecture\n\n## Decisions\n`;
    await write(f.system(INDEX), entry);
    const plan = await f.plan(f.change('BILL-001', 'Invoice numbers carry a prefix'));
    const key = await f.record(plan);
    assert.equal((await bindHiddenDeltas(key, f.deps)).status, 'bound');
    f.stub.state = 'merged';
    const result = await f.run('replay', key);
    assert.equal(result.status, 'completed');
    const after = await readFile(f.system(INDEX), 'utf8');
    if (names) {
      assert.deepEqual(result.touched, [BILLING, INDEX]);
      assert.equal(after, '# Fixture\n\n## Glossary\n\n## Architecture\n\n## Decisions\n');
    } else {
      assert.deepEqual(result.touched, [BILLING]);
      assert.equal(after, entry);
    }
  }
});

test('an approval read cannot authorize a different snapshot read during recording', async (t) => {
  const f = await fixture(t);
  const plan = await f.plan(f.change('BILL-001', 'First approved text'));
  await assert.rejects(
    recordHiddenDeltas(plan, {
      ...f.deps,
      async readPlan() {
        const file = join(f.root, plan.file);
        const changed = (await readFile(file, 'utf8')).replace('First approved text', 'Changed');
        await writeFile(file, changed);
        return changed;
      },
    }),
    { code: 'approval-mismatch' },
  );
  assert.deepEqual(await listHiddenDeltas(f.input, f.deps), []);
});

test('an interrupted journal resumes after each write and after final verification', async (t) => {
  for (const stop of [BILLING, EXPORTS, INDEX, 'receipt']) {
    await t.test(stop, async (t) => {
      const f = await fixture(t);
      const key = await f.record(
        await f.plan(
          f.change('BILL-001', 'Invoice numbers carry a prefix') +
            edit('add', 'EXP-001', 'Capability: exports', block('EXP-001', 'Exports use UTF-8')),
        ),
      );
      f.stub.state = 'merged';
      await assert.rejects(
        f.run('replay', key, {
          afterSpecWrite(relative) {
            if (relative === stop) throw new Error('interrupted');
          },
          beforeReplayReceipt() {
            if (stop === 'receipt') throw new Error('interrupted');
          },
        }),
        /interrupted/,
      );
      const [pending] = await listHiddenDeltas(f.input, f.deps);
      assert.deepEqual(pending.files, [BILLING, EXPORTS, INDEX]);
      assert.equal((await f.run('replay', key)).status, 'completed');
      assert.match(await readFile(f.system(INDEX), 'utf8'), /specs\/exports\.md/);
    });
  }
});

test('a proven write claim recovers an interruption between moving the original and linking output', async (t) => {
  const f = await fixture(t);
  const key = await f.record(await f.plan(f.change('BILL-001', 'Invoice numbers carry a prefix')));
  f.stub.state = 'merged';
  await assert.rejects(
    f.run('replay', key, {
      beforeSpecWrite() {
        throw new Error('interrupted');
      },
    }),
    /interrupted/,
  );
  const directory = join(f.root, LOCK_DIRECTORY);
  const pendingFile = (await readdir(directory)).find((name) => name.startsWith('pending-'));
  const { value } = JSON.parse(await readFile(join(directory, pendingFile), 'utf8'));
  await rename(
    f.system(BILLING),
    f.system('specs', `.hidden-delta-${value.journal.nonce}-forward-billing.md.aside`),
  );
  assert.equal((await f.run('replay', key)).status, 'completed');
  assert.match(await readFile(f.system(BILLING), 'utf8'), /carry a prefix/);
});

test('divergence preserves intervening edits and the confirmed rollback restores matching outputs', async (t) => {
  const f = await fixture(t);
  const key = await f.record(
    await f.plan(
      f.change('BILL-001', 'Invoice numbers carry a prefix') +
        edit('add', 'EXP-001', 'Capability: exports', block('EXP-001', 'Exports use UTF-8')),
    ),
  );
  f.stub.state = 'merged';
  await assert.rejects(
    f.run('replay', key, {
      afterSpecWrite(relative) {
        if (relative === EXPORTS) throw new Error('interrupted');
      },
    }),
    /interrupted/,
  );
  const intervening = '# Edited capability index\n';
  await writeFile(f.system(INDEX), intervening);
  await assert.rejects(f.run('replay', key), { code: 'diverged' });
  const selector = { ...key, action: 'rollback' };
  const { version, files } = await cleanHiddenDeltas(selector, f.deps);
  assert.ok(files.find((entry) => entry.path === INDEX).diverged);
  await assert.rejects(
    cleanHiddenDeltas({ ...selector, action: 'forward', confirmVersion: version }, f.deps),
    { code: 'preview-changed' },
  );
  const updatedIndex = '# Edited capability index again\n';
  await writeFile(f.system(INDEX), updatedIndex);
  await assert.rejects(cleanHiddenDeltas({ ...selector, confirmVersion: version }, f.deps), {
    code: 'preview-changed',
  });
  assert.match(await readFile(f.system(BILLING), 'utf8'), /carry a prefix/);
  const fresh = await cleanHiddenDeltas(selector, f.deps);
  await assert.rejects(cleanHiddenDeltas({ ...selector, confirmVersion: fresh.version }, f.deps), {
    code: 'diverged',
  });
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  await assert.rejects(readFile(f.system(EXPORTS), 'utf8'), { code: 'ENOENT' });
  assert.equal(await readFile(f.system(INDEX), 'utf8'), updatedIndex);
});

test('concurrent replay is busy and a pending journal blocks a different ID in the same file', async (t) => {
  const f = await fixture(t);
  const first = await f.record(
    await f.plan(f.change('BILL-001', 'Invoice numbers carry a prefix')),
  );
  const second = await f.record({
    ...(await f.plan(f.change('BILL-002', 'Only posted invoices are immutable'), 'second')),
    delivery: { ...f.delivery, branch: 'second' },
  });
  f.stub.state = 'merged';
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const running = f.run('replay', first, {
    async beforeSpecWrite() {
      entered.resolve();
      await release.promise;
      throw new Error('interrupted');
    },
  });
  try {
    await Promise.race([entered.promise, running]);
    await assert.rejects(f.run('replay', second), { code: 'busy' });
  } finally {
    release.resolve();
    await assert.rejects(running, /interrupted/);
  }
  await assert.rejects(f.run('replay', second), { code: 'journal-overlap' });
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
});

test('a journal can resume after a disjoint replay has completed', async (t) => {
  const f = await fixture(t);
  const exports = block('EXP-001', 'Exports use an uncompressed file');
  await writeFile(f.system(EXPORTS), `# Exports\n\n${exports}`);
  const billing = await f.record(
    await f.plan(f.change('BILL-001', 'Invoice numbers carry a prefix')),
  );
  const exported = await f.record({
    ...(await f.plan(f.change('EXP-001', 'Exports use UTF-8', exports), 'second')),
    delivery: { ...f.delivery, branch: 'second' },
  });
  f.stub.state = 'merged';
  await assert.rejects(
    f.run('replay', billing, {
      beforeReplayReceipt() {
        throw new Error('interrupted');
      },
    }),
    /interrupted/,
  );
  assert.equal((await f.run('replay', exported)).status, 'completed');
  assert.equal((await f.run('replay', billing)).status, 'completed');
  assert.match(await readFile(f.system(BILLING), 'utf8'), /carry a prefix/);
  assert.match(await readFile(f.system(EXPORTS), 'utf8'), /use UTF-8/);
});

test('stale, unavailable and retargeted deliveries preserve specs, and a linked repair supersedes stale work', async (t) => {
  const f = await fixture(t);
  const key = await f.record(await f.plan(f.change('BILL-001', 'Original delivery')));
  await bindHiddenDeltas(key, f.deps);
  const intervening = f.billing.replace(
    'Invoice numbers follow a sequence',
    'Invoice numbers changed locally',
  );
  await writeFile(f.system(BILLING), intervening);
  f.stub.state = 'merged';
  f.stub.target = 'elsewhere';
  await assert.rejects(f.run('replay', key), { code: 'unexpected-base' });
  f.stub.target = 'main';
  f.stub.errors = true;
  await assert.rejects(f.run('replay', key), { code: 'delivery-unverified' });
  f.stub.errors = false;
  await assert.rejects(f.run('replay', key), { code: 'delta-base-stale' });
  assert.equal(await readFile(f.system(BILLING), 'utf8'), intervening);
  const replacement = await f.plan(
    f.change('BILL-001', 'Repaired delivery', intervening),
    'repair',
  );
  const { key: repairKey, attemptId } = await recordHiddenDeltas(
    {
      ...replacement,
      supersedes: key.key,
      delivery: { ...f.delivery, branch: 'repair' },
    },
    f.deps,
  );
  assert.equal(
    (await f.run('replay', { ...f.input, key: repairKey, attemptId, number: 7 })).status,
    'completed',
  );
  const records = await listHiddenDeltas(f.input, f.deps);
  assert.equal(records.find((record) => record.key === key.key).status, 'superseded');
});

test('discard checks the previewed version and a fresh observation of every PR binding', async (t) => {
  const f = await fixture(t);
  const key = await f.record(await f.plan(f.change('BILL-001', 'Original delivery')));
  await bindHiddenDeltas(key, f.deps);
  f.stub.state = 'closed';
  const selector = { ...key, action: 'discard' };
  const { version } = await cleanHiddenDeltas(selector, f.deps);
  f.stub.state = 'open';
  await assert.rejects(cleanHiddenDeltas({ ...selector, confirmVersion: version }, f.deps), {
    code: 'discard-unconfirmed',
  });
  f.stub.state = 'closed';
  assert.equal(
    (await cleanHiddenDeltas({ ...selector, confirmVersion: version }, f.deps)).status,
    'discarded',
  );
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  f.stub.state = 'open';
  const [suppressed] = await listHiddenDeltas({ ...f.input, observe: true }, f.deps);
  assert.equal(suppressed.status, 'discarded');
  assert.equal(suppressed.attempts[0].state, 'open');
  f.stub.state = 'merged';
  assert.equal((await f.run('replay', key)).status, 'completed');
  assert.match(await readFile(f.system(BILLING), 'utf8'), /Original delivery/);
});

test('a timed-out qualified merge blocks overlapping delivery until its confirmed replay', async (t) => {
  const f = await fixture(t);
  const first = await f.record(await f.plan(f.change('BILL-001', 'Original delivery')));
  const laterPlan = await f.plan(f.change('BILL-001', 'Later delivery'), 'later');
  const second = await f.record({
    ...laterPlan,
    delivery: { ...f.delivery, branch: 'later' },
  });
  f.observed.set('later', { state: 'open', number: 7 });
  let dispatched = 0;
  const options = {
    async qualifyDelivery({ delivery, observation }) {
      return delivery.head === observation.head && delivery.target === observation.target;
    },
    async mutateDelivery({ delivery, mergeAttempt }) {
      dispatched += 1;
      assert.equal(mergeAttempt.head, delivery.head);
      assert.equal(mergeAttempt.target, delivery.target);
      assert.equal(mergeAttempt.number, 7);
      // The verification read is unavailable after a dispatched merge.
      f.stub.errors = true;
      throw new Error('timeout');
    },
  };
  await assert.rejects(f.run('merge', first, options), { code: 'delivery-unverified' });
  f.stub.errors = false;
  await assert.rejects(f.run('merge', second, options), { code: 'delivery-unresolved' });
  assert.equal(dispatched, 1);
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  f.stub.state = 'merged';
  assert.equal((await f.run('replay', first)).status, 'completed');
  f.observed.set('later', { state: 'merged', number: 7 });
  await assert.rejects(f.run('replay', second), { code: 'delta-base-stale' });
});

test('a qualified forge double refuses a changed head or target at the mutation boundary', async (t) => {
  for (const [field, changed] of [
    ['head', 'a'.repeat(40)],
    ['target', 'alternate'],
  ]) {
    await t.test(field, async (t) => {
      const f = await fixture(t);
      const key = await f.record(await f.plan(f.change('BILL-001', 'Qualified delivery')));
      const forge = { head: f.delivery.head, target: f.delivery.target, merged: false };
      await assert.rejects(
        f.run('merge', key, {
          async qualifyDelivery({ observation }) {
            assert.equal(observation.head, forge.head);
            assert.equal(observation.target, forge.target);
            return true;
          },
          async mutateDelivery({ mergeAttempt }) {
            forge[field] = changed;
            if (forge.head !== mergeAttempt.head || forge.target !== mergeAttempt.target)
              return { mutation: 'none', code: 'STALE_WRITE' };
            forge.merged = true;
          },
        }),
        { code: 'STALE_WRITE' },
      );
      assert.equal(forge.merged, false);
      assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
      const [pending] = await listHiddenDeltas(f.input, f.deps);
      assert.equal(pending.status, 'pending');
      assert.equal(pending.attempts[0].mergeAttempt, null);
    });
  }
});

test('cleanup previews replay without writes and requires the same fresh delivery at confirmation', async (t) => {
  const f = await fixture(t);
  const key = await f.record(await f.plan(f.change('BILL-001', 'Original delivery')));
  const selector = { ...key, action: 'replay' };
  f.stub.state = 'merged';
  const preview = await cleanHiddenDeltas(selector, f.deps);
  assert.equal(preview.status, 'confirm-replay');
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  f.stub.mergedAt = 2000;
  await assert.rejects(
    cleanHiddenDeltas({ ...selector, confirmVersion: preview.version }, f.deps),
    {
      code: 'preview-changed',
    },
  );
  const fresh = await cleanHiddenDeltas(selector, f.deps);
  assert.equal(
    (await cleanHiddenDeltas({ ...selector, confirmVersion: fresh.version }, f.deps)).status,
    'completed',
  );
});

test('replacing a closed PR retains the older binding and reports an open duplicate', async (t) => {
  const f = await fixture(t);
  const plan = await f.plan(f.change('BILL-001', 'Original delivery'));
  const first = await f.record(plan);
  await bindHiddenDeltas(first, f.deps);
  const states = new Map([
    [7, 'closed'],
    [8, 'open'],
  ]);
  const deps = {
    ...f.deps,
    async observeDelivery({ delivery, number }) {
      return { ...delivery, number, state: states.get(number) ?? 'unknown' };
    },
  };
  const replacement = await recordHiddenDeltas({ ...plan, retryClosed: true }, deps);
  assert.notEqual(replacement.attemptId, first.attemptId);
  await bindHiddenDeltas({ ...f.input, ...replacement, number: 8 }, deps);
  states.set(7, 'merged');
  assert.equal((await processHiddenDelivery('replay', first, deps)).status, 'completed');
  const [record] = await listHiddenDeltas({ ...f.input, observe: true }, deps);
  assert.deepEqual(
    record.attempts.map(({ state, duplicate }) => [state, duplicate]),
    [
      ['merged', false],
      ['open', true],
    ],
  );
});

test('a modified pending payload fails its guarded integrity check', async (t) => {
  const f = await fixture(t);
  const key = await f.record(await f.plan(f.change('BILL-001', 'Original delivery')));
  const directory = join(f.root, LOCK_DIRECTORY);
  const name = (await readdir(directory)).find((candidate) => candidate.startsWith('pending-'));
  const file = join(directory, name);
  await writeFile(file, (await readFile(file, 'utf8')).replace('Original delivery', 'Tampered'));
  f.stub.state = 'merged';
  await assert.rejects(f.run('replay', key), { code: 'invalid-record' });
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
});

test('a local merge binds the actual ref transition and rejects stale specs after the merge', async (t) => {
  const f = await fixture(t);
  const old = f.delivery.head;
  const head = f.git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit-tree',
    f.git('rev-parse', 'HEAD^{tree}'),
    '-p',
    old,
    '-m',
    'delivery',
  );
  const plan = await f.plan(f.change('BILL-001', 'Original delivery'));
  const delivery = { ...f.delivery, route: 'local-merge', expectedOld: old, head };
  const record = await recordHiddenDeltas({ ...plan, delivery }, f.deps);
  const edited = f.billing.replace('Invoice numbers follow a sequence', 'Another local revision');
  const after = {
    ...f.deps,
    async observeDelivery({ delivery }) {
      const current = f.git('rev-parse', 'refs/heads/main');
      return {
        ...delivery,
        number: null,
        state:
          current === delivery.head
            ? 'delivered'
            : current === delivery.expectedOld
              ? 'not-delivered'
              : 'unknown',
      };
    },
    async qualifyDelivery({ delivery }) {
      return f.git('rev-parse', 'refs/heads/main') === delivery.expectedOld;
    },
    async mutateDelivery({ mergeAttempt }) {
      f.git(
        'update-ref',
        `refs/heads/${mergeAttempt.target}`,
        mergeAttempt.head,
        mergeAttempt.expectedOld,
      );
      await writeFile(f.system(BILLING), edited);
    },
  };
  await assert.rejects(processHiddenDelivery('merge', { ...f.input, ...record }, after), {
    code: 'delta-base-stale',
  });
  assert.equal(f.git('rev-parse', 'refs/heads/main'), head);
  assert.equal(await readFile(f.system(BILLING), 'utf8'), edited);
  const [pending] = await listHiddenDeltas(f.input, after);
  assert.equal(pending.status, 'pending');
  assert.deepEqual(pending.files, []);
});

test('a symlink in the hidden layout prevents replay before any spec write', async (t) => {
  const f = await fixture(t);
  const key = await f.record(await f.plan(f.change('BILL-001', 'Original delivery')));
  f.stub.state = 'merged';
  const outside = join(f.root, 'outside');
  await rename(f.system('specs'), outside);
  await symlink(outside, f.system('specs'));
  await assert.rejects(f.run('replay', key), { code: 'spec-unreadable' });
  assert.equal(await readFile(join(outside, 'billing.md'), 'utf8'), f.billing);
});

test('complete empty discovery permits replacing an unpublished attempt and checking overlaps', async (t) => {
  const f = await fixture(t);
  const { run, state, reads, delivery } = githubFixture(f);
  const first = await f.plan(f.change('BILL-001', 'Unpublished delivery'));
  const { data: old } = await run('pending-record', {
    artifactDir: first.artifactDir,
    file: first.file,
    delivery,
  });
  const newHead = commit(
    f,
    'commit-tree',
    f.git('rev-parse', 'HEAD^{tree}'),
    '-p',
    delivery.head,
    '-m',
    'retry',
  );
  f.git('branch', '-f', delivery.branch, newHead);
  const replace = () =>
    run('pending-record', { key: old.key, delivery: { ...delivery, head: newHead } });
  reads.listFailed = true;
  assert.equal((await replace()).error?.code, 'delivery-unverified');
  reads.listFailed = false;
  reads.list = [{ ...state, head: { ref: 'feature' } }];
  assert.equal((await replace()).error?.code, 'delivery-unverified');
  reads.list = [];
  const replacement = await replace();
  assert.equal(replacement.data?.status, 'recorded', JSON.stringify(replacement));
  assert.notEqual(replacement.data.attemptId, old.attemptId);
  assert.equal(
    (await run('pending-list', { observe: true })).data.records[0].attempts.at(-1).state,
    'not-delivered',
  );

  const later = await f.plan(f.change('BILL-001', 'Independent delivery'), 'another');
  f.git('branch', 'other', delivery.head);
  state.head.ref = 'other';
  const { data: next } = await run('pending-record', {
    artifactDir: later.artifactDir,
    file: later.file,
    delivery: { ...delivery, branch: 'other' },
  });
  assert.equal(
    (await run('pending-bind', { key: next.key, attemptId: next.attemptId, number: 7 })).data
      ?.status,
    'bound',
  );
  assert.equal(
    (await run('pending-check', { number: 7, expectedHead: delivery.head, expectedTarget: 'main' }))
      .data?.status,
    'passed',
  );
});

for (const primaryRemains of [false, true]) {
  test(`pending-unlock recovers an abandoned recovery lock (primary remains: ${primaryRemains})`, async (t) => {
    const f = await fixture(t);
    await f.record(await f.plan(f.change('BILL-001', 'Original delivery')));
    const directory = join(f.root, LOCK_DIRECTORY);
    const record = (await readdir(directory)).find((name) => name.startsWith('pending-'));
    const {
      value: { localRepository },
    } = JSON.parse(await readFile(join(directory, record), 'utf8'));
    const namespace = process.platform === 'linux' ? await readlink('/proc/self/ns/pid') : 'host';
    const deadPid = Number(
      execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }),
    );
    const lockFile = async (name, ownerPid, nonce) => {
      const value = {
        schema: 1,
        localRepository,
        ownerDomain: `${hostname()}:${namespace}`,
        ownerPid,
        nonce,
      };
      const version = createHash('sha256').update(canonicalJson(value)).digest('hex');
      await writeFile(join(directory, name), canonicalJson({ value, version }), { mode: 0o600 });
      return version;
    };
    if (primaryRemains) {
      await lockFile('lock.json', deadPid, 'primary');
      await link(
        join(directory, 'lock.json'),
        join(directory, '.hidden-delta-lock-0000000000000001.tmp'),
      );
    }
    await lockFile('recovery.json', process.pid, 'live');
    const run = command(f);
    const alias = join(directory, 'foreign-alias');
    await link(join(directory, 'recovery.json'), alias);
    assert.equal((await run('pending-unlock')).error?.code, 'unsafe-record');
    await rm(alias);
    await link(
      join(directory, 'recovery.json'),
      join(directory, '.hidden-delta-lock-0000000000000002.tmp'),
    );
    assert.equal((await run('pending-unlock')).data?.status, 'busy');
    const recoveryVersion = await lockFile('recovery.json', deadPid, 'orphan');
    const preview = await run('pending-unlock');
    assert.deepEqual(preview.data, {
      status: 'confirm-unlock',
      version: recoveryVersion,
      lock: 'recovery',
    });
    const currentVersion = await lockFile('recovery.json', deadPid, 'changed');
    assert.equal(
      (await run('pending-unlock', { confirmVersion: recoveryVersion })).error?.code,
      'preview-changed',
    );
    const cleared = await run('pending-unlock', { confirmVersion: currentVersion });
    assert.equal(cleared.data?.status, primaryRemains ? 'recovery-cleared' : 'unlocked');
    assert.ok(!(await readdir(directory)).includes('recovery.json'));
    if (primaryRemains) {
      const primary = await run('pending-unlock');
      assert.equal(primary.data?.lock, 'delivery');
      assert.equal(
        (await run('pending-unlock', { confirmVersion: primary.data.version })).data?.status,
        'unlocked',
      );
    }
    assert.ok(!(await readdir(directory)).includes('lock.json'));
  });
}

test('CLI resolves an unbound retargeted PR and replays only the historical merge target', async (t) => {
  const f = await fixture(t);
  const { run, state, reads, delivery } = githubFixture(f);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'Historical delivery'));
  const captured = await run('pending-record', { artifactDir, file });
  assert.equal(captured.data?.status, 'captured', JSON.stringify(captured));
  await rename(join(f.root, file), join(f.root, `${file}.archived`));
  const { data: attached } = await run('pending-record', { key: captured.data.key, delivery });
  assert.equal(attached?.status, 'recorded');
  const identity = { number: state.number, expectedHead: delivery.head };
  state.base.ref = 'other';
  const retargeted = await run('pending-check', { ...identity, expectedTarget: 'other' });
  assert.equal(retargeted.error?.code, 'unexpected-base', JSON.stringify(retargeted));
  state.base.ref = 'main';
  const refused = await run('pending-merge', {
    ...identity,
    expectedTarget: 'main',
    mergeMethod: 'squash',
  });
  assert.equal(refused.error?.code, 'unqualified-merge-route', JSON.stringify(refused));
  assert.equal(reads.merge, 0);
  state.state = 'closed';
  state.merged = true;
  state.merged_at = '2026-12-15T12:00:00Z';
  state.merge_commit_sha = delivery.head;
  reads.historicalTarget = null;
  assert.equal(
    (await run('replay', { number: state.number })).error?.code,
    'merge-target-unverified',
  );
  reads.historicalTarget = 'other';
  assert.equal((await run('replay', { number: state.number })).error?.code, 'unexpected-base');
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  reads.historicalTarget = 'refs/heads/main';
  state.base.ref = 'other';
  const replayed = await run('replay', { number: state.number });
  assert.equal(replayed.data?.status, 'completed', JSON.stringify(replayed));
  assert.match(await readFile(f.system(BILLING), 'utf8'), /Historical delivery/);
  assert.equal(reads.history, 3);
});

test('CLI authorizes only a fresh no-delta PR receipt and holds the lock through merge', async (t) => {
  const f = await fixture(t);
  const { run, state, reads, delivery } = githubFixture(f);
  const identity = { number: state.number, expectedHead: delivery.head, expectedTarget: 'main' };
  assert.equal((await run('pending-check', identity)).error?.code, 'receipt-missing');
  const noChange = {
    head: delivery.head,
    verification: 'no-normative-change',
    documentationSync: 'no-normative-change',
  };
  const result = await run('pending-record', { delivery, noChange });
  assert.equal(result.data?.noDelta, true, JSON.stringify(result));
  const { key, attemptId } = result.data;
  assert.equal(
    (await run('pending-bind', { key, attemptId, number: state.number })).data?.status,
    'bound',
  );
  assert.equal((await run('pending-check', identity)).data?.status, 'no-delta');
  state.head.sha = 'b'.repeat(40);
  const changed = await run('pending-merge', {
    ...identity,
    expectedHead: state.head.sha,
    mergeMethod: 'squash',
  });
  assert.equal(changed.error?.code, 'no-delta-stale', JSON.stringify(changed));
  assert.equal(reads.merge, 0);
  state.head.sha = delivery.head;
  reads.statusTarget = 'other';
  const retargeted = await run('pending-merge', { ...identity, mergeMethod: 'squash' });
  assert.equal(retargeted.error?.code, 'STALE_WRITE', JSON.stringify(retargeted));
  assert.equal(reads.merge, 0);
  reads.statusTarget = 'main';
  reads.onMerge = async () => {
    assert.equal((await run('pending-record', { delivery, noChange })).error?.code, 'busy');
  };
  const merged = await run('pending-merge', { ...identity, mergeMethod: 'squash' });
  assert.equal(merged.data?.status, 'no-delta-merge', JSON.stringify(merged));
  assert.equal(reads.merge, 1);
});

test('CLI replays an in-place commit only when its new parent and staged tree match', async (t) => {
  const f = await fixture(t);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'In-place delivery'));
  const run = command(f);
  f.git('switch', '-qc', 'local-work');
  const delivery = { route: 'in-place', branch: 'local-work', target: 'local-work' };
  const captured = await run('pending-record', { artifactDir, file });
  const unrelated = await run('pending-record', {
    key: captured.data.key,
    delivery: { ...delivery, head: f.delivery.head },
  });
  assert.equal(unrelated.error?.code, 'delivery-unverified');
  await write(join(f.root, 'implementation.txt'), 'delivery\n');
  f.git('add', 'implementation.txt');
  const index = await readFile(join(f.root, '.git', 'index'));
  const recorded = await run('pending-record', {
    key: captured.data.key,
    delivery,
  });
  assert.equal(recorded.data?.status, 'recorded', JSON.stringify(recorded));
  assert.deepEqual(await readFile(join(f.root, '.git', 'index')), index);
  const { key, attemptId } = recorded.data;
  assert.equal((await run('pending-bind', { key, attemptId })).error?.code, 'delivery-unverified');
  f.git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'delivery',
  );
  assert.equal((await run('pending-bind', { key, attemptId })).data?.status, 'bound');
  const replayed = await run('replay', { key, attemptId });
  assert.equal(replayed.data?.status, 'completed', JSON.stringify(replayed));
  assert.match(await readFile(f.system(BILLING), 'utf8'), /In-place delivery/);
});

test('CLI records literal uncommitted in-place endpoints without touching the actual index', async (t) => {
  const f = await fixture(t);
  const run = command(f);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'Handed back'));
  const literalPath = ':(glob)*.txt';
  await write(join(f.root, 'deleted.txt'), 'delete this\n');
  f.git('add', 'deleted.txt');
  commit(f, 'commit', '-qm', 'baseline file');
  const expectedParent = f.git('rev-parse', 'HEAD');
  await rm(join(f.root, 'deleted.txt'));
  await write(join(f.root, literalPath), 'working delivery\n');
  await write(join(f.root, 'unrelated.txt'), 'unrelated\n');
  f.git('add', 'unrelated.txt');
  const index = await readFile(join(f.root, '.git', 'index'));
  const delivery = {
    route: 'in-place',
    branch: 'main',
    target: 'main',
    expectedParent,
    ownedPaths: [literalPath, 'deleted.txt'],
  };
  const wrongParent = await run('pending-record', {
    artifactDir,
    file,
    delivery: { ...delivery, expectedParent: f.delivery.head },
  });
  assert.equal(wrongParent.error?.code, 'delivery-mismatch');
  const recorded = await run('pending-record', { artifactDir, file, delivery });
  assert.equal(recorded.data?.status, 'recorded', JSON.stringify(recorded));
  assert.deepEqual(await readFile(join(f.root, '.git', 'index')), index);
  const { key, attemptId } = recorded.data;
  const cleanup = (reconcileCommit, confirmVersion) =>
    run('replay', { key, attemptId, cleanup: true, reconcileCommit, confirmVersion });
  const replacement = await run('pending-record', {
    key,
    delivery: { route: 'in-place', branch: 'main', target: 'main' },
  });
  assert.equal(replacement.error?.code, 'delivery-lineage');
  commit(f, 'commit', '-qm', 'unrelated');
  assert.equal((await cleanup(f.git('rev-parse', 'HEAD'))).error?.code, 'delivery-lineage');
  f.git('--literal-pathspecs', 'add', '--', literalPath);
  const partial = commit(
    f,
    'commit-tree',
    f.git('write-tree'),
    '-p',
    f.git('rev-parse', 'HEAD'),
    '-m',
    'partial',
  );
  f.git('branch', 'partial', partial);
  f.git('update-ref', 'refs/heads/main', partial);
  assert.equal((await cleanup(partial)).error?.code, 'delivery-lineage');
  f.git('update-ref', 'refs/heads/main', `${partial}^1`);
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  f.git('add', '-u', '--', 'deleted.txt');
  commit(f, 'commit', '-qm', 'complete delivery');
  const delivered = f.git('rev-parse', 'HEAD');
  const preview = await cleanup(delivered);
  assert.equal(preview.data?.status, 'confirm-replay', JSON.stringify(preview));
  assert.equal(preview.data.reconciliation.commit, delivered);
  const replayed = await cleanup(delivered, preview.data.version);
  assert.equal(replayed.data?.status, 'completed', JSON.stringify(replayed));
  assert.match(await readFile(f.system(BILLING), 'utf8'), /Handed back/);
});

test('CLI manifest merge keeps the snapshot pending on a typed CAS refusal', async (t) => {
  const f = await fixture(t);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'Selected delivery'));
  const old = f.delivery.head;
  await write(join(f.root, 'implementation.txt'), 'selected delivery\n');
  f.git('add', 'implementation.txt');
  const manifest = await bindSelectionManifest(
    {
      sourceRoot: f.root,
      selection: [{ path: 'implementation.txt', state: 'staged' }],
    },
    { runner: f.deps.runner },
  );
  const tip = f.git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit-tree',
    f.git('write-tree'),
    '-p',
    old,
    '-m',
    'selected delivery',
  );
  f.git('branch', 'feature', tip);
  f.git('branch', 'return', old);
  let refuse = true;
  const run = command(f, async (call) => {
    if (refuse && call.args.includes('update-ref') && call.args.includes('refs/heads/return'))
      return { status: 128, stdout: Buffer.alloc(0), stderr: 'ref intentionally refused' };
    return f.deps.runner(call);
  });
  const captured = await run('pending-record', { artifactDir, file });
  const recorded = await run('pending-record', {
    key: captured.data.key,
    delivery: {
      route: 'local-merge',
      branch: 'feature',
      target: 'return',
      head: tip,
      expectedOld: old,
    },
  });
  const { key, attemptId } = recorded.data;
  const localMerge = {
    operation: 'local-merge',
    input: {
      sourceRoot: f.root,
      runtimeStateRoot: f.root,
      localBranch: 'return',
      manifest,
      deliveryBranch: 'feature',
      creationOid: old,
      expectedOid: old,
      targetOid: tip,
    },
  };
  const refused = await run('pending-merge', { key, attemptId, localMerge });
  assert.equal(refused.error?.details?.mutationMayHaveSucceeded, false, JSON.stringify(refused));
  assert.equal(f.git('rev-parse', 'refs/heads/return'), old);
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  refuse = false;
  const replayed = await run('pending-merge', { key, attemptId, localMerge });
  assert.equal(replayed.data?.status, 'completed', JSON.stringify(replayed));
  assert.equal(f.git('rev-parse', 'refs/heads/return'), tip);
  assert.match(await readFile(f.system(BILLING), 'utf8'), /Selected delivery/);
});

test('CLI local CAS refuses a different target and clears a proven refusal before retry', async (t) => {
  const f = await fixture(t);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'Direct delivery'));
  const expectedOid = f.delivery.head;
  const deliveryTipOid = f.git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit-tree',
    f.git('rev-parse', 'HEAD^{tree}'),
    '-p',
    expectedOid,
    '-m',
    'delivery',
  );
  f.git('branch', 'feature', deliveryTipOid);
  f.git('branch', 'return', expectedOid);
  let refuse = true;
  const run = command(f, async (call) => {
    if (refuse && call.args.includes('update-ref') && call.args.includes('refs/heads/return'))
      return { status: 128, stdout: Buffer.alloc(0), stderr: 'ref intentionally refused' };
    return f.deps.runner(call);
  });
  const { data: captured } = await run('pending-record', { artifactDir, file });
  const recorded = await run('pending-record', {
    key: captured.key,
    delivery: {
      route: 'local-merge',
      branch: 'feature',
      target: 'return',
      head: deliveryTipOid,
      expectedOld: expectedOid,
    },
  });
  assert.equal(recorded.data?.status, 'recorded', JSON.stringify(recorded));
  const { key, attemptId } = recorded.data;
  const input = {
    runtimeStateRoot: f.root,
    localBranch: 'return',
    deliveryBranch: 'feature',
    deliveryTipOid,
    expectedOid,
    targetOid: deliveryTipOid,
  };
  const merge = (args, operation = 'local-merge-direct') =>
    run('pending-merge', { key, attemptId, localMerge: { operation, input: args } });
  assert.equal((await merge({ ...input, localBranch: 'main' })).error?.code, 'delivery-mismatch');
  assert.equal(
    (
      await merge(
        { ...input, sourceRoot: f.root, expectedParents: [expectedOid, expectedOid] },
        'local-merge',
      )
    ).error?.code,
    'delivery-mismatch',
  );
  const refused = await merge(input);
  assert.equal(refused.error?.details?.mutationMayHaveSucceeded, false, JSON.stringify(refused));
  assert.equal(f.git('rev-parse', 'refs/heads/return'), expectedOid);
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  refuse = false;
  const replayed = await merge(input);
  assert.equal(replayed.data?.status, 'completed', JSON.stringify(replayed));
  assert.equal(f.git('rev-parse', 'refs/heads/main'), expectedOid);
  assert.equal(f.git('rev-parse', 'refs/heads/return'), deliveryTipOid);
  assert.match(await readFile(f.system(BILLING), 'utf8'), /Direct delivery/);
});

async function localCasFixture(t, operation, customizeRunner, target = 'return') {
  const f = await fixture(t);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'CAS delivery'));
  const expectedOid = f.delivery.head;
  const filePath = 'implementation.txt';
  await write(join(f.root, filePath), 'delivery\n');
  f.git('add', filePath);
  const manifest =
    operation === 'local-merge'
      ? await bindSelectionManifest(
          { sourceRoot: f.root, selection: [{ path: filePath, state: 'staged' }] },
          { runner: f.deps.runner },
        )
      : null;
  const deliveryTipOid = commit(
    f,
    'commit-tree',
    f.git('write-tree'),
    '-p',
    expectedOid,
    '-m',
    'delivery',
  );
  f.git('branch', 'feature', deliveryTipOid);
  if (target !== 'main') {
    f.git('branch', target, expectedOid);
  } else {
    if (operation === 'local-merge-direct') f.git('rm', '-f', '--', filePath);
    await write(join(f.root, '.git/info/exclude'), '.effective-flow/\ndocs/\n');
  }
  const ref = `refs/heads/${target}`;
  const run = command(f, (call) => customizeRunner(call, f, ref));
  const recorded = await run('pending-record', {
    artifactDir,
    file,
    delivery: {
      route: 'local-merge',
      branch: 'feature',
      target,
      head: deliveryTipOid,
      expectedOld: expectedOid,
    },
  });
  assert.equal(recorded.data?.status, 'recorded', JSON.stringify(recorded));
  const { key, attemptId } = recorded.data;
  const input = {
    runtimeStateRoot: f.root,
    localBranch: target,
    deliveryBranch: 'feature',
    expectedOid,
    targetOid: deliveryTipOid,
    ...(manifest === null
      ? { deliveryTipOid }
      : { sourceRoot: f.root, creationOid: expectedOid, manifest }),
  };
  return {
    f,
    run,
    key,
    attemptId,
    expectedOid,
    deliveryTipOid,
    ref,
    filePath,
    merge: () => run('pending-merge', { key, attemptId, localMerge: { operation, input } }),
    replay: () => run('replay', { key, attemptId }),
    active: async () => (await run('pending-list')).data.records[0].attempts[0].mergeAttempt,
  };
}

for (const operation of ['local-merge', 'local-merge-direct']) {
  for (const applied of [false, true]) {
    test(`CLI ${operation} reconciles a lost CAS response (${applied ? 'applied' : 'unchanged'})`, async (t) => {
      let updates = 0;
      const state = await localCasFixture(t, operation, async (call, f, ref) => {
        if (call.args.includes('update-ref') && call.args.includes(ref) && ++updates === 1) {
          if (applied) assert.equal((await f.deps.runner(call)).status, 0);
          throw new Error('lost CAS response');
        }
        return f.deps.runner(call);
      });
      const { f, expectedOid, deliveryTipOid, ref } = state;
      const result = await state.merge();
      assert.equal(updates, 1);
      if (!applied) {
        assert.equal(
          result.error?.details?.mutationMayHaveSucceeded,
          false,
          JSON.stringify(result),
        );
        assert.match(result.error.details.mergeAttemptId, /^[a-f0-9]{32}$/);
        assert.equal(await state.active(), null);
        assert.equal(f.git('rev-parse', ref), expectedOid);
        assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
        const retry = await state.merge();
        assert.equal(retry.data?.status, 'completed', JSON.stringify(retry));
        assert.equal(updates, 2);
      } else {
        assert.equal(result.data?.status, 'completed', JSON.stringify(result));
      }
      assert.equal(f.git('rev-parse', ref), deliveryTipOid);
      assert.match(await readFile(f.system(BILLING), 'utf8'), /CAS delivery/);
    });
  }
}

for (const phase of ['preview', 'apply']) {
  test(`CLI manifest merge preserves typed base-moved evidence during ${phase}`, async (t) => {
    let updates = 0;
    let helperReads = 0;
    let advance;
    const state = await localCasFixture(t, 'local-merge', async (call, f, ref) => {
      if (call.args.includes('update-ref') && call.args.includes(ref)) updates++;
      if (
        phase === 'apply' &&
        call.args.includes('check-ref-format') &&
        call.args.includes('--branch') &&
        call.args.at(-1) === 'return' &&
        ++helperReads === 3
      )
        advance();
      return f.deps.runner(call);
    });
    const { f, expectedOid, deliveryTipOid, ref, filePath } = state;
    const currentBaseOid = commit(
      f,
      'commit-tree',
      `${deliveryTipOid}^{tree}`,
      '-p',
      expectedOid,
      '-m',
      'concurrent base',
    );
    advance = () => f.git('update-ref', ref, currentBaseOid, expectedOid);
    if (phase === 'preview') advance();
    const result = await state.merge();
    assert.equal(result.data?.status, 'base-moved', JSON.stringify(result));
    assert.equal(result.data.baseMoved.currentBaseOid, currentBaseOid);
    assert.deepEqual(result.data.baseMoved.overlappingPaths, [filePath]);
    assert.equal(updates, 0);
    assert.equal(await state.active(), null);
    assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  });
}

test('CLI retains the lost CAS while the target is unreadable, then reconciles through replay', async (t) => {
  let updates = 0;
  let unreadable = false;
  const state = await localCasFixture(t, 'local-merge', async (call, f, ref) => {
    if (call.args.includes('update-ref') && call.args.includes(ref)) {
      updates++;
      unreadable = true;
      throw new Error('lost CAS response');
    }
    if (unreadable && call.args.includes('for-each-ref') && call.args.at(-1) === ref)
      return { status: 128, stdout: '', stderr: 'target unreadable' };
    return f.deps.runner(call);
  });
  const uncertain = await state.merge();
  assert.equal(uncertain.error?.details?.mutationMayHaveSucceeded, true, JSON.stringify(uncertain));
  assert.equal((await state.active()).id, uncertain.error.details.mergeAttemptId);
  assert.equal((await state.merge()).error?.code, 'delivery-unverified');
  unreadable = false;
  const recovered = await state.replay();
  assert.equal(recovered.error?.details?.mergeAttemptId, uncertain.error.details.mergeAttemptId);
  assert.equal(recovered.error.details.mutationMayHaveSucceeded, false);
  assert.equal(await state.active(), null);
  assert.equal(updates, 1);
});

test('CLI recovers a checked-out manifest merge after a lost CAS response with unrelated staged work', async (t) => {
  let updates = 0;
  let unreadable = false;
  const state = await localCasFixture(
    t,
    'local-merge',
    async (call, f, ref) => {
      if (call.args.includes('update-ref') && call.args.includes(ref)) {
        updates++;
        assert.equal((await f.deps.runner(call)).status, 0);
        unreadable = true;
        throw new Error('lost CAS response');
      }
      if (unreadable && call.args.includes('for-each-ref') && call.args.at(-1) === ref)
        return { status: 128, stdout: '', stderr: 'target unreadable' };
      return f.deps.runner(call);
    },
    'main',
  );
  const { f, deliveryTipOid, ref, filePath } = state;
  const unrelated = 'unrelated.txt';
  await write(join(f.root, unrelated), 'staged contents\n');
  f.git('add', unrelated);
  const staged = f.git('rev-parse', `:${unrelated}`);
  const uncertain = await state.merge();
  assert.equal(uncertain.error?.details?.mutationMayHaveSucceeded, true, JSON.stringify(uncertain));
  assert.equal((await state.active()).id, uncertain.error.details.mergeAttemptId);
  assert.equal(f.git('rev-parse', ref), deliveryTipOid);

  unreadable = false;
  const delivered = f.git('rev-parse', `HEAD:${filePath}`);
  f.git('update-index', '--force-remove', '--', filePath);
  assert.equal((await state.replay()).error?.code, 'delivery-unverified');
  assert.equal(f.git('ls-files', '--', filePath), '');
  f.git('update-index', '--add', '--cacheinfo', `100644,${delivered},${filePath}`);
  await write(join(f.root, unrelated), 'unstaged contents\n');
  f.git('add', unrelated);
  assert.equal((await state.replay()).error?.code, 'delivery-unverified');
  assert.equal((await state.active()).id, uncertain.error.details.mergeAttemptId);
  f.git('update-index', '--cacheinfo', `100644,${staged},${unrelated}`);
  const recovered = await state.replay();
  assert.equal(recovered.data?.status, 'completed', JSON.stringify(recovered));
  assert.equal(updates, 1);
  assert.equal(f.git('diff', '--cached', '--name-only'), unrelated);
  assert.equal(f.git('rev-parse', `:${filePath}`), f.git('rev-parse', `HEAD:${filePath}`));
  assert.equal(f.git('rev-parse', `:${unrelated}`), staged);
  assert.equal(await readFile(join(f.root, unrelated), 'utf8'), 'unstaged contents\n');
  assert.match(await readFile(f.system(BILLING), 'utf8'), /CAS delivery/);
});

test('CLI retains the attempt when the direct ref CAS was refused but the checkout was not restored', async (t) => {
  let updates = 0;
  const state = await localCasFixture(
    t,
    'local-merge-direct',
    async (call, f, ref) => {
      if (call.args.includes('update-ref') && call.args.includes(ref)) {
        updates++;
        return { status: 128, stdout: Buffer.alloc(0), stderr: 'ref intentionally refused' };
      }
      if (call.args.includes('checkout') && call.args.at(-1) === 'main')
        return { status: 128, stdout: Buffer.alloc(0), stderr: 'checkout intentionally refused' };
      return f.deps.runner(call);
    },
    'main',
  );
  const { f, expectedOid, deliveryTipOid, ref } = state;
  const refused = await state.merge();
  assert.equal(refused.error?.code, 'delivery-unresolved', JSON.stringify(refused));
  assert.equal(refused.error.details.refMutationMayHaveSucceeded, false);
  assert.equal(refused.error.details.worktreeRestored, false);
  assert.equal(refused.error.details.mutationMayHaveSucceeded, true);
  const attempt = await state.active();
  assert.equal(attempt.id, refused.error.details.mergeAttemptId);
  assert.equal(attempt.expectedOld, expectedOid);
  assert.equal(attempt.targetOid, deliveryTipOid);
  assert.equal(f.git('rev-parse', ref), expectedOid);
  assert.equal(f.git('rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  assert.equal((await state.merge()).error?.code, 'delivery-unresolved');
  assert.equal(updates, 1);
  f.git('switch', 'main');
  const recovered = await state.replay();
  assert.equal(
    recovered.error?.details?.mutationMayHaveSucceeded,
    false,
    JSON.stringify(recovered),
  );
  assert.equal(recovered.error.details.mergeAttemptId, attempt.id);
  assert.equal(await state.active(), null);
  assert.equal(updates, 1);
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
});

test('qualified hidden squash holds the lock and requires durable proof on journal recovery', async (t) => {
  const f = await fixture(t);
  f.git('checkout', '-q', '-b', 'source');
  await write(join(f.root, 'feature.txt'), 'approved code\n');
  f.git('add', 'feature.txt');
  f.git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'source commit subject',
  );
  const head = f.git('rev-parse', 'HEAD');
  f.git('checkout', '-q', 'main');
  const { state, reads, delivery, run, runner } = githubFixture(f, { squashHead: head });
  const plan = await f.plan(f.change('BILL-001', 'Invoice numbers follow the agreed sequence'));
  const recorded = (
    await run('pending-record', {
      artifactDir: plan.artifactDir,
      file: plan.file,
      delivery,
    })
  ).data;
  assert.equal(recorded.status, 'recorded');
  const gate = { tool: 'merge-gate', number: 7 };
  const expected = {
    artifactDir: plan.artifactDir,
    expectedHead: head,
    expectedTarget: 'main',
  };
  assert.equal(
    (await run('forge-squash-precheck', { ...gate, ...expected })).data?.status,
    'qualified',
  );
  reads.onMerge = async () => {
    const competing = await run('replay', { number: 7 });
    assert.equal(competing.error?.code, 'busy');
    const tree = f.git('rev-parse', `${head}^{tree}`);
    const result = f.git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit-tree',
      tree,
      '-p',
      state.base.sha,
      '-m',
      state.title,
    );
    state.merge_commit_sha = result;
    state.state = 'closed';
    state.merged = true;
    state.merged_at = '2026-12-16T12:00:00Z';
    return {
      status: 0,
      stdout: `HTTP/2 200 OK\r\n\r\n${JSON.stringify({ merged: true, sha: result })}`,
    };
  };
  const merged = await run('forge-squash-merge', {
    ...gate,
    ...expected,
    mergeSubject: state.title,
  });
  assert.equal(merged.data?.status, 'acknowledged', JSON.stringify(merged));
  const pending = await run('replay', { number: 7 });
  assert.equal(pending.error?.code, 'delivery-unverified');
  assert.equal(await readFile(f.system(BILLING), 'utf8'), f.billing);
  const verified = await run('forge-squash-verify', gate);
  assert.equal(verified.data?.status, 'verified', JSON.stringify(verified));

  const interrupted = command(f, runner, {
    beforeReplayReceipt() {
      throw new Error('interrupted after journal and file writes');
    },
  });
  assert.equal((await interrupted('replay', { number: 7 })).ok, false);
  const after = await readFile(f.system(BILLING), 'utf8');
  assert.match(after, /agreed sequence/);
  const action = { key: recorded.key, action: 'forward' };
  const preview = await run('discard', action);
  assert.equal(preview.data?.status, 'confirm-journal-repair');

  reads.targetTip = state.base.sha;
  const rewritten = await run('discard', { ...action, confirmVersion: preview.data.version });
  assert.equal(rewritten.error?.code, 'delivery-unverified');
  assert.equal(rewritten.error?.details?.reason, 'result-reachability-unproven');
  assert.equal(await readFile(f.system(BILLING), 'utf8'), after);
  const receiptDir = join(f.root, LOCK_DIRECTORY);
  assert.equal(
    (await readdir(receiptDir)).some((name) => name.startsWith('receipt-')),
    false,
  );
  delete reads.targetTip;

  const attemptDir = join(f.root, '.effective-flow/requirement-delta-forge-attempts');
  const terminalName = (await readdir(attemptDir)).find((name) => name.endsWith('-terminal.json'));
  assert.ok(terminalName);
  const terminal = join(attemptDir, terminalName);
  const moved = join(f.root, 'removed-verdict');
  await rename(terminal, moved);
  assert.equal((await run('replay', { number: 7 })).error?.code, 'delivery-unverified');
  assert.equal(
    (await run('discard', { ...action, confirmVersion: preview.data.version })).error?.code,
    'delivery-unverified',
  );
  assert.equal(await readFile(f.system(BILLING), 'utf8'), after);
  assert.equal(
    (await readdir(receiptDir)).some((name) => name.startsWith('receipt-')),
    false,
  );

  await rename(moved, terminal);
  assert.equal(
    (await run('discard', { ...action, confirmVersion: preview.data.version })).data?.status,
    'completed',
  );
  assert.equal((await run('replay', { number: 7 })).data?.status, 'completed');
  assert.equal(reads.merge, 1);
  assert.equal(await readFile(f.system(BILLING), 'utf8'), after);
});

// Open PR handover fixtures. The PR targets the unchecked-out branch `return`, so the real
// local-merge-direct helper moves that ref without touching the checked-out working tree.
async function handoverFixture(t, { bind = true } = {}) {
  const f = await fixture(t);
  const forge = githubFixture(f);
  const { run, state, reads } = forge;
  const base = f.delivery.head;
  f.git('branch', 'return', base);
  state.base.ref = 'return';
  const descend = (parent, message) =>
    commit(f, 'commit-tree', `${base}^{tree}`, '-p', parent, '-m', message);
  // Moves the PR head. A branch move also moves the local source ref, as a fetched push would.
  const push = (head, { branch = true } = {}) => {
    if (branch) f.git('update-ref', 'refs/heads/feature', head);
    state.head.sha = head;
  };
  // The PR delivery is a real commit above the base, so every lineage proof is non-trivial.
  const first = descend(base, 'first');
  push(first);
  const plan = await f.plan(
    f.change('BILL-001', 'Handover delivery'),
    'handover',
    '**Base branch:** origin/return\n\n',
  );
  const prDelivery = { ...forge.delivery, target: 'return', head: first };
  const recorded = await run('pending-record', {
    artifactDir: plan.artifactDir,
    file: plan.file,
    delivery: prDelivery,
  });
  assert.equal(recorded.data?.status, 'recorded', JSON.stringify(recorded));
  const { key, attemptId } = recorded.data;
  if (bind) {
    const bound = await run('pending-bind', { key, attemptId, number: 7 });
    assert.equal(bound.data?.status, 'bound', JSON.stringify(bound));
    push(descend(first, 'tip'));
  }
  const local = (head = state.head.sha, extra = {}) => ({
    route: 'local-merge',
    branch: 'feature',
    target: 'return',
    head,
    expectedOld: base,
    ...extra,
  });
  const handOver = (head, extra) => run('pending-record', { key, delivery: local(head, extra) });
  const localMerge = (head) => ({
    operation: 'local-merge-direct',
    input: {
      runtimeStateRoot: f.root,
      localBranch: 'return',
      deliveryBranch: 'feature',
      deliveryTipOid: head,
      expectedOid: base,
      targetOid: head,
    },
  });
  const attempts = async () => (await run('pending-list')).data.records[0].attempts;
  const merge = (attempt, head) =>
    run('pending-merge', { key, attemptId: attempt, localMerge: localMerge(head) });
  return {
    ...forge,
    f,
    base,
    first,
    key,
    attemptId,
    prDelivery,
    descend,
    push,
    local,
    handOver,
    localMerge,
    attempts,
    merge,
    head: () => state.head.sha,
    mergeOnForge() {
      state.state = 'closed';
      state.merged = true;
      state.merged_at = '2026-12-16T12:00:00Z';
      state.merge_commit_sha = state.head.sha;
      reads.historicalTarget = 'return';
    },
  };
}

async function editPending(f, mutate) {
  const directory = join(f.root, LOCK_DIRECTORY);
  const name = (await readdir(directory)).find((entry) => entry.startsWith('pending-'));
  const file = join(directory, name);
  const original = await readFile(file, 'utf8');
  const { value } = JSON.parse(original);
  mutate(value);
  const version = createHash('sha256').update(canonicalJson(value)).digest('hex');
  await writeFile(file, canonicalJson({ value, version }));
  return () => writeFile(file, original);
}

const refusal = (result, code) => {
  assert.equal(result.error?.code, code, JSON.stringify(result));
  return result.error;
};

test('an open PR attempt hands over to a local merge of exactly its current head', async (t) => {
  const h = await handoverFixture(t);
  const { f, run, reads, state, base, key } = h;
  const tip = h.head();
  assert.notEqual(tip, base);
  const handed = await h.handOver(tip);
  assert.equal(handed.data?.status, 'recorded', JSON.stringify(handed));
  const [replaced, local] = await h.attempts();
  assert.equal(replaced.replaced, true);
  assert.deepEqual(replaced.handedOver, { number: 7, head: tip });
  assert.equal(replaced.binding.number, 7);
  assert.equal(local.delivery.route, 'local-merge');
  assert.equal(local.delivery.head, tip);
  assert.equal(handed.data.attemptId, local.id);
  assert.equal(reads.merge, 0);

  const merged = await h.merge(local.id, tip);
  assert.equal(merged.data?.status, 'completed', JSON.stringify(merged));
  assert.equal(f.git('rev-parse', 'refs/heads/return'), tip);
  assert.match(await readFile(f.system(BILLING), 'utf8'), /Handover delivery/);
  assert.equal(reads.merge, 0);

  // The forge marks the PR merged after the push of the base. Replay by number is the terminal
  // status of the completed record.
  h.mergeOnForge();
  const replayed = await run('replay', { number: 7 });
  assert.equal(replayed.data?.status, 'completed', JSON.stringify(replayed));
  assert.equal(replayed.data.key, key);
  assert.equal(reads.merge, 0);
  assert.equal(state.merged, true);
});

test('an unbound open PR attempt is bound by its handover', async (t) => {
  const h = await handoverFixture(t, { bind: false });
  const tip = h.head();
  const [before] = await h.attempts();
  assert.equal(before.binding, null);
  const handed = await h.handOver(tip);
  assert.equal(handed.data?.status, 'recorded', JSON.stringify(handed));
  const [replaced, local] = await h.attempts();
  assert.deepEqual(replaced.binding, { number: 7, head: tip });
  assert.deepEqual(replaced.handedOver, { number: 7, head: tip });
  assert.equal(replaced.replaced, true);
  assert.equal(local.delivery.head, tip);
  assert.equal(h.reads.merge, 0);
  const merged = await h.merge(local.id, tip);
  assert.equal(merged.data?.status, 'completed', JSON.stringify(merged));
});

async function squashFixture(t) {
  const f = await fixture(t);
  f.git('checkout', '-q', '-b', 'source');
  await write(join(f.root, 'feature.txt'), 'approved code\n');
  f.git('add', 'feature.txt');
  commit(f, 'commit', '-qm', 'source commit subject');
  const head = f.git('rev-parse', 'HEAD');
  f.git('checkout', '-q', 'main');
  const forge = githubFixture(f, { squashHead: head });
  const plan = await f.plan(f.change('BILL-001', 'Invoice numbers follow the agreed sequence'));
  const recorded = (
    await forge.run('pending-record', {
      artifactDir: plan.artifactDir,
      file: plan.file,
      delivery: forge.delivery,
    })
  ).data;
  assert.equal(recorded.status, 'recorded');
  const gate = { tool: 'merge-gate', number: 7 };
  const expected = { artifactDir: plan.artifactDir, expectedHead: head, expectedTarget: 'main' };
  const squash = async () => {
    assert.equal(
      (await forge.run('forge-squash-precheck', { ...gate, ...expected })).data?.status,
      'qualified',
    );
    return forge.run('forge-squash-merge', {
      ...gate,
      ...expected,
      mergeSubject: forge.state.title,
    });
  };
  const local = {
    route: 'local-merge',
    branch: 'feature',
    target: 'main',
    head,
    expectedOld: f.delivery.head,
  };
  return { f, ...forge, recorded, gate, expected, squash, head, local };
}

test('a Gitea origin with system state present and no deltas qualifies at the squash precheck', async (t) => {
  const s = await squashFixture(t);
  s.f.git('remote', 'set-url', 'origin', 'https://forge.example/owner/repo.git');
  // A gt api answer states its status line on stderr; the login makes the tracker resolve the
  // origin as provider forgejo, and the PR read mirrors the GitHub fixture's open PR.
  const answered = (body) => ({
    status: 0,
    stdout: JSON.stringify(body),
    stderr: 'HTTP/2.0 200 OK\n\n',
  });
  const repo = { id: 24, full_name: 'owner/repo' };
  const forgeRunner = async (call) => {
    if (call.executable === 'git') return s.runner(call);
    if (call.executable === 'gt' && call.args[0] === 'auth')
      return {
        status: 0,
        stdout: JSON.stringify([
          { host: 'forge.example', user: 'user', active: true, credential_available: true },
        ]),
        stderr: '',
      };
    if (call.executable === 'gt' && call.args.some((arg) => /version/.test(arg)))
      return answered({ version: '28.1.0' });
    if (call.executable === 'gt' && call.args.includes('repos/owner/repo/pulls/7'))
      return answered({
        id: 642,
        number: 7,
        state: 'open',
        merged: false,
        draft: false,
        mergeable: true,
        title: s.state.title,
        head: { ref: 'feature', sha: s.head, repo },
        base: { ref: 'main', sha: s.state.base.sha, repo },
      });
    return { status: 1, stdout: '', stderr: 'not available in this test' };
  };
  const run = command(s.f, forgeRunner, {
    resolveForgeSquashLayout: async () => ({ stop: null, layout: { hidden: false } }),
    checkForgeSquashIntegration: async () => ({
      passed: true,
      affected: false,
      plans: [],
      forgeSystemState: 'present',
    }),
  });
  const result = await run('forge-squash-precheck', { ...s.gate, ...s.expected });
  assert.equal(result.data?.status, 'qualified', JSON.stringify(result));
});

test('a github.com origin with system state absent and no deltas stays blocked as no-delta-squash-not-qualified', async (t) => {
  const s = await squashFixture(t);
  const run = command(s.f, s.runner, {
    resolveForgeSquashLayout: async () => ({ stop: null, layout: { hidden: false } }),
    checkForgeSquashIntegration: async () => ({
      passed: true,
      affected: false,
      plans: [],
      forgeSystemState: 'absent',
    }),
  });
  const result = await run('forge-squash-precheck', { ...s.gate, ...s.expected });
  assert.equal(result.data?.status, 'blocked', JSON.stringify(result));
  assert.equal(result.data.reason, 'no-delta-squash-not-qualified', JSON.stringify(result));
});

test('a refused forge squash permits the handover and an unresolved one does not', async (t) => {
  await t.test('a refused squash', async (t) => {
    const s = await squashFixture(t);
    s.reads.onMerge = async () => ({
      status: 0,
      stdout: 'HTTP/2 403 Forbidden\r\n\r\n{"message":"Merge blocked by branch policy"}',
      stderr: '',
    });
    const refused = await s.squash();
    assert.equal(refused.data?.status, 'blocked', JSON.stringify(refused));
    assert.equal(refused.data.reason, 'forge-policy');
    assert.equal(s.reads.merge, 1);
    const handed = await s.run('pending-record', { key: s.recorded.key, delivery: s.local });
    assert.equal(handed.data?.status, 'recorded', JSON.stringify(handed));
    const [replaced] = (await s.run('pending-list')).data.records[0].attempts;
    assert.deepEqual(replaced.handedOver, { number: 7, head: s.head });
    assert.equal(replaced.forgeSquash, true);
    assert.equal(s.reads.merge, 1);
  });

  // Replay by number needs a verified squash claim, so a PR merged on the forge after a refused
  // squash names manual reconciliation instead of a replay that always fails.
  const refusedThenMerged = async (t) => {
    const s = await squashFixture(t);
    s.reads.onMerge = async () => ({
      status: 0,
      stdout: 'HTTP/2 403 Forbidden\r\n\r\n{"message":"Merge blocked by branch policy"}',
      stderr: '',
    });
    assert.equal((await s.squash()).data?.status, 'blocked');
    const mergeOnForge = () => {
      s.state.state = 'closed';
      s.state.merged = true;
      s.state.merged_at = '2026-12-16T12:00:00Z';
      s.state.merge_commit_sha = s.head;
    };
    return { s, mergeOnForge };
  };

  await t.test('a refused squash merged on the forge before the handover', async (t) => {
    const { s, mergeOnForge } = await refusedThenMerged(t);
    mergeOnForge();
    const error = refusal(
      await s.run('pending-record', { key: s.recorded.key, delivery: s.local }),
      'delivery-unresolved',
    );
    assert.equal(error.details.reason, 'squash-refused');
    assert.equal(error.details.state, 'merged');
    assert.match(error.message, /Reconcile it manually/);
    assert.doesNotMatch(error.message, /Replay it by number/);
    const [only, ...rest] = (await s.run('pending-list')).data.records[0].attempts;
    assert.equal(rest.length, 0);
    assert.equal(only.handedOver, undefined);
  });

  await t.test('a refused squash merged on the forge after the handover', async (t) => {
    const { s, mergeOnForge } = await refusedThenMerged(t);
    const handed = await s.run('pending-record', { key: s.recorded.key, delivery: s.local });
    assert.equal(handed.data?.status, 'recorded', JSON.stringify(handed));
    mergeOnForge();
    const result = await s.run('pending-merge', {
      key: s.recorded.key,
      attemptId: handed.data.attemptId,
      localMerge: {
        operation: 'local-merge-direct',
        input: {
          runtimeStateRoot: s.f.root,
          localBranch: 'main',
          deliveryBranch: 'feature',
          deliveryTipOid: s.head,
          expectedOid: s.local.expectedOld,
          targetOid: s.head,
        },
      },
    });
    const error = refusal(result, 'delivery-conflict');
    assert.equal(error.details.reason, 'squash-refused');
    assert.equal(error.details.state, 'merged');
    assert.match(error.message, /Reconcile it manually/);
    assert.equal(s.f.git('rev-parse', 'refs/heads/main'), s.local.expectedOld);
    assert.equal(s.reads.merge, 1);
  });

  await t.test('an unresolved squash', async (t) => {
    const s = await squashFixture(t);
    s.reads.onMerge = async () => ({ status: 1, stdout: '', stderr: 'connection lost' });
    const unresolved = await s.squash();
    assert.equal(unresolved.data?.status, 'unresolved', JSON.stringify(unresolved));
    const error = refusal(
      await s.run('pending-record', { key: s.recorded.key, delivery: s.local }),
      'delivery-unresolved',
    );
    assert.equal(error.details.unmet, 'forge-squash');
    assert.equal(error.details.route, 'pr');
    assert.match(error.message, /wait for the forge/i);
    assert.match(error.message, /replay the pull request by number/);
    const [only, ...rest] = (await s.run('pending-list')).data.records[0].attempts;
    assert.equal(rest.length, 0);
    assert.equal(only.handedOver, undefined);
    assert.equal(only.replaced, false);
  });

  await t.test('a squash claim of another kind', async (t) => {
    // A refusal that the forge did not answer authoritatively (a rate limit) stays unresolved.
    const s = await squashFixture(t);
    s.reads.onMerge = async () => ({
      status: 0,
      stdout: 'HTTP/2 403 Forbidden\r\n\r\n{"message":"You have exceeded a rate limit"}',
      stderr: '',
    });
    await s.squash();
    const error = refusal(
      await s.run('pending-record', { key: s.recorded.key, delivery: s.local }),
      'delivery-unresolved',
    );
    assert.equal(error.details.unmet, 'forge-squash');
  });
});

test('a handed-over PR still constrains a later recording', async (t) => {
  const h = await handoverFixture(t);
  const { f, base } = h;
  const first = h.head();
  assert.equal((await h.handOver(first)).data?.status, 'recorded');

  // A new PR attempt is refused: the handover cannot be undone while the PR is open.
  const again = refusal(
    await h.run('pending-record', { key: h.key, delivery: { ...h.prDelivery, head: first } }),
    'delivery-unresolved',
  );
  assert.equal(again.details.unmet, 'route');
  assert.equal(again.details.number, 7);
  assert.match(again.message, /cannot be undone/);
  assert.equal((await h.attempts()).length, 2);

  // A push after the handover: the first head no longer qualifies.
  const second = h.descend(first, 'second');
  h.push(second, { branch: false });
  const third = h.descend(h.first, 'third');
  f.git('update-ref', 'refs/heads/feature', third);
  const stale = refusal(await h.handOver(third), 'delivery-unresolved');
  assert.equal(stale.details.unmet, 'head');
  assert.equal(stale.details.state, 'open');
  assert.equal((await h.attempts()).length, 2);

  h.f.git('update-ref', 'refs/heads/feature', second);
  // Exactly the new head is admitted again and keeps the PR handed over, at the new head.
  const next = await h.handOver(second);
  assert.equal(next.data?.status, 'recorded', JSON.stringify(next));
  const attempts = await h.attempts();
  assert.equal(attempts.length, 3);
  assert.deepEqual(attempts[0].handedOver, { number: 7, head: second });
  assert.deepEqual(
    attempts.map(({ replaced }) => replaced),
    [true, true, false],
  );
  assert.equal(f.git('rev-parse', 'refs/heads/return'), base);
  assert.equal(h.reads.merge, 0);

  // Once the PR is closed, the ordinary path applies again.
  h.state.state = 'closed';
  const fresh = await h.run('pending-record', {
    key: h.key,
    delivery: { ...h.prDelivery, head: second },
  });
  assert.equal(fresh.data?.status, 'recorded', JSON.stringify(fresh));
});

test('a handed-over PR cannot be checked or merged through the workflow', async (t) => {
  const h = await handoverFixture(t);
  const { f, base } = h;
  const tip = h.head();
  const identity = { number: 7, expectedHead: tip, expectedTarget: 'return' };
  assert.equal((await h.run('pending-check', identity)).data?.status, 'passed');
  const handed = await h.handOver(tip);
  const localId = handed.data.attemptId;
  const fenced = async (completed = false) => {
    for (const operation of ['pending-check', 'pending-merge']) {
      const extra = operation === 'pending-merge' ? { mergeMethod: 'squash' } : {};
      const error = refusal(await h.run(operation, { ...identity, ...extra }), 'delivery-replaced');
      assert.match(error.message, /handed over to a local merge/);
      const byKey = await h.run(operation, {
        key: h.key,
        attemptId: h.attemptId,
        ...(operation === 'pending-merge' ? { localMerge: h.localMerge(tip) } : {}),
      });
      // A completed record answers a keyed call with its terminal status, before any fence.
      if (completed) assert.equal(byKey.data?.status, 'completed', JSON.stringify(byKey));
      else refusal(byKey, 'delivery-replaced');
    }
  };
  await fenced();
  assert.equal(h.reads.merge, 0);
  assert.equal((await h.attempts())[1].mergeAttempt, null);
  assert.equal(f.git('rev-parse', 'refs/heads/return'), base);

  // The completed record is fenced as well, and replay by number stays allowed.
  const merged = await h.merge(localId, tip);
  assert.equal(merged.data?.status, 'completed', JSON.stringify(merged));
  await fenced(true);
  assert.equal(h.reads.merge, 0);
  h.mergeOnForge();
  assert.equal((await h.run('replay', { number: 7 })).data?.status, 'completed');
});

test('a handed-over PR refuses publication, completed receipts included, until it closes', async (t) => {
  const h = await handoverFixture(t);
  const tip = h.head();
  const candidate = { ...h.prDelivery, head: tip };
  const check = () => h.run('pending-publication-check', { delivery: candidate, texts: {} });
  assert.equal((await check()).data?.status, 'clear');
  const handed = await h.handOver(tip);
  refusal(await check(), 'delivery-replaced');
  const merged = await h.merge(handed.data.attemptId, tip);
  assert.equal(merged.data?.status, 'completed', JSON.stringify(merged));
  refusal(await check(), 'delivery-replaced');
  h.state.state = 'closed';
  assert.equal((await check()).data?.status, 'clear');
});

test('a handed-over PR is blocked at the qualified squash precheck and merge', async (t) => {
  const s = await squashFixture(t);
  s.reads.onMerge = async () => ({
    status: 0,
    stdout: 'HTTP/2 422 Unprocessable Entity\r\n\r\n{"message":"Required status check missing"}',
    stderr: '',
  });
  assert.equal((await s.squash()).data?.status, 'blocked');
  assert.equal(s.reads.merge, 1);
  const handed = await s.run('pending-record', { key: s.recorded.key, delivery: s.local });
  assert.equal(handed.data?.status, 'recorded', JSON.stringify(handed));
  for (const operation of ['forge-squash-precheck', 'forge-squash-merge']) {
    const blocked = await s.run(operation, {
      ...s.gate,
      ...s.expected,
      mergeSubject: s.state.title,
    });
    assert.equal(blocked.ok, true, JSON.stringify(blocked));
    assert.deepEqual(blocked.data, { status: 'blocked', reason: 'delivery-replaced' });
  }
  assert.equal(s.reads.merge, 1);
});

test('the race guard stops the local merge before mutation', async (t) => {
  const stopped = async (h, localId, code) => {
    const result = await h.merge(localId, h.local().head);
    assert.equal(result.error?.code, code, JSON.stringify(result));
    assert.equal(h.f.git('rev-parse', 'refs/heads/return'), h.base);
    assert.equal((await h.attempts()).at(-1).mergeAttempt, null);
    assert.equal(await readFile(h.f.system(BILLING), 'utf8'), h.f.billing);
    assert.equal(h.reads.merge, 0);
    return result.error;
  };
  const prepare = async (t) => {
    const h = await handoverFixture(t);
    const handed = await h.handOver(h.head());
    return { h, localId: handed.data.attemptId, tip: h.head() };
  };

  await t.test('the PR is merged on the forge', async (t) => {
    const { h, localId } = await prepare(t);
    h.mergeOnForge();
    const error = await stopped(h, localId, 'delivery-conflict');
    assert.match(error.message, /Replay it by number/);
    assert.equal(error.details.state, 'merged');
    assert.equal(error.details.number, 7);
  });

  await t.test('the PR is open at a fetched descendant head', async (t) => {
    const { h, localId, tip } = await prepare(t);
    h.push(h.descend(tip, 'later push'), { branch: false });
    const error = await stopped(h, localId, 'delivery-conflict');
    assert.match(error.message, /fresh handover/);
    assert.equal(error.details.state, 'open');
  });

  await t.test('a stale local attempt after a fresh handover', async (t) => {
    // The PR stays open at the handed-over head, but that head belongs to the newer handover, so
    // only the guard's stale-attempt comparison stops the older local attempt.
    const { h, localId: stale, tip } = await prepare(t);
    const later = h.descend(tip, 'fetched push');
    h.push(later);
    const fresh = await h.handOver(later);
    assert.equal(fresh.data?.status, 'recorded', JSON.stringify(fresh));
    assert.notEqual(fresh.data.attemptId, stale);
    assert.deepEqual((await h.attempts())[0].handedOver, { number: 7, head: later });
    const result = await h.merge(stale, tip);
    const error = refusal(result, 'delivery-conflict');
    assert.match(error.message, /fresh handover/);
    assert.equal(error.details.state, 'open');
    assert.equal(h.f.git('rev-parse', 'refs/heads/return'), h.base);
    const attempts = await h.attempts();
    assert.equal(attempts.find(({ id }) => id === stale).mergeAttempt, null);
    assert.equal(attempts.at(-1).mergeAttempt, null);
    assert.equal(h.reads.merge, 0);
  });

  await t.test('the PR is force-pushed to an unrelated history', async (t) => {
    const { h, localId } = await prepare(t);
    // The adapter proves containment of the originally recorded delivery. A head outside that
    // history fails the observation itself with the lineage code, before the guard compares heads.
    const orphan = commit(h.f, 'commit-tree', `${h.base}^{tree}`, '-m', 'orphan');
    h.push(orphan, { branch: false });
    await stopped(h, localId, 'delivery-lineage');
  });

  await t.test('the PR is force-pushed to a rewrite of the recorded delivery', async (t) => {
    const { h, localId } = await prepare(t);
    // A sibling of the handed-over head: it still contains the recorded delivery but not the
    // handed-over head, so the observation passes and the guard itself refuses it.
    h.push(h.descend(h.first, 'rewritten'), { branch: false });
    await stopped(h, localId, 'delivery-conflict');
  });

  await t.test('an unfetched PR head is unverified', async (t) => {
    const { h, localId } = await prepare(t);
    h.push('c'.repeat(40), { branch: false });
    await stopped(h, localId, 'delivery-unverified');
  });

  await t.test('a closed PR continues to the merge', async (t) => {
    const { h, localId, tip } = await prepare(t);
    h.state.state = 'closed';
    const merged = await h.merge(localId, tip);
    assert.equal(merged.data?.status, 'completed', JSON.stringify(merged));
    assert.equal(h.f.git('rev-parse', 'refs/heads/return'), tip);
  });
});

test('a non-qualifying handover names the unmet condition and its recovery', async (t) => {
  const open = async (t) => {
    const h = await handoverFixture(t);
    h.f.git('branch', 'other-target', h.base);
    h.f.git('branch', 'other-feature', h.head());
    return h;
  };
  const cases = [
    ['route', (h) => ({ route: 'keep', branch: 'feature', target: 'return', head: h.head() })],
    ['target', (h) => h.local(h.head(), { target: 'other-target' })],
    ['branch', (h) => h.local(h.head(), { branch: 'other-feature' })],
  ];
  for (const [unmet, delivery] of cases) {
    await t.test(unmet, async (t) => {
      const h = await open(t);
      const error = refusal(
        await h.run('pending-record', { key: h.key, delivery: delivery(h) }),
        'delivery-unresolved',
      );
      assert.equal(error.details.unmet, unmet);
      assert.equal(error.details.state, 'open');
      assert.equal(error.details.number, 7);
      assert.equal(error.details.attemptId, h.attemptId);
      assert.match(error.message, /confirmed local merge of exactly its current head/);
      assert.match(error.message, /close the pull request and record again/);
      const [only, ...rest] = await h.attempts();
      assert.equal(rest.length, 0);
      assert.equal(only.handedOver, undefined);
      assert.equal(only.replaced, false);
    });
  }

  await t.test('head', async (t) => {
    const h = await open(t);
    // The PR head moved past the local source ref: only the exact PR head qualifies.
    h.push(h.descend(h.head(), 'remote push'), { branch: false });
    const error = refusal(await h.handOver(h.head()), 'delivery-mismatch');
    assert.match(error.message, /pinned candidate/);
    h.f.git('update-ref', 'refs/heads/feature', h.head());
    const older = h.descend(h.first, 'local-only');
    h.f.git('update-ref', 'refs/heads/feature', older);
    const unmet = refusal(await h.handOver(older), 'delivery-unresolved');
    assert.equal(unmet.details.unmet, 'head');
    assert.match(unmet.message, /confirmed local merge of exactly its current head/);
  });

  await t.test('repository', async (t) => {
    // The shell adapter proves the repository before the predicate, so this runs on the core.
    const f = await fixture(t);
    const key = await f.record(await f.plan(f.change('BILL-001', 'Repository mismatch')));
    await bindHiddenDeltas(key, f.deps);
    await assert.rejects(
      recordHiddenDeltas(
        {
          ...f.input,
          key: key.key,
          delivery: {
            ...f.delivery,
            route: 'local-merge',
            repository: 'example.invalid/project/other',
            expectedOld: f.delivery.head,
          },
        },
        f.deps,
      ),
      (error) =>
        error.code === 'delivery-unresolved' &&
        error.details.unmet === 'repository' &&
        error.details.route === 'pr',
    );
  });

  await t.test('an unresolved merge attempt', async (t) => {
    const f = await fixture(t);
    const key = await f.record(await f.plan(f.change('BILL-001', 'Unresolved merge')));
    await assert.rejects(
      f.run('merge', key, {
        async qualifyDelivery() {
          return true;
        },
        async mutateDelivery() {
          f.stub.errors = true;
          throw new Error('timeout');
        },
      }),
      { code: 'delivery-unverified' },
    );
    f.stub.errors = false;
    await assert.rejects(
      recordHiddenDeltas(
        {
          ...f.input,
          key: key.key,
          delivery: { ...f.delivery, route: 'local-merge', expectedOld: f.delivery.head },
        },
        f.deps,
      ),
      (error) =>
        error.code === 'delivery-unresolved' &&
        /earlier merge attempt is unresolved/.test(error.message) &&
        error.details.route === 'pr' &&
        typeof error.details.attemptId === 'string' &&
        error.details.unmet === undefined,
    );
  });

  await t.test('a merged PR', async (t) => {
    const h = await open(t);
    h.mergeOnForge();
    const error = refusal(await h.handOver(h.head()), 'delivery-unresolved');
    assert.match(error.message, /merged\. Replay it by number/);
    assert.deepEqual(
      { state: error.details.state, number: error.details.number, route: error.details.route },
      { state: 'merged', number: 7, route: 'pr' },
    );
    assert.equal(error.details.unmet, undefined);
  });
});

test('an invalid handover marker is rejected', async (t) => {
  const h = await handoverFixture(t);
  const tip = h.head();
  assert.equal((await h.handOver(tip)).data?.status, 'recorded');
  const mutations = {
    'a different PR number': ([pr]) => (pr.handedOver.number = 8),
    'a malformed head': ([pr]) => (pr.handedOver.head = 'not-a-commit'),
    'an extra marker field': ([pr]) => (pr.handedOver.extra = true),
    'a missing binding': ([pr]) => (pr.binding = null),
    'an attempt that is not replaced': ([pr]) => (pr.replaced = false),
    'a marker on a local merge attempt': ([, local]) =>
      (local.handedOver = { number: 7, head: tip }),
    'no later local merge of the handed-over head': (attempts) => attempts.pop(),
  };
  for (const [title, mutate] of Object.entries(mutations)) {
    const restore = await editPending(h.f, (value) => mutate(value.attempts));
    const result = await h.run('pending-list');
    assert.equal(result.error?.code, 'invalid-record', `${title}: ${JSON.stringify(result)}`);
    assert.match(result.error.message, /handed-over/, title);
    await restore();
  }
  // The same rewrite without a mutation is accepted, so only the marker rules reject above.
  const restore = await editPending(h.f, () => {});
  assert.equal((await h.run('pending-list')).data?.records.length, 1);
  await restore();
});

test('a kept branch hands over to a PR', async (t) => {
  const f = await fixture(t);
  const { run, delivery } = githubFixture(f);
  const kept = commit(f, 'commit-tree', `${delivery.head}^{tree}`, '-p', delivery.head, '-m', 'k');
  f.git('update-ref', 'refs/heads/feature', kept);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'Kept delivery'));
  const first = await run('pending-record', {
    artifactDir,
    file,
    delivery: { ...delivery, route: 'keep', head: kept },
  });
  assert.equal(first.data?.status, 'recorded', JSON.stringify(first));
  // A different route and head over the same kept branch is refused as still active.
  const unrelated = commit(
    f,
    'commit-tree',
    `${delivery.head}^{tree}`,
    '-p',
    delivery.head,
    '-m',
    'unrelated',
  );
  f.git('branch', 'unrelated', unrelated);
  const refused = refusal(
    await run('pending-record', {
      key: first.data.key,
      delivery: { ...delivery, route: 'pr', branch: 'unrelated', head: unrelated },
    }),
    'delivery-unresolved',
  );
  assert.equal(refused.details.route, 'keep');
  assert.equal(refused.details.state, 'open');
  assert.match(refused.message, /still active/);
  // The same branch at the same head is the handover to a PR.
  const handed = await run('pending-record', {
    key: first.data.key,
    delivery: { ...delivery, head: kept },
  });
  assert.equal(handed.data?.status, 'recorded', JSON.stringify(handed));
  const [keep, pr] = (await run('pending-list')).data.records[0].attempts;
  assert.equal(keep.delivery.route, 'keep');
  assert.equal(keep.replaced, true);
  assert.equal(keep.handedOver, undefined);
  assert.equal(pr.delivery.route, 'pr');
  assert.equal(pr.replaced, false);
});

test('a kept branch hands over to a containing local merge', async (t) => {
  const f = await fixture(t);
  const { run, delivery } = githubFixture(f);
  const kept = commit(f, 'commit-tree', `${delivery.head}^{tree}`, '-p', delivery.head, '-m', 'k');
  f.git('update-ref', 'refs/heads/feature', kept);
  const containing = commit(f, 'commit-tree', `${kept}^{tree}`, '-p', kept, '-m', 'containing');
  f.git('branch', 'containing', containing);
  const { artifactDir, file } = await f.plan(f.change('BILL-001', 'Kept delivery'));
  const first = await run('pending-record', {
    artifactDir,
    file,
    delivery: { ...delivery, route: 'keep', head: kept },
  });
  assert.equal(first.data?.status, 'recorded', JSON.stringify(first));
  const local = {
    route: 'local-merge',
    branch: 'containing',
    target: 'main',
    head: containing,
    expectedOld: delivery.head,
  };
  const elsewhere = commit(
    f,
    'commit-tree',
    `${delivery.head}^{tree}`,
    '-p',
    delivery.head,
    '-m',
    'x',
  );
  f.git('branch', 'elsewhere', elsewhere);
  const refused = refusal(
    await run('pending-record', {
      key: first.data.key,
      delivery: { ...local, branch: 'elsewhere', head: elsewhere },
    }),
    'delivery-unresolved',
  );
  assert.equal(refused.details.route, 'keep');
  const handed = await run('pending-record', { key: first.data.key, delivery: local });
  assert.equal(handed.data?.status, 'recorded', JSON.stringify(handed));
  const attempts = (await run('pending-list')).data.records[0].attempts;
  assert.deepEqual(
    attempts.map(({ delivery: { route }, replaced }) => [route, replaced]),
    [
      ['keep', true],
      ['local-merge', false],
    ],
  );
});
