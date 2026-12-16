// `pnpm eval all verify`: every suite in `EVAL_SUITES` verified against **one** build.
//
// The build is suite-independent — `buildPortableSkill` takes no suite and always stamps the same
// hash — so five single-suite calls build the identical tree five times. This builds it once per
// process into its own unique temp root and removes it afterwards. There is deliberately no cache
// across processes: a tree hash misses dirty and untracked files, the version files and the
// environment, which all feed `build.mjs`, and a cached build is exactly the stale verdict this gate
// must never give. The root is unique rather than shared because `build.mjs` swaps through fixed
// `dist.tmp` and `dist.bak` paths, so two concurrent runs sharing one would collide.
//
// Each suite's verdict is rendered by the same function as the single-suite form, so the text a
// suite prints here is the text `pnpm eval <suite> verify` prints. One suite throwing fails that
// suite only; the others are still verified against the same build.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { buildPortableSkill } from './build-identity.mjs';
import { verifyFreshness } from './round-core.mjs';
import { EVAL_SUITES, loadSuite } from './suite-loader.mjs';
import { renderVerifyError, renderVerifyReport, verifyMode } from './verify-render.mjs';

// One suite's output, written through to the console streams as it is produced and kept in emission
// order for the verdict file. The verdict file holds eval output only: the shared build's stderr
// belongs to no single suite and never passes through these sinks.
function teeSinks(stdout, stderr) {
  const captured = { stdout: '', stderr: '', combined: '' };
  const sink = (stream, key) => ({
    write(text) {
      captured[key] += text;
      captured.combined += text;
      stream.write(text);
      return true;
    },
  });
  return { captured, stdout: sink(stdout, 'stdout'), stderr: sink(stderr, 'stderr') };
}

function verdictPath(verdictDir, suite) {
  return resolve(verdictDir, `${suite}.txt`);
}

// Every argument is checked before anything is touched, as the single-suite form checks `--mode`
// before it builds: a typo costs a message, not a build, and leaves a reused `--verdict-dir` as it
// was. `resultsDirEnv` is `EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR`, passed in rather than read here so
// the rejection can be driven by a test. That seam names one suite's corpus; handing it to every
// suite would judge all of them against that one corpus. An empty value reads as unset, as it does
// for the single-suite form.
export function validateVerifyAllArguments({ mode, verdictDir, resultsDirEnv }) {
  const resolvedMode = verifyMode(mode);
  if (verdictDir !== undefined && (typeof verdictDir !== 'string' || verdictDir === '')) {
    throw new Error('--verdict-dir requires a directory');
  }
  if (resultsDirEnv !== undefined && resultsDirEnv !== '') {
    throw new Error(
      'all does not support EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR; verify one suite instead',
    );
  }
  return resolvedMode;
}

// Returns `{ failed, results }`, one result per suite in `suites` order. `failed` is set
// when any suite fails in the given mode, throws, or its verdict file cannot be written. A failing
// suite load or build throws instead: no suite was verified, so there is no per-suite result to give.
// `load`, `build`, `verify` and `tempRoot` are injectable so the orchestration can be tested without
// a real build.
export async function verifyAllSuites({
  mode,
  verdictDir,
  resultsDirEnv,
  stdout,
  stderr,
  suites = EVAL_SUITES,
  load = loadSuite,
  build = buildPortableSkill,
  verify = verifyFreshness,
  tempRoot = () => mkdtempSync(resolve(tmpdir(), 'effective-flow-eval-verify-')),
}) {
  const resolvedMode = validateVerifyAllArguments({ mode, verdictDir, resultsDirEnv });
  // Cleared once a run has started, before the build: a reused directory must never show a verdict
  // from an earlier run, least of all after this run's build failed.
  if (verdictDir !== undefined) {
    mkdirSync(verdictDir, { recursive: true });
    for (const name of suites) rmSync(verdictPath(verdictDir, name), { force: true });
  }
  // Loaded before the build, so a broken configuration fails the run without paying for one.
  const loaded = [];
  for (const name of suites) loaded.push(await load(name));

  const outputRoot = tempRoot();
  try {
    const skillRoot = build(outputRoot);
    let failed = false;
    const results = [];
    for (const suite of loaded) {
      stdout.write(`== ${suite.name} ==\n`);
      const sinks = teeSinks(stdout, stderr);
      let suiteFailed;
      try {
        const report = verify(suite, { skillRoot });
        suiteFailed = renderVerifyReport(report, {
          suite: suite.name,
          mode: resolvedMode,
          stdout: sinks.stdout,
          stderr: sinks.stderr,
        });
      } catch (error) {
        renderVerifyError(error, { stderr: sinks.stderr });
        suiteFailed = true;
      }
      if (verdictDir !== undefined) {
        try {
          writeFileSync(verdictPath(verdictDir, suite.name), sinks.captured.combined);
        } catch (error) {
          stderr.write(`cannot write the ${suite.name} verdict file: ${error.message}\n`);
          suiteFailed = true;
        }
      }
      failed ||= suiteFailed;
      results.push({ suite: suite.name, failed: suiteFailed, ...sinks.captured });
    }
    return { failed, results };
  } finally {
    rmSync(outputRoot, { recursive: true, force: true });
  }
}
