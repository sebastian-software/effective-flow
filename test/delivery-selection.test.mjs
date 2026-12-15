import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  computeOverlap,
  DELIVERY_SELECTION_DRY_RUN_OPERATIONS,
  DELIVERY_SELECTION_OPERATIONS,
  DeliverySelectionError,
  errorEnvelope,
  executeOperation,
  DIAGNOSTIC_MAX_LENGTH,
  diagnosticText,
  isDryRun,
  LOCAL_MERGE_IN_USE_FILES,
  NON_INTERACTIVE_FETCH_ENV,
  nonInteractiveFetchEnv,
  parsePorcelainV2Z,
  PUBLICATION_PREFLIGHT_REASONS,
  snapshotScope,
  UPSTREAM_FETCH_TIMEOUT_MS,
  validateLiteralPath,
  validateSelectionManifest,
} from '../src/scripts/delivery-selection-core.mjs';

const OID = '1'.repeat(40);
const OTHER_OID = '2'.repeat(40);

function ordinaryRecord({ xy = 'M.', path = 'file.txt' } = {}) {
  return `1 ${xy} N... 100644 100644 100644 ${OID} ${OTHER_OID} ${path}`;
}

function validManifest() {
  return {
    version: 1,
    source: {
      root: '/tmp/source',
      repositoryIdentity: '/tmp/source/.git',
      headOid: OID,
    },
    entries: [
      {
        path: 'src/file.txt',
        renameFrom: null,
        selectionOrigin: 'staged',
        inventory: {
          kind: 'ordinary',
          indexStatus: 'M',
          worktreeStatus: '.',
          partiallyStaged: false,
        },
        sourceHead: {
          from: null,
          to: { path: 'src/file.txt', oid: OID, mode: '100644' },
        },
        selected: {
          kind: 'blob',
          mode: '100644',
          digest: 'a'.repeat(64),
          oid: OTHER_OID,
        },
      },
    ],
  };
}

test('porcelain v2 parsing preserves NUL-delimited paths and distinct file states', () => {
  const value = Buffer.from(
    [
      '# branch.oid ignored',
      ordinaryRecord({ xy: 'MM', path: 'partial file.txt' }),
      `2 R. N... 100644 100644 100644 ${OID} ${OTHER_OID} R100 renamed.txt`,
      'old name.txt',
      '? untracked (literal).txt',
      '! ignored.txt',
      '',
    ].join('\0'),
  );

  const result = parsePorcelainV2Z(value);

  assert.deepEqual(
    result.entries.map(({ path, kind, staged, unstaged, partiallyStaged, renameFrom }) => ({
      path,
      kind,
      staged,
      unstaged,
      partiallyStaged,
      renameFrom,
    })),
    [
      {
        path: 'partial file.txt',
        kind: 'ordinary',
        staged: true,
        unstaged: true,
        partiallyStaged: true,
        renameFrom: undefined,
      },
      {
        path: 'renamed.txt',
        kind: 'rename',
        staged: true,
        unstaged: false,
        partiallyStaged: false,
        renameFrom: 'old name.txt',
      },
      {
        path: 'untracked (literal).txt',
        kind: 'untracked',
        staged: false,
        unstaged: true,
        partiallyStaged: false,
        renameFrom: undefined,
      },
    ],
  );
  assert.deepEqual(result.ignored, ['ignored.txt']);
});

test('porcelain v2 parsing rejects unmerged and unknown records', () => {
  assert.throws(
    () =>
      parsePorcelainV2Z(
        Buffer.from(`u UU N... 100644 100644 100644 100644 ${OID} ${OID} ${OID} file.txt\0`),
      ),
    (error) => error.code === 'UNSUPPORTED_PATH',
  );
  assert.throws(
    () => parsePorcelainV2Z(Buffer.from('x unsupported\0')),
    (error) => error.code === 'COMMAND_FAILED',
  );
});

test('literal path validation accepts special characters but rejects path interpretation', () => {
  assert.equal(validateLiteralPath('docs/(literal) name.txt'), 'docs/(literal) name.txt');

  for (const candidate of [
    '/absolute',
    '../escape',
    'nested/../escape',
    'nested//file',
    'trailing/',
    'wild*card',
    'question?.txt',
    ':pathspec',
    'C:/drive.txt',
    'back\\slash',
  ]) {
    assert.throws(
      () => validateLiteralPath(candidate),
      (error) => error.code === 'INVALID_PATH',
      candidate,
    );
  }
});

test('manifest validation binds a strict, non-overlapping schema', () => {
  const manifest = validManifest();
  assert.equal(validateSelectionManifest(manifest), manifest);

  const extraField = structuredClone(manifest);
  extraField.unconfirmed = true;
  assert.throws(
    () => validateSelectionManifest(extraField),
    (error) => error.code === 'INVALID_PAYLOAD',
  );

  const overlapping = structuredClone(manifest);
  overlapping.entries.push(structuredClone(overlapping.entries[0]));
  assert.throws(
    () => validateSelectionManifest(overlapping),
    (error) => error.code === 'INVALID_PAYLOAD',
  );

  const invalidDigest = structuredClone(manifest);
  invalidDigest.entries[0].selected.digest = 'not-a-digest';
  assert.throws(
    () => validateSelectionManifest(invalidDigest),
    (error) => error.code === 'INVALID_PAYLOAD',
  );
});

