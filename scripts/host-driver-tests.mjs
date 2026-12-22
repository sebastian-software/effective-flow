import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';

const DEFAULT_PYTHON_TIMEOUT = 150_000;

// The Python cases are spread over several node:test files so a parallel `node --test` runs them
// concurrently; each file's share is a set of Python modules (an identity's first dotted segment).
// The catch-all file `test/host-driver.test.mjs` receives every module not assigned here, so a new
// or renamed module can never be lost. Shares are balanced by measured serial module seconds.
export const HOST_DRIVER_CATCH_ALL = 'host-driver';
export const HOST_DRIVER_PARTITION = Object.freeze({
  'host-driver-remaining-admission': Object.freeze([
    'test_remaining_stage_composed',
    'test_remaining_stage_admission',
  ]),
  'host-driver-remaining-stage': Object.freeze(['test_remaining_stage', 'test_host_driver']),
  'host-driver-remaining-worker': Object.freeze([
    'test_remaining_stage_worker',
    'test_pin_canonicalization',
    'test_composed_release',
  ]),
});

export function selectPythonCases(identities, key, partition = HOST_DRIVER_PARTITION) {
  const moduleOf = (identity) => identity.split('.', 1)[0];
  if (key === HOST_DRIVER_CATCH_ALL) {
    const assigned = new Set(Object.values(partition).flat());
    return identities.filter((identity) => !assigned.has(moduleOf(identity)));
  }
  const modules = partition[key];
  if (!modules) throw new Error(`Unknown host-driver test partition: ${key}`);
  const selected = identities.filter((identity) => modules.includes(moduleOf(identity)));
  const missing = modules.filter(
    (module) => !selected.some((identity) => moduleOf(identity) === module),
  );
  if (missing.length) {
    throw new Error(
      `Host-driver partition ${key} assigns undiscovered Python modules: ${missing.join(', ')}`,
    );
  }
  return selected;
}

export function pythonCaseBudgets(identity) {
  switch (identity) {
    // Recovery calibration (base, load, W): test_remaining_stage_composed.py, run_composed_batch.
    // Effective wait 270 s +30 s teardown = 300 s inner; Python +30 s, Node +30 s.
    case 'test_remaining_stage_composed.ComposedRemainingStageContracts.test_real_six_worker_recovery_preserves_original_closures_and_next_batch_gate':
      return { pythonTimeout: 330_000, nodeTimeout: 360_000 };
    // Unknown-start calibration (base, load, W): same place. Effective wait 280 s
    // +30 s teardown = 310 s inner; Python +30 s, Node +30 s.
    case 'test_remaining_stage_composed.ComposedRemainingStageContracts.test_real_unknown_start_blocks_next_batch_without_refunding_admission':
      return { pythonTimeout: 340_000, nodeTimeout: 370_000 };
    case 'test_remaining_stage_worker.RemainingStageWorkerContracts.test_changed_prior_seal_or_future_batch_artifact_stops_next_batch':
      // Calibration on base 124b104c (2026-12-12): parallel pnpm test, no busy loops;
      // load1 mean 29.96, peak 32.21. 5/5 runs completed under a 900 s cap, worst
      // W = 216.776 s. W + max(30 s, .5 * W), rounded up to 10 s: 330 s effective
      // case deadline; +30 s teardown = Python 360 s; Node +30 s.
      return { pythonTimeout: 360_000, nodeTimeout: 390_000 };
    case 'test_first_stage.FirstStageAuthentication.test_seal_native_findings_and_unknown_cleanup_block_the_next_submit':
      // Calibration on base cc3ea4d1 (2026-11-29): parallel pnpm test + 8 busy loops;
      // load1 mean 46.6, peak 51.0. The 150 s Python owner killed the baseline
      // (ETIMEDOUT, no inner deadline reported). A temporary 360 s cap completed
      // in W = 223.380 s outer wall (Python 222.914 s).
      // W + max(30 s, .5 * W), rounded up to 10 s: Python 340 s; Node +30 s.
      return { pythonTimeout: 340_000, nodeTimeout: 370_000 };
    case 'test_first_stage.FirstStageAuthentication.test_stage_five_clean_synthetic_seals_stop_with_partial_acceptance_only':
      // Calibration on base cc3ea4d1 (2026-11-29): parallel pnpm test + 8 busy loops;
      // load1 mean 47.44, peak 49.38 during 20:58:38–21:00:59 Europe/Berlin
      // (28 samples). Baseline censored by the 150 s Python owner (ETIMEDOUT,
      // no inner deadline reported); temporary 360 s cap: W = 139.993 s outer
      // wall (Python 139.277 s). W + max(30 s, .5 * W), rounded up to 10 s:
      // Python 210 s; Node +30 s. The rerun does not replace the censored baseline.
      return { pythonTimeout: 210_000, nodeTimeout: 240_000 };
    default:
      return { pythonTimeout: DEFAULT_PYTHON_TIMEOUT, nodeTimeout: 180_000 };
  }
}

