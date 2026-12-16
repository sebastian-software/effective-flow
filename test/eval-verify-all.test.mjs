import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { verifyAllSuites, validateVerifyAllArguments } from '../evals/_scaffold/verify-all.mjs';
import { EVAL_SUITES, loadSuite } from '../evals/_scaffold/suite-loader.mjs';
import { renderVerifyError, renderVerifyReport } from '../evals/_scaffold/verify-render.mjs';

const repositoryRoot = resolve(import.meta.dirname, '..');

function sink() {
  const state = { text: '' };
  return { state, write: (text) => ((state.text += text), true) };
}

function scratch() {
  return mkdtempSync(join(tmpdir(), 'ef-verify-all-'));
}

const NAMES = ['alpha', 'beta', 'gamma'];

// A run with injected stubs; `report` per suite defaults to a clean current report.
function harness({
  report = () => ({
    requiredRuns: 1,
    resultsDir: '/r',
    scenarios: [],
    debt: [],
    blocking: [],
    findings: [],
  }),
  buildImpl,
  loadImpl,
} = {}) {
  const calls = { build: [], verify: [], temp: [] };
  const base = scratch();
  const out = sink();
  const err = sink();
  return {
    calls,
    base,
    out,
    err,
    args: {
      suites: NAMES,
      stdout: out,
      stderr: err,
      load: loadImpl ?? (async (name) => ({ name })),
      build:
        buildImpl ??
        ((root) => {
          calls.build.push(root);
          return join(root, 'skill');
        }),
      verify: (suite, options) => {
        calls.verify.push({ suite: suite.name, ...options });
        return report(suite.name);
      },
      tempRoot: () => {
        const root = mkdtempSync(join(base, 'root-'));
        calls.temp.push(root);
        return root;
      },
    },
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}

test('one build serves every suite and each suite gets the same skill root', async () => {
  // Invariant: `all verify` builds the suite-independent skill exactly once and verifies every
  // suite against that one tree, so five suites never pay for five builds.
  const h = harness();
  try {
    const { failed, results } = await verifyAllSuites({ mode: 'report', ...h.args });
    assert.equal(h.calls.build.length, 1);
    assert.deepEqual(
      h.calls.verify.map((call) => call.suite),
      NAMES,
    );
    assert.equal(new Set(h.calls.verify.map((call) => call.skillRoot)).size, 1);
    assert.equal(h.calls.verify[0].skillRoot, join(h.calls.build[0], 'skill'));
    assert.equal(failed, false);
    assert.deepEqual(
      results.map((result) => result.suite),
      NAMES,
    );
    for (const name of NAMES) assert.ok(h.out.state.text.includes(`== ${name} ==\n`));
  } finally {
    h.cleanup();
  }
});

test('one suite throwing fails only that suite and the others still run', async () => {
  // Invariant: a verifier error is that suite's verdict; it never stops the remaining suites from
  // being verified against the shared build.
  const h = harness({
    report: (name) => {
      if (name === 'beta') throw new Error('corpus unreadable');
      return {
        requiredRuns: 1,
        resultsDir: '/r',
        scenarios: [],
        debt: [],
        blocking: [],
        findings: [],
      };
    },
  });
  const dir = join(h.base, 'verdicts');
  try {
    const { failed, results } = await verifyAllSuites({
      mode: 'report',
      verdictDir: dir,
      ...h.args,
    });
    assert.equal(failed, true);
    assert.deepEqual(
      results.map((result) => [result.suite, result.failed]),
      [
        ['alpha', false],
        ['beta', true],
        ['gamma', false],
      ],
    );
    assert.equal(results[1].stderr, 'corpus unreadable\n');
    assert.equal(h.calls.verify.length, 3);
    assert.equal(h.calls.build.length, 1);
    // Invariant: a throwing suite still gets its verdict file holding its error output, and the
    // other suites' verdict files are written as usual.
    assert.equal(readFileSync(join(dir, 'beta.txt'), 'utf8'), 'corpus unreadable\n');
    for (const name of ['alpha', 'gamma']) {
      assert.equal(
        readFileSync(join(dir, `${name}.txt`), 'utf8'),
        results.find((result) => result.suite === name).combined,
      );
    }
  } finally {
    h.cleanup();
  }
});

test('a verdict file that cannot be written fails the run and names the suite', async () => {
  // Invariant: an unwritable verdict file is a failure with a message naming the suite, never a
  // silent pass that leaves CI without that suite's verdict.
  let dir;
  const h = harness({
    buildImpl: (root) => {
      // Created after the stale-file removal, so writing `beta.txt` hits a directory.
      mkdirSync(join(dir, 'beta.txt'));
      return join(root, 'skill');
    },
  });
  dir = join(h.base, 'verdicts');
  try {
    const { failed, results } = await verifyAllSuites({
      mode: 'report',
      verdictDir: dir,
      ...h.args,
    });
    assert.equal(failed, true);
    assert.deepEqual(
      results.map((result) => [result.suite, result.failed]),
      [
        ['alpha', false],
        ['beta', true],
        ['gamma', false],
      ],
    );
    assert.match(h.err.state.text, /cannot write the beta verdict file: /);
    assert.ok(existsSync(join(dir, 'gamma.txt')));
  } finally {
    h.cleanup();
  }
});

const DEBT_REPORT = {
  requiredRuns: 1,
  resultsDir: '/r',
  scenarios: [{ scenario: 's', state: 'stale', runs: [], drift: [] }],
  debt: ['s is stale'],
  blocking: [],
  findings: [],
  failsReport: false,
  failsStrict: true,
};

test('report mode tolerates debt while strict mode fails on it', async () => {
  // Invariant: the exit aggregation follows the per-suite mode rule: debt alone passes `report` and
  // fails `strict`; blocking evidence fails both.
  for (const [mode, expected] of [
    ['report', false],
    ['strict', true],
    [undefined, false],
  ]) {
    const h = harness({ report: () => DEBT_REPORT });
    try {
      const { failed } = await verifyAllSuites({ mode, ...h.args });
      assert.equal(failed, expected, String(mode));
    } finally {
      h.cleanup();
    }
  }
  const h = harness({ report: () => ({ ...DEBT_REPORT, failsReport: true, blocking: ['bad'] }) });
  try {
    const { failed } = await verifyAllSuites({ mode: 'report', ...h.args });
    assert.equal(failed, true);
  } finally {
    h.cleanup();
  }
});

test('verdict files are cleared before the build and hold exactly that suite output', async () => {
  // Invariant: a reused verdict directory never shows an earlier run's verdict, and each
  // `<suite>.txt` equals the eval output of that suite alone.
  const h = harness({ report: () => DEBT_REPORT });
  const dir = join(h.base, 'verdicts');
  try {
    const { results } = await verifyAllSuites({ mode: 'strict', verdictDir: dir, ...h.args });
    for (const result of results) {
      assert.equal(readFileSync(join(dir, `${result.suite}.txt`), 'utf8'), result.combined);
      assert.ok(result.combined.includes('corpus: /r'));
      assert.ok(!result.combined.includes('=='));
    }
    assert.deepEqual(
      readdirSync(dir).sort(),
      NAMES.map((name) => `${name}.txt`),
    );

    // A stale file from an earlier run is gone before the build, so a throwing build leaves none.
    const stale = join(dir, 'alpha.txt');
    writeFileSync(stale, 'old verdict');
    const h2 = harness({
      buildImpl: () => {
        assert.equal(existsSync(stale), false, 'stale verdict still present at build time');
        throw new Error('build broke');
      },
    });
    try {
      await assert.rejects(
        verifyAllSuites({ mode: 'report', verdictDir: dir, ...h2.args }),
        /build broke/,
      );
      assert.equal(existsSync(stale), false);
      assert.deepEqual(readdirSync(dir), []);
    } finally {
      h2.cleanup();
    }
  } finally {
    h.cleanup();
  }
});

test('a suite load failure throws before the build and the temp root is cleaned', async () => {
  // Invariant: a broken suite configuration fails the run without paying for a build.
  const h = harness({
    loadImpl: async (name) => {
      if (name === 'beta') throw new Error('beta is not a usable suite configuration');
      return { name };
    },
  });
  try {
    await assert.rejects(verifyAllSuites({ mode: 'report', ...h.args }), /beta is not a usable/);
    assert.equal(h.calls.build.length, 0);
    assert.equal(h.calls.temp.length, 0);
  } finally {
    h.cleanup();
  }
});

test('the temporary build root is removed on success and on a throwing build', async () => {
  // Invariant: the per-process build output never outlives the run, whether it passes or breaks.
  const ok = harness();
  try {
    await verifyAllSuites({ mode: 'report', ...ok.args });
    assert.equal(ok.calls.temp.length, 1);
    assert.equal(existsSync(ok.calls.temp[0]), false);
  } finally {
    ok.cleanup();
  }
  const broken = harness({
    buildImpl: () => {
      throw new Error('boom');
    },
  });
  try {
    await assert.rejects(verifyAllSuites({ mode: 'report', ...broken.args }), /boom/);
    assert.equal(existsSync(broken.calls.temp[0]), false);
  } finally {
    broken.cleanup();
  }
});

test('argument validation rejects before anything is touched', () => {
  // Invariant: a mode typo or a corpus override is a message, never a build or a silent pass.
  assert.throws(
    () => validateVerifyAllArguments({ mode: 'strcit' }),
    /^Error: --mode accepts report or strict, not strcit$/,
  );
  assert.throws(
    () => validateVerifyAllArguments({ resultsDirEnv: '/x' }),
    /^Error: all does not support EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR; verify one suite instead$/,
  );
  assert.equal(validateVerifyAllArguments({ resultsDirEnv: '' }), 'report');
  assert.equal(validateVerifyAllArguments({ resultsDirEnv: undefined, mode: 'strict' }), 'strict');
});

test('the verdict renderer reproduces the golden output captured before extraction', () => {
  // Invariant: a suite's verdict text, stderr, interleaving and exit status are byte-identical
  // between `pnpm eval <suite> verify` and the shared renderer `all verify` uses.
  const directory = join(repositoryRoot, 'test/fixtures/eval-verify-render');
  const fixtures = readdirSync(directory).filter((name) => name.endsWith('.json'));
  assert.ok(fixtures.length >= 4);
  for (const name of fixtures) {
    const fixture = JSON.parse(readFileSync(join(directory, name), 'utf8'));
    const out = { text: '' };
    const err = { text: '' };
    const combined = { text: '' };
    const stdout = { write: (t) => ((out.text += t), (combined.text += t), true) };
    const stderr = { write: (t) => ((err.text += t), (combined.text += t), true) };
    let failed;
    if (fixture.error) {
      renderVerifyError(new Error(fixture.error.message), { stderr });
      failed = true;
    } else {
      failed = renderVerifyReport(fixture.report, {
        suite: fixture.suite,
        mode: fixture.mode,
        stdout,
        stderr,
      });
    }
    assert.equal(out.text, fixture.stdout, `${name} stdout`);
    assert.equal(err.text, fixture.stderr, `${name} stderr`);
    assert.equal(combined.text, fixture.combined, `${name} combined`);
    assert.equal(failed ? 1 : 0, fixture.exitCode, `${name} exit status`);
  }
});

test('the CLI rejects bad arguments before any build starts', () => {
  // Invariant: every argument error surfaces as its exact message with exit 1 and no build; a
  // nonexistent TMPDIR would make any mkdtemp (the build root) fail with ENOENT.
  const cases = [
    { args: ['all', 'prepare'], message: 'all only supports verify' },
    {
      args: ['all', 'verify', '--mode', 'strcit'],
      message: '--mode accepts report or strict, not strcit',
    },
    {
      args: ['merge-gate', 'verify', '--verdict-dir', 'x'],
      message: 'verify does not accept --verdict-dir',
    },
    {
      args: ['all', 'verify'],
      env: { EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR: '/somewhere' },
      message:
        'all does not support EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR; verify one suite instead',
    },
  ];
  for (const { args, env = {}, message } of cases) {
    const result = spawnSync(process.execPath, ['evals/eval.mjs', ...args], {
      cwd: repositoryRoot,
      encoding: 'utf8',
      timeout: 30_000,
      env: { ...process.env, TMPDIR: '/nonexistent-ef-tmpdir', ...env },
    });
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1, `${args.join(' ')}: ${output}`);
    assert.ok(output.includes(message), `${args.join(' ')}: ${output}`);
    assert.doesNotMatch(output, /ENOENT|mkdtemp/, args.join(' '));
  }
});

test('EVAL_SUITES names exactly the suite directories and the reserved all name is no suite', async () => {
  // Invariant: a new suite directory cannot be left out of `all verify`, and `all` cannot be
  // loaded as a suite.
  const declared = readdirSync(join(repositoryRoot, 'evals'), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name !== '_scaffold' &&
        existsSync(join(repositoryRoot, 'evals', entry.name, 'suite.config.mjs')),
    )
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual([...EVAL_SUITES].sort(), declared);
  await assert.rejects(loadSuite('all'), /reserved name/);
});