test('manifest validation binds an optional source index entry per endpoint', () => {
  const bound = validManifest();
  bound.entries[0].sourceIndex = { from: null, to: { oid: OTHER_OID, mode: '100644' } };
  assert.equal(validateSelectionManifest(bound), bound);

  const absent = structuredClone(bound);
  absent.entries[0].sourceIndex.to = { oid: null, mode: null };
  assert.equal(validateSelectionManifest(absent), absent);

  const renamed = structuredClone(bound);
  renamed.entries[0].renameFrom = 'src/old.txt';
  renamed.entries[0].sourceHead.from = { path: 'src/old.txt', oid: OID, mode: '100644' };
  renamed.entries[0].sourceIndex.from = { oid: null, mode: null };
  assert.equal(validateSelectionManifest(renamed), renamed);

  for (const mutate of [
    (value) => (value.from = { oid: OID, mode: '100644' }),
    (value) => (value.to = { path: 'src/file.txt', oid: OID, mode: '100644' }),
    (value) => (value.to = { oid: OID, mode: null }),
    (value) => (value.to = null),
    (value) => (value.extra = true),
    (value) => delete value.to,
  ]) {
    const invalid = structuredClone(bound);
    mutate(invalid.entries[0].sourceIndex);
    assert.throws(
      () => validateSelectionManifest(invalid),
      (error) => error.code === 'INVALID_PAYLOAD',
    );
  }
  const notObject = structuredClone(bound);
  notObject.entries = [null];
  assert.throws(
    () => validateSelectionManifest(notObject),
    (error) => error.code === 'INVALID_PAYLOAD',
  );
});

test('error envelopes redact content-bearing details and retain stable diagnostics', () => {
  const error = new DeliverySelectionError('SOURCE_DRIFT', 'selection changed', {
    path: 'src/file.txt',
    content: 'private source',
    nested: { bytes: Buffer.from('private bytes'), token: 'private token' },
  });

  assert.deepEqual(errorEnvelope('verify-source', error), {
    ok: false,
    operation: 'verify-source',
    data: null,
    dryRun: false,
    error: {
      code: 'SOURCE_DRIFT',
      message: 'selection changed',
      details: {
        path: 'src/file.txt',
        content: '[redacted]',
        nested: { bytes: '[redacted]', token: '[redacted]' },
      },
      exitCode: 3,
    },
  });
});

test('operation dispatch returns normalized success and failure envelopes', async () => {
  const unknown = await executeOperation('unknown', {});
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'INVALID_PAYLOAD');
  assert.equal(unknown.operation, 'unknown');

  const invalidTransfer = await executeOperation('transfer', {});
  assert.equal(invalidTransfer.ok, false);
  assert.equal(invalidTransfer.dryRun, true);
  assert.equal(invalidTransfer.error.code, 'INVALID_PAYLOAD');
});

