#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createProcessRunner, terminateActiveProcessGroups } from './process-runner.mjs';
import { readySnapshot } from './merge-gate-ready-snapshot-core.mjs';

// The tracker children use detached groups. Stop all groups owned by this CLI on exit.
export function forwardSnapshotTermination(
  target = process,
  terminate = terminateActiveProcessGroups,
) {
  const onExit = () => terminate('SIGKILL');
  const handlers = [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ].map(([signal, code]) => {
    const handler = () => {
      terminate('SIGKILL');
      target.exit(code);
    };
    target.once(signal, handler);
    return [signal, handler];
  });
  target.once('exit', onExit);
  return () => {
    target.off('exit', onExit);
    for (const [signal, handler] of handlers) target.off(signal, handler);
  };
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const operation = 'read';
  let envelope;
  let removeTermination;
  try {
    if (argv.length !== 1 || argv[0] !== operation)
      throw new Error('usage: merge-gate-ready-snapshot.mjs read');
    let input = io.input;
    if (input === undefined) {
      let text = '';
      for await (const chunk of io.stdin ?? process.stdin) {
        text += chunk;
        if (Buffer.byteLength(text) > 65536) throw new Error('snapshot input exceeds 64 KiB');
      }
      input = JSON.parse(text);
    }
    const runner = io.runner ?? createProcessRunner();
    const tracker = fileURLToPath(new URL('./remote-tracker.mjs', import.meta.url));
    const read = async (name, payload) => {
      removeTermination ??= forwardSnapshotTermination();
      const result = await runner({
        executable: process.execPath,
        args: [tracker, name],
        stdin: JSON.stringify(payload),
        cwd: payload.cwd,
        env: process.env,
        timeoutMs: 120000,
        processGroup: true,
      });
      if (result.status !== 0 || result.signal || result.timedOut || result.error) {
        let failure;
        try {
          failure = JSON.parse(result.stdout);
        } catch {}
        if (failure?.ok === false && failure.operation === name && failure.error) return failure;
        throw new Error(`${name} exited ${result.status ?? 'without an exit code'}`);
      }
      return JSON.parse(result.stdout);
    };
    envelope = { ok: true, operation, data: await readySnapshot(input, { read }) };
  } catch (error) {
    envelope = {
      ok: false,
      operation,
      error: {
        code: error.code ?? 'READY_SNAPSHOT_FAILED',
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      },
    };
  }
  removeTermination?.();
  (io.stdout ?? process.stdout).write(JSON.stringify(envelope) + '\n');
  if (!envelope.ok) {
    if (io.setExitCode) io.setExitCode(1);
    else process.exitCode = 1;
  }
  return envelope;
}

try {
  if (realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await main();
} catch (error) {
  if (error.code !== 'ENOENT' && error.code !== 'ERR_INVALID_ARG_TYPE') throw error;
}