const activeRuns = new Set();
let ownerExitCode;
const ownerSignalHandlers = new Map(
  [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ].map(([signal, exitCode]) => [
    signal,
    () => {
      ownerExitCode ??= exitCode;
      process.exitCode = ownerExitCode;
      for (const cancel of activeRuns) cancel(signal);
    },
  ]),
);

function trackRun(cancel) {
  activeRuns.add(cancel);
  if (activeRuns.size === 1) {
    for (const [signal, handler] of ownerSignalHandlers) process.on(signal, handler);
  }
}

function releaseRun(cancel) {
  activeRuns.delete(cancel);
  if (activeRuns.size) return;
  for (const [signal, handler] of ownerSignalHandlers) process.off(signal, handler);
  if (ownerExitCode !== undefined) process.exit(ownerExitCode);
}

const discovery = `import json, sys, unittest
loader = unittest.TestLoader()
suite = loader.discover(sys.argv[1], pattern='test_*.py')
if loader.errors:
    raise RuntimeError('Python unittest discovery failed:\\n' + '\\n'.join(loader.errors))
def cases(suite):
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from cases(item)
        else:
            yield item.id()
identities = list(cases(suite))
if not identities:
    raise RuntimeError('No Python unittest cases discovered')
print(json.dumps(identities))
`;

function hasLiveMacProcessGroup(pid) {
  const result = spawnSync('/bin/ps', ['-ax', '-o', 'pgid=', '-o', 'stat='], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`ps failed to inspect Python process group ${pid}`);
  return result.stdout.split('\n').some((line) => {
    const [group, state] = line.trim().split(/\s+/);
    return Number(group) === pid && !state?.startsWith('Z');
  });
}