test('the CLI emits one machine envelope, one diagnostic, and the stable exit status', () => {
  const script = fileURLToPath(new URL('../src/scripts/delivery-selection.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'unknown'], {
    input: '{}',
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  assert.equal(result.status, 2);
  const envelope = JSON.parse(result.stdout);
  assert.equal(envelope.ok, false);
  assert.equal(envelope.operation, 'unknown');
  assert.equal(envelope.error.code, 'INVALID_PAYLOAD');
  assert.equal(envelope.error.exitCode, 2);
  assert.equal(result.stderr, 'INVALID_PAYLOAD: unknown operation: unknown\n');
});

test('upstream operations are dispatched and mutation operations preview by default', () => {
  assert.ok(DELIVERY_SELECTION_OPERATIONS.includes('upstream-status'));
  assert.ok(DELIVERY_SELECTION_OPERATIONS.includes('fast-forward'));
  assert.deepEqual(
    [...DELIVERY_SELECTION_DRY_RUN_OPERATIONS],
    ['transfer', 'fast-forward', 'local-merge', 'local-merge-commit', 'local-merge-direct'],
  );

  assert.equal(isDryRun('fast-forward', undefined), true);
  assert.equal(isDryRun('fast-forward', false), true);
  assert.equal(isDryRun('fast-forward', true), false);
  assert.equal(isDryRun('transfer', undefined), true);
  assert.equal(isDryRun('transfer', true), false);
  for (const operation of ['upstream-status', 'inventory', 'reconcile', 'unknown']) {
    assert.equal(isDryRun(operation, undefined), false, operation);
    assert.equal(isDryRun(operation, true), false, operation);
  }
});

test('the upstream fetch environment cannot prompt for credentials or host keys', () => {
  assert.deepEqual(NON_INTERACTIVE_FETCH_ENV, {
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
  });
  assert.ok(Object.isFrozen(NON_INTERACTIVE_FETCH_ENV));
  assert.equal(UPSTREAM_FETCH_TIMEOUT_MS, 60000);
});

test('the default ssh of the upstream fetch runs in batch mode', () => {
  const base = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  assert.deepEqual(nonInteractiveFetchEnv(), { ...base, GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' });
  assert.deepEqual(nonInteractiveFetchEnv({ environment: { PATH: '/usr/bin' } }), {
    ...base,
    GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
  });
  // Empty and whitespace-only values count as unset.
  assert.deepEqual(
    nonInteractiveFetchEnv({
      environment: { GIT_SSH_COMMAND: ' ', GIT_SSH: '', GIT_SSH_VARIANT: '\t' },
      configuredSshCommand: '',
      configuredSshVariant: '  ',
    }),
    { ...base, GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' },
  );
});

test('a user-configured SSH command, program, or variant is left untouched by the fetch', () => {
  const base = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  const setups = [
    { environment: { GIT_SSH_COMMAND: 'ssh -o BatchMode=no -i ~/.ssh/deploy' } },
    { configuredSshCommand: 'ssh -i ~/.ssh/config-key' },
    { environment: { GIT_SSH: '/usr/bin/plink' } },
    { environment: { GIT_SSH_VARIANT: 'simple' } },
    { configuredSshVariant: 'putty' },
  ];
  for (const setup of setups) {
    const env = nonInteractiveFetchEnv(setup);
    assert.deepEqual(env, base, JSON.stringify(setup));
    assert.equal('GIT_SSH_COMMAND' in env, false, JSON.stringify(setup));
  }
});

test('the upstream fetch removes every inherited Git trace in both SSH branches', () => {
  const traced = {
    GIT_TRACE: '1',
    GIT_TRACE_PACKET: '1',
    GIT_TRACE_PACKFILE: '2',
    GIT_TRACE_REFS: '1',
    GIT_TRACE_CURL: '1',
    GIT_TRACE_CURL_NO_DATA: '1',
    GIT_TRACE2: '1',
    GIT_TRACE2_EVENT: '/tmp/x',
    GIT_TRACE2_PERF: '2',
    GIT_TRACE_SETUP: 'true',
    GIT_TRACE_PERFORMANCE: '1',
    GIT_TRACE_SOME_FUTURE_TARGET: '1',
    GIT_CURL_VERBOSE: '0',
  };
  const unrelated = { PATH: '/usr/bin', GIT_DIR: '/repo/.git', GIT_CURL_VERBOSE_X: '1' };
  const expectRemoved = (env, keys, label) => {
    for (const key of keys) {
      assert.ok(Object.hasOwn(env, key), `${label}: ${key}`);
      assert.equal(env[key], undefined, `${label}: ${key}`);
    }
    for (const key of Object.keys(unrelated)) {
      assert.equal(Object.hasOwn(env, key), false, `${label}: ${key}`);
    }
    assert.equal(env.GIT_TERMINAL_PROMPT, '0', label);
    assert.equal(env.GCM_INTERACTIVE, 'never', label);
  };
  for (const sshCommand of [undefined, 'sshpass -p SECRET ssh']) {
    const ssh = sshCommand === undefined ? {} : { GIT_SSH_COMMAND: sshCommand };
    // From the environment the SSH decision reads.
    expectRemoved(
      nonInteractiveFetchEnv({ environment: { ...traced, ...unrelated, ...ssh } }),
      Object.keys(traced),
      `environment ${sshCommand}`,
    );
    // From the environment the runner spreads the fetch env over, when it differs.
    expectRemoved(
      nonInteractiveFetchEnv({
        environment: ssh,
        inheritedEnvironment: { ...traced, ...unrelated },
      }),
      Object.keys(traced),
      `inherited ${sshCommand}`,
    );
  }
  // The trace variables are no SSH setup: the default ssh keeps its batch mode.
  assert.equal(
    nonInteractiveFetchEnv({ environment: traced, inheritedEnvironment: traced }).GIT_SSH_COMMAND,
    'ssh -o BatchMode=yes',
  );
  assert.equal(
    'GIT_SSH_COMMAND' in
      nonInteractiveFetchEnv({
        environment: { ...traced, GIT_SSH_COMMAND: 'sshpass -p SECRET ssh' },
      }),
    false,
  );
});

test('diagnostics are trimmed, capped, and never carry URL or token credentials', () => {
  assert.equal(diagnosticText(Buffer.from('  fatal: refused \n')), 'fatal: refused');
  assert.equal(diagnosticText(undefined), '');
  assert.equal(
    diagnosticText("fatal: unable to access 'https://user:tok3n@example.invalid/repo.git/'"),
    "fatal: unable to access 'https://***@example.invalid/repo.git/'",
  );
  // A password containing @ is redacted up to the last @ of the authority.
  assert.equal(
    diagnosticText('fatal: https://user:p@ss@example.invalid/repo.git'),
    'fatal: https://***@example.invalid/repo.git',
  );
  // Query strings and fragments carry tokens as often as userinfo does.
  assert.equal(
    diagnosticText(
      "fatal: unable to access 'https://example.invalid/repo.git/?access_token=s3cr3t&x=1': 403",
    ),
    "fatal: unable to access 'https://example.invalid/repo.git/?***': 403",
  );
  assert.equal(
    diagnosticText('fatal: repository https://example.invalid/repo.git#token=s3cr3t not found'),
    'fatal: repository https://example.invalid/repo.git#*** not found',
  );
  assert.equal(
    diagnosticText('fatal: https://u:pw@example.invalid:8443/r.git?sig=abc#frag'),
    'fatal: https://***@example.invalid:8443/r.git?***',
  );
  // Obvious token forms outside a URL are scrubbed too.
  assert.equal(diagnosticText('error: password=hunter2 rejected'), 'error: password=*** rejected');
  assert.equal(diagnosticText('> Authorization: Basic dXNlcjpzM2NyM3Q='), '> Authorization: ***');
  assert.equal(diagnosticText('header Bearer abc.def-ghi'), 'header Bearer ***');
  const pat = `ghp_${'A'.repeat(36)}`;
  assert.equal(diagnosticText(`fatal: token ${pat} expired`), 'fatal: token *** expired');
  // Ordinary diagnostics stay readable.
  assert.equal(
    diagnosticText("fatal: 'origin' does not appear to be a git repository"),
    "fatal: 'origin' does not appear to be a git repository",
  );
  const long = diagnosticText('x'.repeat(DIAGNOSTIC_MAX_LENGTH + 500));
  assert.equal(long.length, DIAGNOSTIC_MAX_LENGTH);
});

test('the fast-forward snapshot covers only entries in directories the merge can write', () => {
  const local = {
    dirty: ['README.md', 'src/app/edit.js', 'src/other/edit.js', 'web/app.js'],
    ignored: ['build.log', 'src/app/cache/', 'src/node_modules/', 'web/node_modules/', 'dist/'],
  };
  assert.deepEqual(snapshotScope(local, ['src/app/incoming.js']), {
    // The root and `src/` are ancestors of the incoming path, `src/app/` is its parent.
    dirty: ['README.md', 'src/app/edit.js'],
    ignored: ['build.log', 'dist', 'src/app/cache', 'src/node_modules'],
  });
  assert.deepEqual(snapshotScope(local, []), { dirty: [], ignored: [] });
  assert.deepEqual(snapshotScope({ dirty: ['SRC/App/Edit.js'], ignored: [] }, ['src/app/x.js']), {
    dirty: [],
    ignored: [],
  });
  assert.deepEqual(
    snapshotScope({ dirty: ['SRC/App/Edit.js'], ignored: [] }, ['src/app/x.js'], {
      ignoreCase: true,
    }),
    { dirty: ['SRC/App/Edit.js'], ignored: [] },
  );
});

test('upstream-status rejects a non-boolean fetch before touching the repository', async () => {
  for (const fetch of ['true', 1, null, {}]) {
    const envelope = await executeOperation('upstream-status', { root: '/nonexistent', fetch });
    assert.equal(envelope.ok, false, String(fetch));
    assert.equal(envelope.operation, 'upstream-status');
    assert.equal(envelope.dryRun, false);
    assert.equal(envelope.error.code, 'INVALID_PAYLOAD');
    assert.deepEqual(envelope.error.details, { field: 'fetch' });
  }
  const notObject = await executeOperation('upstream-status', []);
  assert.equal(notObject.error.code, 'INVALID_PAYLOAD');
});

test('fast-forward validates its pinned expectations and reports no mutation', async () => {
  const valid = {
    root: '/nonexistent',
    expectedBranch: 'main',
    expectedHeadOid: OID,
    expectedUpstreamOid: OTHER_OID,
  };
  const cases = [
    [{ ...valid, expectedBranch: undefined }, 'expectedBranch'],
    [{ ...valid, expectedBranch: '  ' }, 'expectedBranch'],
    [{ ...valid, expectedHeadOid: undefined }, 'expectedHeadOid'],
    [{ ...valid, expectedHeadOid: 'A'.repeat(40) }, 'expectedHeadOid'],
    [{ ...valid, expectedHeadOid: '1'.repeat(39) }, 'expectedHeadOid'],
    [{ ...valid, expectedHeadOid: '1'.repeat(50) }, 'expectedHeadOid'],
    [{ ...valid, expectedHeadOid: '1'.repeat(65) }, 'expectedHeadOid'],
    [{ ...valid, expectedUpstreamOid: undefined }, 'expectedUpstreamOid'],
    [{ ...valid, expectedUpstreamOid: 'HEAD' }, 'expectedUpstreamOid'],
    [{ ...valid, expectedUpstreamOid: `-${'1'.repeat(40)}` }, 'expectedUpstreamOid'],
  ];
  for (const [input, field] of cases) {
    for (const apply of [false, true]) {
      const envelope = await executeOperation('fast-forward', input, { apply });
      assert.equal(envelope.ok, false, field);
      assert.equal(envelope.operation, 'fast-forward');
      assert.equal(envelope.dryRun, !apply, field);
      assert.equal(envelope.error.code, 'INVALID_PAYLOAD', field);
      assert.equal(envelope.error.details.field, field);
      assert.equal(envelope.error.details.mutationMayHaveSucceeded, false, field);
    }
  }
});

test('overlap covers equal, parent, child, and gitlink paths only', () => {
  const incoming = { paths: ['docs/guide.md', 'src/lib', 'vendor/sub'], gitlinks: ['vendor/sub'] };

  assert.deepEqual(computeOverlap([], { paths: [], gitlinks: [] }), []);
  assert.deepEqual(computeOverlap(['docs/guide.md'], incoming), ['docs/guide.md', 'vendor/sub']);
  // A local file where the upstream adds a directory, and a local directory entry above it.
  assert.deepEqual(computeOverlap(['docs'], incoming), ['docs', 'vendor/sub']);
  assert.deepEqual(computeOverlap(['docs/'], incoming), ['docs/', 'vendor/sub']);
  // A local path below an incoming file that becomes a directory locally.
  assert.deepEqual(computeOverlap(['src/lib/index.js'], incoming), [
    'src/lib/index.js',
    'vendor/sub',
  ]);
  // Shared prefixes that are not path ancestors never overlap.
  assert.deepEqual(
    computeOverlap(['docs/guide.md.bak', 'src/library', 'doc'], {
      paths: incoming.paths,
      gitlinks: [],
    }),
    [],
  );
  // An incoming gitlink always overlaps, even with no local path at all.
  assert.deepEqual(computeOverlap([], incoming), ['vendor/sub']);
});

test('overlap folds case only when the repository ignores case', () => {
  const incoming = { paths: ['Docs/Guide.md'], gitlinks: [] };

  assert.deepEqual(computeOverlap(['docs/guide.md'], incoming), []);
  assert.deepEqual(computeOverlap(['docs/guide.md'], incoming, { ignoreCase: false }), []);
  assert.deepEqual(computeOverlap(['docs/guide.md'], incoming, { ignoreCase: true }), [
    'docs/guide.md',
  ]);
  assert.deepEqual(computeOverlap(['DOCS'], incoming, { ignoreCase: true }), ['DOCS']);
});

test('the normalization form folds on its own flag, independently of case', () => {
  // The same name in both normalization forms. Case folding and normalization are two independent
  // filesystem properties, so each flag folds only its own: `core.ignorecase` alone leaves an NFD
  // and an NFC spelling distinct, and `core.precomposeunicode` alone leaves case distinct.
  const nfc = 'docs/Übersicht.md'.normalize('NFC');
  const nfd = 'docs/Übersicht.md'.normalize('NFD');
  assert.notEqual(nfc, nfd);
  const incoming = { paths: [nfc], gitlinks: [] };

  assert.deepEqual(computeOverlap([nfd], incoming), []);
  assert.deepEqual(computeOverlap([nfd], incoming, { ignoreCase: true }), []);
  assert.deepEqual(computeOverlap([nfd], incoming, { precomposeUnicode: true }), [nfd]);
  assert.deepEqual(computeOverlap([nfd.toUpperCase()], incoming, { precomposeUnicode: true }), []);
  assert.deepEqual(
    computeOverlap([nfd.toUpperCase()], incoming, { ignoreCase: true, precomposeUnicode: true }),
    [nfd.toUpperCase()],
  );
  // The fast-forward snapshot scope folds the same way, so an entry beside an incoming path is
  // captured whichever form its directory name is spelled in — but only where the checkout says
  // the filesystem decomposes path names.
  const local = { dirty: ['docs/Ü/local.txt'.normalize('NFD')], ignored: [] };
  const incomingPaths = ['docs/Ü/incoming.txt'.normalize('NFC')];
  assert.deepEqual(snapshotScope(local, incomingPaths), { dirty: [], ignored: [] });
  assert.deepEqual(snapshotScope(local, incomingPaths, { ignoreCase: true }), {
    dirty: [],
    ignored: [],
  });
  assert.deepEqual(snapshotScope(local, incomingPaths, { precomposeUnicode: true }), {
    dirty: local.dirty,
    ignored: [],
  });
});

test('an unexpected runner exception before the merge is a COMMAND_FAILED without mutation', async () => {
  const runner = () => {
    throw Object.assign(new Error('runner exploded'), { code: 'EBOOM' });
  };
  const envelope = await executeOperation(
    'fast-forward',
    {
      root: process.cwd(),
      expectedBranch: 'main',
      expectedHeadOid: OID,
      expectedUpstreamOid: OTHER_OID,
    },
    { runner, apply: true },
  );
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'COMMAND_FAILED');
  assert.deepEqual(envelope.error.details, { mutationMayHaveSucceeded: false, cause: 'EBOOM' });
});

// The fetch guard and the hook suppression are exported for the mechanics helper, which composes
// its base-branch fetch from them; their behaviour stays exactly what upstream-status relies on.
test('the exported fetch guard refuses option-like remotes and malformed refs before git', async () => {
  const { fetchableUpstream, HOOKS_DISABLED } =
    await import('../src/scripts/delivery-selection-core.mjs');
  assert.deepEqual(HOOKS_DISABLED, ['-c', 'core.hooksPath=/dev/null']);
  // Frozen: an importer can spread the flags but never mutate the hook suppression for others.
  assert.ok(Object.isFrozen(HOOKS_DISABLED));
  const calls = [];
  const runner = async (call) => {
    calls.push(call);
    const real = spawnSync('git', call.args.slice(2), { encoding: 'utf8' });
    return { status: real.status, stdout: real.stdout, stderr: real.stderr };
  };
  for (const [remote, ref] of [
    ['-x', 'refs/heads/main'],
    ['ori\u0001gin', 'refs/heads/main'],
    ['origin', 'main'],
    ['origin', 'refs/heads/x:refs/heads/main'],
    ['origin', 'refs/heads/+x'],
    ['origin', 'refs/heads/a b'],
    ['origin', 'refs/heads/a\u0001b'],
  ]) {
    assert.equal(await fetchableUpstream('/repo', remote, ref, runner), false, `${remote} ${ref}`);
  }
  assert.equal(calls.length, 0, 'the textual guard refuses before any git call');
  assert.equal(await fetchableUpstream('/repo', 'origin', 'refs/heads/a..b', runner), false);
  assert.equal(await fetchableUpstream('/repo', 'origin', 'refs/heads/main', runner), true);
  // check-ref-format accepts a leading `-` inside the ref; `--` keeps it harmless at fetch time.
  assert.equal(
    await fetchableUpstream('/repo', 'origin', 'refs/heads/--upload-pack=x', runner),
    true,
  );
  assert.deepEqual(calls.at(-1).args, [
    '-C',
    '/repo',
    'check-ref-format',
    'refs/heads/--upload-pack=x',
  ]);
});

// Invariant for the publication-preflight tests below: the isolated delivery topology is kept.
// An unsupported writer is rejected before any mutation, and an admitted provider helper opens the
// pull request from the delivery branch, never from the source branch.
const PUBLICATION_PREFLIGHT_FIXTURE = {
  source: { branch: 'work' },
  base: 'main',
  head: 'effective-flow/deliver/add-widget',
};

test('publication-preflight is a dispatched read-only operation', () => {
  assert.ok(DELIVERY_SELECTION_OPERATIONS.includes('publication-preflight'));
  assert.ok(!DELIVERY_SELECTION_DRY_RUN_OPERATIONS.includes('publication-preflight'));
});

test('publication-preflight rejects an unsupported host-tool writer before any mutation', async () => {
  const payload = {
    ...PUBLICATION_PREFLIGHT_FIXTURE,
    hostPolicy: 'restricted',
    writer: {
      kind: 'host-tool',
      name: 'pull_request_create',
      explicitHead: false,
      boundBranch: 'work',
    },
  };
  const reasons = [
    'host-policy-restricted',
    'host-tool-not-supported-by-pr',
    'host-tool-no-explicit-head',
    'host-tool-bound-to-other-branch',
  ];

  const result = await executeOperation('publication-preflight', payload);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.dryRun, false);
  assert.equal(result.data.status, 'unsupported');
  assert.equal(result.data.scope, 'pair');
  assert.equal(result.data.head, 'effective-flow/deliver/add-widget');
  assert.equal(result.data.base, 'main');
  assert.equal(result.data.writer, 'host-tool');
  assert.equal(result.data.hostPolicy, 'restricted');
  assert.deepEqual(result.data.reasons, reasons);

  const script = fileURLToPath(new URL('../src/scripts/delivery-selection.mjs', import.meta.url));
  const cli = spawnSync(process.execPath, [script, 'publication-preflight'], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  assert.equal(cli.status, 0, cli.stderr);
  const envelope = JSON.parse(cli.stdout);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.status, 'unsupported');
  assert.deepEqual(envelope.data.reasons, reasons);
});

test('publication-preflight admits a provider helper and keeps the delivery branch as the head', async () => {
  const result = await executeOperation('publication-preflight', {
    ...PUBLICATION_PREFLIGHT_FIXTURE,
    hostPolicy: 'unrestricted',
    writer: { kind: 'provider-helper', probe: { ok: true, pullRequestCreate: true } },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.status, 'supported');
  assert.equal(result.data.scope, 'pair');
  assert.equal(result.data.writer, 'provider-helper');
  assert.deepEqual(result.data.reasons, []);
  assert.equal(result.data.head, 'effective-flow/deliver/add-widget');
  assert.equal(result.data.base, 'main');
  assert.notEqual(result.data.head, 'work');
  assert.notEqual(result.data.base, 'work');
});

// Invariant: the classifier's input schema is closed, so a writer the orchestrator described
// incompletely or with an unknown shape never reads as supported. Malformed input is the helper's
// INVALID_PAYLOAD envelope with exit code 2, through executeOperation and through the CLI.
test('publication-preflight rejects malformed input as INVALID_PAYLOAD with exit code 2', async () => {
  const helper = { kind: 'provider-helper', probe: { ok: true, pullRequestCreate: true } };
  const valid = { hostPolicy: 'unrestricted', writer: helper, source: { branch: 'work' } };
  const malformed = [
    ['not an object', []],
    ['unknown top-level key', { ...valid, extra: true }],
    ['missing hostPolicy', { writer: helper, source: { branch: 'work' } }],
    ['unknown hostPolicy', { ...valid, hostPolicy: 'open' }],
    ['head without base', { ...valid, head: 'effective-flow/deliver/add-widget' }],
    ['base without head', { ...valid, base: 'main' }],
    ['empty head', { ...valid, head: '', base: 'main' }],
    ['unknown writer kind', { ...valid, writer: { kind: 'git-push' } }],
    ['helper writer with an extra key', { ...valid, writer: { ...helper, name: 'x' } }],
    [
      'null probe under an unrestricted policy',
      { ...valid, writer: { kind: 'provider-helper', probe: null } },
    ],
    [
      'failed probe without a code',
      {
        ...valid,
        writer: { kind: 'provider-helper', probe: { ok: false, pullRequestCreate: null } },
      },
    ],
    [
      'successful probe carrying a code',
      {
        ...valid,
        writer: {
          kind: 'provider-helper',
          probe: { ok: true, code: 'AUTH_FAILED', pullRequestCreate: true },
        },
      },
    ],
    [
      'pullRequestCreate omitted',
      { ...valid, writer: { kind: 'provider-helper', probe: { ok: true } } },
    ],
    [
      'pullRequestCreate not a boolean or null',
      {
        ...valid,
        writer: { kind: 'provider-helper', probe: { ok: true, pullRequestCreate: 'yes' } },
      },
    ],
    [
      'host tool with a non-boolean explicitHead',
      {
        ...valid,
        hostPolicy: 'restricted',
        writer: { kind: 'host-tool', name: 'pr_tool', explicitHead: 'no', boundBranch: null },
      },
    ],
    [
      'host tool without boundBranch',
      {
        ...valid,
        hostPolicy: 'restricted',
        writer: { kind: 'host-tool', name: 'pr_tool', explicitHead: false },
      },
    ],
    ['source without branch', { ...valid, source: {} }],
    ['empty source branch', { ...valid, source: { branch: '' } }],
  ];
  for (const [label, payload] of malformed) {
    const result = await executeOperation('publication-preflight', payload);
    assert.equal(result.ok, false, label);
    assert.equal(result.error.code, 'INVALID_PAYLOAD', label);
    assert.equal(result.error.exitCode, 2, label);
  }

  const script = fileURLToPath(new URL('../src/scripts/delivery-selection.mjs', import.meta.url));
  const cli = spawnSync(process.execPath, [script, 'publication-preflight'], {
    input: JSON.stringify({ ...valid, hostPolicy: 'open' }),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  assert.equal(cli.status, 2, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).error.code, 'INVALID_PAYLOAD');
});

// Invariant: every unsupported result lists every applicable reason in one fixed order, so the
// stop report is deterministic and no reason hides another.
test('publication-preflight reports every applicable reason in the fixed order', async () => {
  assert.deepEqual(PUBLICATION_PREFLIGHT_REASONS, [
    'head-is-source-branch',
    'head-is-base',
    'host-policy-restricted',
    'helper-probe-failed',
    'pull-request-create-unsupported',
    'host-tool-not-supported-by-pr',
    'host-tool-no-explicit-head',
    'host-tool-bound-to-other-branch',
    'host-thread-launch-unavailable',
    'host-thread-read-back-unavailable',
  ]);
  // Head equals source and base at once, under a restricted policy, with a failed probe that also
  // reported no pull-request creation: reasons 1 to 5 together.
  const helper = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer: {
      kind: 'provider-helper',
      probe: { ok: false, code: 'UNSUPPORTED_CAPABILITY', pullRequestCreate: false },
    },
    source: { branch: 'main' },
    head: 'main',
    base: 'main',
  });
  assert.equal(helper.ok, true, JSON.stringify(helper));
  assert.equal(helper.data.status, 'unsupported');
  assert.deepEqual(helper.data.reasons, PUBLICATION_PREFLIGHT_REASONS.slice(0, 5));

  // Head equals the source branch only; a host tool bound elsewhere adds reasons 6 to 8.
  const tool = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer: { kind: 'host-tool', name: 'pr_tool', explicitHead: false, boundBranch: 'other' },
    source: { branch: 'work' },
    head: 'work',
    base: 'main',
  });
  assert.deepEqual(tool.data.reasons, [
    'head-is-source-branch',
    'host-policy-restricted',
    'host-tool-not-supported-by-pr',
    'host-tool-no-explicit-head',
    'host-tool-bound-to-other-branch',
  ]);
});

// Invariant: a skipped helper call (`probe: null`, only under a restricted policy) is not a failed
// probe: it contributes neither probe reason, so a restricted helper writer without a host tool
// yields host-policy-restricted alone.
test('publication-preflight treats a null probe as skipped, not failed', async () => {
  const result = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer: { kind: 'provider-helper', probe: null },
    source: { branch: 'work' },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.status, 'unsupported');
  assert.deepEqual(result.data.reasons, ['host-policy-restricted']);
  assert.equal(result.data.probeCode, null);
});

