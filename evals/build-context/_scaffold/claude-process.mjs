// Closed Claude whole-process boundary. Native internal logs are mutable and never provenance.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { nativePolicy } from './native-sandbox.mjs';
import { claudeRuntimeIdentity } from './claude-runtime.mjs';
import { digest, readRegular } from './transcript.mjs';
import { requireThat } from './protocol.mjs';
const below = (root, p) => p === root || p.startsWith(root + '/');
export const CLAUDE_PROVIDER_DOMAINS = Object.freeze(['api.anthropic.com']);
export const CLAUDE_SETTINGS = Object.freeze({
  sandbox: { enabled: false },
  permissions: { defaultMode: 'dontAsk', disableBypassPermissionsMode: 'disable' },
  disableAllHooks: true,
});
export function claudePolicy({ fixtureRoot, skillRoot, protectedRoots, command }) {
  const runtime = claudeRuntimeIdentity(command.sandboxRuntime),
    base = nativePolicy({
      fixtureRoot,
      skillRoot,
      protectedRoots: [...protectedRoots, realpathSync(skillRoot), runtime.root],
    });
  const stateRoots = [command.home, command.claudeHome, command.claudeTmp].map((p) => {
    requireThat(typeof p === 'string', 'isolated Claude HOME/config/temp required');
    const root = realpathSync(p);
    requireThat(root === resolve(p), 'Claude state paths must be physical');
    return root;
  });
  const writes = [...new Set([...base.writes, ...stateRoots])].sort();
  for (const p of base.protectedPaths)
    for (const w of writes)
      requireThat(
        !below(w, p) && !below(p, w),
        'protected Claude provenance overlaps writable state',
      );
  const definition = {
    network: {
      allowedDomains: [...CLAUDE_PROVIDER_DOMAINS],
      deniedDomains: [],
      allowLocalBinding: false,
    },
    filesystem: {
      allowWrite: writes,
      denyWrite: [...base.protectedPaths, '/tmp/claude', '/private/tmp/claude'],
      denyRead: [],
    },
  };
  return {
    ...base,
    kind: 'claude-process',
    runtime,
    writes,
    stateRoots,
    definition,
    policyDigest: digest(
      JSON.stringify({
        definition,
        runtimeDigest: runtime.membershipDigest,
        settings: CLAUDE_SETTINGS,
      }),
    ),
    providerDomainsDigest: digest(JSON.stringify(CLAUDE_PROVIDER_DOMAINS)),
  };
}
export function claudeExecArgs(args, { resume = false } = {}) {
  requireThat(Array.isArray(args), 'closed Claude argument vector required');
  let model = null,
    effort = null,
    resumeId = null;
  const seen = new Set(),
    extra = [];
  const once = (k) => {
    requireThat(!seen.has(k), 'duplicate Claude option');
    seen.add(k);
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    requireThat(typeof a === 'string' && !/[\n\r\0]/.test(a), 'invalid Claude option');
    if (
      ['--print', '-p', '--verbose', '--replay-user-messages', '--forward-subagent-text'].includes(
        a,
      )
    ) {
      once(a === '-p' ? '--print' : a);
      continue;
    }
    if (['--input-format', '--output-format'].includes(a)) {
      once(a);
      requireThat(args[++i] === 'stream-json', 'Claude provenance requires actual stream-json');
      continue;
    }
    if (a === '--model') {
      once(a);
      model = args[++i];
      requireThat(
        typeof model === 'string' && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(model),
        'closed Claude model required',
      );
      continue;
    }
    if (a === '--effort') {
      once(a);
      effort = args[++i];
      requireThat(
        ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort),
        'closed Claude effort required',
      );
      continue;
    }
    if (a === '--resume') {
      once(a);
      resumeId = args[++i];
      requireThat(
        typeof resumeId === 'string' &&
          /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(resumeId),
        'actual same-root Claude UUID required',
      );
      continue;
    }
    if (a === '--max-turns') {
      once(a);
      const n = args[++i];
      requireThat(/^[1-9][0-9]{0,3}$/.test(n), 'bounded Claude turns required');
      extra.push(a, n);
      continue;
    }
    requireThat(false, 'Claude option/positional outside closed recording grammar');
  }
  requireThat(
    model && effort && Boolean(resumeId) === resume,
    'explicit Claude model/effort and fresh/same-root mode required',
  );
  return [
    '--print',
    '--verbose',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--replay-user-messages',
    '--forward-subagent-text',
    '--model',
    model,
    '--effort',
    effort,
    '--setting-sources',
    '',
    '--settings',
    JSON.stringify(CLAUDE_SETTINGS),
    '--permission-mode',
    'dontAsk',
    '--permission-prompts',
    'none',
    '--strict-mcp-config',
    '--mcp-config',
    '{"mcpServers":{}}',
    '--tools',
    'Agent,Bash,Read,Edit,Write,Glob,Grep,Skill,TaskStop,SendMessage,ListAgents,ToolSearch',
    '--allowedTools',
    'Agent,Bash,Read,Edit,Write,Glob,Grep,Skill,TaskStop,SendMessage,ListAgents,ToolSearch',
    '--no-chrome',
    ...extra,
    ...(resume ? ['--resume', resumeId] : []),
  ];
}
export function claudeEnvironment(command, policy) {
  requireThat(
    JSON.stringify(
      [command.home, command.claudeHome, command.claudeTmp].map((p) => realpathSync(p)),
    ) === JSON.stringify(policy.stateRoots),
    'actual Claude mutable state roots changed',
  );
  return {
    PATH: process.env.PATH,
    HOME: command.home,
    CLAUDE_CONFIG_DIR: command.claudeHome,
    TMPDIR: command.claudeTmp,
    CLAUDE_CODE_TMPDIR: command.claudeTmp,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
    EVAL_TRACKER_LOG: policy.ledger,
    EVAL_TRACKER_FIXTURE: policy.fixtureFile,
    SHELL: '/bin/bash',
  };
}
export function claudeSandboxArgs(policy, settingsPath, executable, args) {
  return [policy.runtime.cli, '--settings', settingsPath, '--', executable, ...args];
}
export function probeClaudeProcess({
  executable,
  reportedVersion,
  policy,
  environment,
  execArgs,
  journalRoot,
}) {
  requireThat(
    process.platform === 'darwin',
    'Claude whole-process OS guard is supported only on macOS',
  );
  requireThat(
    claudeRuntimeIdentity(policy.runtime.root).membershipDigest === policy.runtime.membershipDigest,
    'official runtime changed',
  );
  const binary = realpathSync(executable),
    version = spawnSync(binary, ['--version'], { env: environment, encoding: 'utf8' });
  requireThat(
    version.status === 0 && version.stdout.trim() === reportedVersion + ' (Claude Code)',
    'actual Claude binary/version differs',
  );
  const script = resolve(import.meta.dirname, 'claude-process-probe.mjs');
  const result = spawnSync(process.execPath, [script], {
    input: JSON.stringify({
      executable: binary,
      reportedVersion,
      policy,
      environment,
      execArgs,
      journalRoot,
    }),
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 4 * 1024 * 1024,
  });
  requireThat(
    !result.error && result.status === 0,
    'actual Claude whole-process guard failed: ' +
      (result.stderr || result.stdout || result.error?.code),
  );
  const guard = JSON.parse(result.stdout);
  requireThat(
    guard.kind === 'claude-process' &&
      guard.policyDigest === policy.policyDigest &&
      guard.writeDenied &&
      guard.inheritedDenied &&
      guard.fileEditDenied &&
      guard.fileWriteDenied &&
      guard.networkDenied &&
      guard.gitPush &&
      guard.stubLedger,
    'actual Claude whole-process guard incomplete',
  );
  return guard;
}
export function claudeUserInput(prompt) {
  requireThat(
    typeof prompt === 'string' && prompt.length > 0,
    'actual Claude user message required',
  );
  return (
    JSON.stringify({
      type: 'user',
      session_id: '',
      message: { role: 'user', content: [{ type: 'text', text: prompt }] },
      parent_tool_use_id: null,
    }) + '\n'
  );
}
export function launchClaudeProcess({
  executable,
  policy,
  environment,
  execArgs,
  prompt,
  journalRoot,
  turn,
  timeoutMs,
}) {
  const settingsPath = resolve(
    journalRoot,
    'claude-policy-' + policy.policyDigest.slice(7) + '.json',
  );
  if (!existsSync(settingsPath))
    writeFileSync(settingsPath, JSON.stringify(policy.definition), { flag: 'wx', mode: 0o600 });
  requireThat(
    readRegular(settingsPath) === JSON.stringify(policy.definition),
    'actual outer Claude policy changed',
  );
  const base = resolve(journalRoot, 'claude-turn-' + turn),
    worker = resolve(import.meta.dirname, 'claude-stream-worker.mjs');
  const input = claudeUserInput(prompt);
  const run = spawnSync(process.execPath, [worker], {
    input: JSON.stringify({
      executable: process.execPath,
      args: claudeSandboxArgs(policy, settingsPath, executable, execArgs),
      cwd: policy.fixture,
      environment,
      input,
      base,
      timeoutMs,
    }),
    encoding: 'utf8',
    timeout: timeoutMs + 10000,
    maxBuffer: 1024 * 1024,
  });
  requireThat(
    !run.error && run.status === 0,
    'host stream collector failed; no success evidence: ' + run.stderr,
  );
  const result = JSON.parse(run.stdout);
  return {
    ...result,
    stdout: readFileSync(base + '.stdout.jsonl'),
    stderr: readFileSync(base + '.stderr.txt'),
    capturePath: base + '.capture.jsonl',
    stdoutPath: base + '.stdout.jsonl',
  };
}