function runPython(
  root,
  args,
  { timeout = DEFAULT_PYTHON_TIMEOUT, killGrace = 1_000, signal, capture = false } = {},
) {
  return new Promise((resolveRun, rejectRun) => {
    if (ownerExitCode !== undefined) {
      rejectRun(new Error('Python unittest owner is shutting down'));
      return;
    }
    if (signal?.aborted) {
      rejectRun(signal.reason);
      return;
    }
    const driverDirectory = resolve(root, 'evals/host-driver');
    const testsDirectory = resolve(driverDirectory, 'tests');
    const child = spawn('python3', ['-B', ...args], {
      cwd: root,
      env: {
        ...process.env,
        PYTHONDONTWRITEBYTECODE: '1',
        // Read only by case_budget_seconds() in evals/host-driver/tests/liveness_wait.py.
        EFFECTIVE_FLOW_HOST_DRIVER_CASE_BUDGET_SECONDS: String(timeout / 1000),
        PYTHONPATH: [testsDirectory, driverDirectory, process.env.PYTHONPATH]
          .filter(Boolean)
          .join(delimiter),
      },
      detached: true,
      stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    });
    let output = '';
    let failure;
    let closed = false;
    let cleanupStarted = false;
    let cleanupComplete = false;
    let settled = false;
    let exitCode;
    let exitSignal;
    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
    });
    const finish = () => {
      if (settled || !closed || !cleanupComplete) return;
      settled = true;
      clearTimeout(deadline);
      signal?.removeEventListener('abort', abort);
      if (failure) {
        failure.status = exitCode;
        failure.signal = exitSignal;
        rejectRun(failure);
      } else if (exitCode !== 0) {
        rejectRun(
          Object.assign(new Error(`Python unittest exited with ${exitSignal ?? exitCode}`), {
            status: exitCode,
            signal: exitSignal,
          }),
        );
      } else {
        resolveRun(output);
      }
      releaseRun(abortOwner);
    };
    const killGroup = (requestedSignal) => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, requestedSignal);
      } catch (error) {
        if (error.code !== 'ESRCH') failure ??= error;
      }
    };
    const cleanup = () => {
      if (cleanupStarted) return;
      cleanupStarted = true;
      if (!child.pid) {
        cleanupComplete = true;
        finish();
        return;
      }
      try {
        process.kill(-child.pid, 0);
      } catch (error) {
        if (error.code !== 'ESRCH') failure ??= error;
        cleanupComplete = true;
        finish();
        return;
      }
      killGroup('SIGTERM');
      setTimeout(() => {
        killGroup('SIGKILL');
        const stopDeadline = Date.now() + killGrace;
        const checkStopped = () => {
          let running = false;
          try {
            if (process.platform === 'darwin') {
              // A zombie-only group can report EPERM to kill(0) on macOS.
              running = hasLiveMacProcessGroup(child.pid);
            } else {
              process.kill(-child.pid, 0);
              running = true;
            }
            if (process.platform === 'linux') {
              running = readdirSync('/proc').some((entry) => {
                if (!/^\d+$/.test(entry)) return false;
                try {
                  const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
                  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
                  return Number(fields[2]) === child.pid && !['Z', 'X'].includes(fields[0]);
                } catch (error) {
                  if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error;
                  return false;
                }
              });
            }
          } catch (error) {
            if (error.code !== 'ESRCH') failure ??= error;
          }
          if (running && Date.now() < stopDeadline) {
            setTimeout(checkStopped, 10);
            return;
          }
          if (running) failure ??= new Error('Python unittest process group did not stop');
          cleanupComplete = true;
          finish();
        };
        checkStopped();
      }, killGrace);
    };
    const terminate = (error) => {
      failure ??= error;
      cleanup();
    };
    const abort = () =>
      terminate(
        Object.assign(new Error('Python unittest aborted', { cause: signal.reason }), {
          code: 'ABORT_ERR',
        }),
      );
    const abortOwner = (ownerSignal) =>
      terminate(
        Object.assign(new Error(`Python unittest owner received ${ownerSignal}`), {
          code: 'ABORT_ERR',
        }),
      );
    const deadline = setTimeout(
      () =>
        terminate(
          Object.assign(new Error(`Python unittest timed out after ${timeout} ms`), {
            code: 'ETIMEDOUT',
          }),
        ),
      timeout,
    );
    signal?.addEventListener('abort', abort, { once: true });
    trackRun(abortOwner);
    child.on('error', (error) => {
      failure ??= error;
    });
    child.on('exit', cleanup);
    child.on('close', (code, childSignal) => {
      closed = true;
      exitCode = code;
      exitSignal = childSignal;
      cleanup();
      finish();
    });
  });
}

export async function discoverPythonCases(root) {
  const output = await runPython(
    root,
    ['-c', discovery, resolve(root, 'evals/host-driver/tests')],
    { capture: true },
  );
  const identities = JSON.parse(output);
  if (
    !Array.isArray(identities) ||
    !identities.length ||
    identities.some((identity) => typeof identity !== 'string' || !identity)
  ) {
    throw new Error('Invalid Python unittest discovery result');
  }
  return identities;
}

export function runPythonCase(root, identity, options) {
  return runPython(root, ['-m', 'unittest', '-v', identity], options);
}