// Invariant: without head and base the classifier runs in writer scope (the deliver step 1.1
// observation): it echoes null head and base and never evaluates a head-dependent reason, so a
// host tool's bound branch cannot be judged before the delivery branch exists.
test('publication-preflight separates writer scope from pair scope', async () => {
  const writer = { kind: 'host-tool', name: 'pr_tool', explicitHead: true, boundBranch: 'work' };
  const early = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer,
    source: { branch: 'work' },
  });
  assert.equal(early.data.scope, 'writer');
  assert.equal(early.data.head, null);
  assert.equal(early.data.base, null);
  assert.deepEqual(early.data.reasons, ['host-policy-restricted', 'host-tool-not-supported-by-pr']);

  const pair = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer,
    source: { branch: 'work' },
    head: 'effective-flow/deliver/add-widget',
    base: 'main',
  });
  assert.equal(pair.data.scope, 'pair');
  assert.deepEqual(pair.data.reasons, [
    'host-policy-restricted',
    'host-tool-not-supported-by-pr',
    'host-tool-bound-to-other-branch',
  ]);

  // A host tool bound to the head itself is still unsupported: pr has no host-tool transport.
  const bound = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer: { ...writer, boundBranch: 'effective-flow/deliver/add-widget' },
    source: { branch: 'work' },
    head: 'effective-flow/deliver/add-widget',
    base: 'main',
  });
  assert.equal(bound.data.status, 'unsupported');
  assert.deepEqual(bound.data.reasons, ['host-policy-restricted', 'host-tool-not-supported-by-pr']);

  const helper = await executeOperation('publication-preflight', {
    hostPolicy: 'unrestricted',
    writer: { kind: 'provider-helper', probe: { ok: true, pullRequestCreate: true } },
    source: { branch: 'work' },
  });
  assert.equal(helper.data.scope, 'writer');
  assert.equal(helper.data.status, 'supported');
});

// Invariant: a failed repository-resolve or probe blocks the run with the helper's stable error
// code, so the stop report can carry the helper's structured remediation.
test('publication-preflight carries the helper code with helper-probe-failed', async () => {
  for (const code of ['CLI_MISSING', 'AUTH_FAILED', 'UNSUPPORTED_CAPABILITY', 'UNKNOWN_HOST']) {
    const result = await executeOperation('publication-preflight', {
      hostPolicy: 'unrestricted',
      writer: { kind: 'provider-helper', probe: { ok: false, code, pullRequestCreate: null } },
      ...PUBLICATION_PREFLIGHT_FIXTURE,
    });
    assert.equal(result.data.status, 'unsupported', code);
    assert.deepEqual(result.data.reasons, ['helper-probe-failed'], code);
    assert.equal(result.data.probeCode, code);
  }
});

// Invariant: the classifier applies the helper's own capability gate (`=== false`): a probe that
// did not report pull-request creation is supported, and only an explicit false blocks.
test('publication-preflight blocks only an explicit pullRequestCreate false', async () => {
  const run = (pullRequestCreate) =>
    executeOperation('publication-preflight', {
      hostPolicy: 'unrestricted',
      writer: { kind: 'provider-helper', probe: { ok: true, pullRequestCreate } },
      ...PUBLICATION_PREFLIGHT_FIXTURE,
    });
  const unreported = await run(null);
  assert.equal(unreported.data.status, 'supported');
  assert.deepEqual(unreported.data.reasons, []);
  const unsupported = await run(false);
  assert.equal(unsupported.data.status, 'unsupported');
  assert.deepEqual(unsupported.data.reasons, ['pull-request-create-unsupported']);
});

// Invariant: a host-thread writer is the transport a restricted host allows, so it is admitted
// without `host-policy-restricted` once it can bind an existing worktree and read the result back;
// the delivery branch stays the head, and the result names the transport `pr` publishes through.
const HOST_THREAD_WRITER = {
  kind: 'host-thread',
  writerName: 'pull_request_create',
  launcherName: 't3_thread_launch',
  bindsExistingWorktree: true,
  readBackAvailable: true,
};

test('publication-preflight admits a host-thread writer under a restricted policy', async () => {
  const writerScope = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer: HOST_THREAD_WRITER,
    source: { branch: 'work' },
  });
  assert.equal(writerScope.ok, true, JSON.stringify(writerScope));
  assert.equal(writerScope.data.status, 'supported');
  assert.equal(writerScope.data.scope, 'writer');
  assert.equal(writerScope.data.writer, 'host-thread');
  assert.deepEqual(writerScope.data.reasons, []);
  assert.equal(writerScope.data.transport, 'host-thread');

  const pair = await executeOperation('publication-preflight', {
    ...PUBLICATION_PREFLIGHT_FIXTURE,
    hostPolicy: 'restricted',
    writer: HOST_THREAD_WRITER,
  });
  assert.equal(pair.data.status, 'supported');
  assert.equal(pair.data.scope, 'pair');
  assert.equal(pair.data.base, 'main');
  assert.ok(!pair.data.reasons.includes('host-policy-restricted'));
  assert.equal(pair.data.transport, 'host-thread');
});

test('publication-preflight reports the host-thread capabilities that are missing', async () => {
  const run = (overrides) =>
    executeOperation('publication-preflight', {
      ...PUBLICATION_PREFLIGHT_FIXTURE,
      hostPolicy: 'restricted',
      writer: { ...HOST_THREAD_WRITER, ...overrides },
    });
  const noLaunch = await run({ bindsExistingWorktree: false });
  assert.equal(noLaunch.data.status, 'unsupported');
  assert.deepEqual(noLaunch.data.reasons, ['host-thread-launch-unavailable']);
  assert.equal(noLaunch.data.transport, null);
  const noReadBack = await run({ readBackAvailable: false });
  assert.deepEqual(noReadBack.data.reasons, ['host-thread-read-back-unavailable']);
  assert.equal(noReadBack.data.transport, null);
  const neither = await run({ bindsExistingWorktree: false, readBackAvailable: false });
  assert.deepEqual(neither.data.reasons, [
    'host-thread-launch-unavailable',
    'host-thread-read-back-unavailable',
  ]);
});

test('publication-preflight keeps the head guards for a host-thread writer in pair scope', async () => {
  const onSource = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer: HOST_THREAD_WRITER,
    source: { branch: 'work' },
    head: 'work',
    base: 'main',
  });
  assert.deepEqual(onSource.data.reasons, ['head-is-source-branch']);
  assert.equal(onSource.data.transport, null);
  const onBase = await executeOperation('publication-preflight', {
    hostPolicy: 'restricted',
    writer: HOST_THREAD_WRITER,
    source: { branch: 'work' },
    head: 'main',
    base: 'main',
  });
  assert.deepEqual(onBase.data.reasons, ['head-is-base']);
});

// Invariant: a host thread exists only under a restricted policy, and its fields are a closed set
// of two names and two booleans, so a mis-described writer never reads as supported.
test('publication-preflight rejects a host-thread writer outside its policy or shape', async () => {
  const base = { source: { branch: 'work' } };
  const malformed = [
    ['unrestricted policy', { ...base, hostPolicy: 'unrestricted', writer: HOST_THREAD_WRITER }],
    [
      'unknown field',
      { ...base, hostPolicy: 'restricted', writer: { ...HOST_THREAD_WRITER, extra: true } },
    ],
    [
      'non-boolean bindsExistingWorktree',
      {
        ...base,
        hostPolicy: 'restricted',
        writer: { ...HOST_THREAD_WRITER, bindsExistingWorktree: 'yes' },
      },
    ],
    [
      'non-boolean readBackAvailable',
      {
        ...base,
        hostPolicy: 'restricted',
        writer: { ...HOST_THREAD_WRITER, readBackAvailable: 1 },
      },
    ],
    [
      'missing launcherName',
      {
        ...base,
        hostPolicy: 'restricted',
        writer: Object.fromEntries(
          Object.entries(HOST_THREAD_WRITER).filter(([key]) => key !== 'launcherName'),
        ),
      },
    ],
  ];
  for (const [label, payload] of malformed) {
    const result = await executeOperation('publication-preflight', payload);
    assert.equal(result.ok, false, label);
    assert.equal(result.error.code, 'INVALID_PAYLOAD', label);
  }
});

// Invariant: `transport` names how `pr` publishes only a supported result; an unsupported result
// has none, and host-tool writers stay unsupported because `pr` has no host-tool transport.
test('publication-preflight names the transport only for a supported result', async () => {
  const helper = await executeOperation('publication-preflight', {
    ...PUBLICATION_PREFLIGHT_FIXTURE,
    hostPolicy: 'unrestricted',
    writer: { kind: 'provider-helper', probe: { ok: true, pullRequestCreate: true } },
  });
  assert.equal(helper.data.transport, 'provider-helper');
  const tool = await executeOperation('publication-preflight', {
    ...PUBLICATION_PREFLIGHT_FIXTURE,
    hostPolicy: 'restricted',
    writer: {
      kind: 'host-tool',
      name: 'pull_request_create',
      explicitHead: true,
      boundBranch: null,
    },
  });
  assert.equal(tool.data.status, 'unsupported');
  assert.ok(tool.data.reasons.includes('host-tool-not-supported-by-pr'));
  assert.equal(tool.data.transport, null);
});

// Invariant: a detached source has no branch to collide with, so only the head-versus-base
// comparison applies.
test('publication-preflight compares only head and base for a detached source', async () => {
  const run = (head) =>
    executeOperation('publication-preflight', {
      hostPolicy: 'unrestricted',
      writer: { kind: 'provider-helper', probe: { ok: true, pullRequestCreate: true } },
      source: { branch: null },
      head,
      base: 'main',
    });
  const fresh = await run('effective-flow/deliver/add-widget');
  assert.equal(fresh.data.status, 'supported');
  const onBase = await run('main');
  assert.deepEqual(onBase.data.reasons, ['head-is-base']);
});

// Invariant: local merge operations write only on `--apply`, and every payload error is
// reported before any Git call (the runner below fails the test if one is made), including an
// update call without its delivery branch, with an option-like one, or with the base as one.
test('local merge operations preview by default and reject malformed input before Git', async () => {
  for (const operation of ['local-merge', 'local-merge-commit', 'local-merge-direct']) {
    assert.ok(DELIVERY_SELECTION_OPERATIONS.includes(operation));
    assert.equal(isDryRun(operation, undefined), true);
    assert.equal(isDryRun(operation, true), false);
  }
  const runner = () => assert.fail('no Git call may run for a malformed payload');
  const missing = '/nonexistent/effective-flow-local-merge';
  const preflight = { sourceRoot: missing, runtimeStateRoot: missing, localBranch: 'main' };
  const update = {
    ...preflight,
    manifest: validManifest(),
    deliveryBranch: 'delivery',
    creationOid: OID,
    expectedOid: OID,
    targetOid: OTHER_OID,
  };
  const { deliveryBranch: _deliveryBranch, ...withoutBranch } = update;
  const cases = [
    ['local-merge', withoutBranch, {}],
    ['local-merge', { ...update, deliveryBranch: '-delivery' }, {}],
    ['local-merge', { ...update, deliveryBranch: 'main' }, {}],
    ['local-merge', { ...update, deliveryBranch: 7 }, {}],
    ['local-merge', {}, {}],
    ['local-merge', preflight, { apply: true }],
    ['local-merge', { ...preflight, extra: true, more: true, keys: true, here: true }, {}],
    ['local-merge', { ...update, expectedOid: OTHER_OID }, {}],
    ['local-merge', { ...update, expectedParents: [OTHER_OID, OID] }, {}],
    ['local-merge', { ...update, expectedParents: [OID] }, {}],
    ['local-merge', { ...update, targetOid: 'HEAD' }, {}],
    ['local-merge-commit', { deliveryRoot: missing }, {}],
    ['local-merge-commit', { deliveryRoot: missing }, { restore: true }],
    ['fast-forward', {}, { restore: true }],
  ];
  for (const [operation, input, options] of cases) {
    const envelope = await executeOperation(operation, input, { runner, ...options });
    assert.equal(envelope.ok, false, JSON.stringify(input));
    assert.equal(envelope.error.code, 'INVALID_PAYLOAD', JSON.stringify(input));
    assert.equal(envelope.error.exitCode, 2);
  }
});

// Invariant: the base-in-use check reads exactly the lifecycle's `branchesInUse` files; the list
// is mirrored because the lifecycle core imports this module.
test('the local-merge in-use files mirror the worktree lifecycle BRANCH_IN_USE_FILES', async () => {
  const { BRANCH_IN_USE_FILES } =
    await import('../src/scripts/effective-flow-state-worktree-core.mjs');
  assert.deepEqual([...LOCAL_MERGE_IN_USE_FILES], [...BRANCH_IN_USE_FILES]);
});
