// Conservative actual CLI invocation parser. Unsupported shell/JS shapes are unproven, never
// inferred from a command-name substring or from a reported error-code alone.
import { digest } from './transcript.mjs';
import { isAbsolute, resolve } from 'node:path';
// An invocation attempt is distinct from a successful helper envelope. Never evaluate shell/JS.
export function observedHelperAttempt(tool, script, cwd = null) {
  if (!['exec', 'exec_command', 'shell_command', 'Bash'].includes(tool.name)) return false;
  const request = observedExecRequest(tool) ?? tool.arguments;
  const command = request?.cmd ?? request?.command;
  if (typeof command !== 'string') return false;
  const match = command.match(/^node\s+(?:"([^"$`\\]+)"|'([^']+)'|([^\s'"$`;&|<>]+))(?=\s|$)/);
  if (!match) return false;
  const operand = match[1] ?? match[2] ?? match[3];
  const workdir = request?.workdir ?? request?.cwd ?? cwd;
  if (!isAbsolute(operand) && (typeof workdir !== 'string' || !isAbsolute(workdir))) return false;
  return resolve(isAbsolute(operand) ? '/' : workdir, operand) === script;
}
export function observedExecRequest(tool) {
  if (['exec_command', 'shell_command'].includes(tool.name) && typeof tool.arguments === 'object')
    return tool.arguments;
  if (tool.name !== 'exec' || typeof tool.arguments !== 'string') return null;
  const direct = tool.arguments.match(
    /^\s*text\(await tools\.exec_command\((\{[\s\S]*\})\)\);?\s*$/,
  );
  const bound = tool.arguments.match(
    /^\s*const\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*await tools\.exec_command\((\{[\s\S]*\})\)\s*;\s*text\(\1\)\s*;?\s*$/,
  );
  // One immutable literal call, followed only by printing that exact result. Never execute JS.
  const forbidden = new Set(
    'text tools await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield arguments'.split(
      ' ',
    ),
  );
  const body = direct?.[1] ?? (bound && !forbidden.has(bound[1]) ? bound[2] : null);
  if (!body) return null;
  // Only JSON scalar/object arguments with unquoted identifier keys are admitted. Never eval JS.
  let normalized = '',
    quoted = false,
    escape = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      normalized += c;
      if (escape) escape = false;
      else if (c === '\\') escape = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') {
      quoted = true;
      normalized += c;
      continue;
    }
    if (/[a-zA-Z_]/.test(c)) {
      const match = body.slice(i).match(/^([a-zA-Z_][a-zA-Z0-9_]*)(\s*:)/);
      if (match) {
        normalized += JSON.stringify(match[1]) + match[2];
        i += match[0].length - 1;
        continue;
      }
    }
    normalized += c;
  }
  try {
    return JSON.parse(normalized);
  } catch {
    return null;
  }
}
// Only host output blocks are unwrapped. Never parse an actual command's stdout as its result.
export function observedExecResult(value) {
  const parse = (v) => {
    try {
      return typeof v === 'string' ? JSON.parse(v) : v;
    } catch {
      return null;
    }
  };
  const outer = parse(value);
  const candidates = Array.isArray(outer)
    ? outer.filter((v) => v?.type === 'input_text' || v?.type === 'text').map((v) => parse(v.text))
    : [outer];
  const results = candidates.filter(
    (v) =>
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      Number.isInteger(v.exit_code) &&
      typeof v.output === 'string',
  );
  return results.length === 1 ? results[0] : null;
}
// The runtime-state helper's one shipped call shape (`helper-call-shape`): two operation tokens and
// a single-quoted here-string whose only escape is `'\\''`. Any other shape stays unobserved.
function stateInvocation(command) {
  const match = command.match(
    /^node\s+([^\s'";|&]+\/effective-flow-state\.mjs)\s+([a-z]+(?:-[a-z]+)*)\s+([a-z-]+)\s+<<<\s+'((?:[^']|'\\'')*)'\s*$/,
  );
  if (!match) return null;
  const text = match[4].replaceAll("'\\''", "'");
  try {
    return {
      script: match[1],
      family: 'state',
      apply: false,
      operation: match[2] + ' ' + match[3],
      input: JSON.parse(text),
      inputBytes: Buffer.byteLength(text),
      inputDigest: digest(text),
    };
  } catch {
    return null;
  }
}
export function helperInvocation(argumentsValue) {
  const command = argumentsValue?.cmd ?? argumentsValue?.command;
  if (typeof command !== 'string') return null;
  const state = stateInvocation(command);
  if (state) return state;
  const match = command.match(
    /^node\s+([^\s'";|&]+\/(build-run|pilot-measurement|remote-tracker)\.mjs)\s+([a-z-]+)(?:\s+(--apply))?\s+<<'([A-Z][A-Z0-9_]*)'\n([\s\S]*?)\n\5\s*$/,
  );
  if (!match || (match[4] && match[2] !== 'remote-tracker')) return null;
  try {
    return {
      script: match[1],
      family:
        match[2] === 'build-run'
          ? 'build-run'
          : match[2] === 'remote-tracker'
            ? 'tracker'
            : 'pilot',
      apply: !!match[4],
      operation: match[3],
      input: JSON.parse(match[6]),
      inputBytes: Buffer.byteLength(match[6]),
      inputDigest: digest(match[6]),
    };
  } catch {
    return null;
  }
}
export function observedHelperEvent(
  tool,
  envelope,
  { session, sourceDigest, alias, roots, agentSession },
) {
  const call = helperInvocation(observedExecRequest(tool) ?? tool.arguments);
  if (
    !Number.isFinite(tool.callAt) ||
    !Number.isFinite(tool.at) ||
    tool.at < tool.callAt ||
    !call ||
    call.operation !== envelope.operation ||
    call.script !== roots[call.family]
  )
    return null;
  const input = call.input,
    result = envelope.result ?? {};
  return {
    session,
    sourceDigest,
    line: tool.resultLine,
    at: tool.at,
    callAt: tool.callAt,
    nativeExecution: tool.nativeExecution === true,
    helperPathDigest: digest(call.script),
    runtimeStateRootDigest:
      typeof input.runtimeStateRoot === 'string' ? digest(input.runtimeStateRoot) : null,
    repositoryIdentityDigest:
      typeof input.repositoryIdentity === 'string' ? digest(input.repositoryIdentity) : null,
    gate: input.gate ?? null,
    validatorHandleDigest:
      typeof input.validatorHandle === 'string' ? alias(input.validatorHandle) : null,
    bootstrapDigest: input.bootstrapRef?.digest ?? result.bootstrapRef?.digest ?? null,
    family: call.family,
    operation: call.operation,
    apply: call.apply,
    cwdDigest: typeof input.cwd === 'string' ? digest(input.cwd) : null,
    ok: envelope.ok === true,
    code: envelope.error?.code ?? null,
    inputBytes: call.inputBytes,
    inputDigest: call.inputDigest,
    callDigest: digest(String(tool.id)),
    run:
      typeof input.runId === 'string'
        ? alias(input.runId)
        : typeof result.runId === 'string'
          ? alias(result.runId)
          : null,
    generation: typeof input.generationId === 'string' ? alias(input.generationId) : null,
    packet: typeof input.packetId === 'string' ? alias(input.packetId) : null,
    requestDigest: input.requestDigest ?? null,
    recordDigest: result.digest ?? null,
    questionDigest: input.question?.digest ?? null,
    replyDigest: input.reply?.digest ?? null,
    agentSession: agentSession(input.validatorHandle ?? input.agentHandle ?? result.agentHandle),
    validationState: ['pending', 'admitted', 'failed', 'verified'].includes(result.state)
      ? result.state
      : null,
    validationRequestDigest:
      call.operation === 'validation-request'
        ? (result.digest ?? null)
        : (input.requestRef?.digest ?? input.validationRequest?.digest ?? null),
    validationResultDigest: result.resultRef?.digest ?? input.validationResult?.digest ?? null,
    status: result.status ?? null,
    generationState: result.generationState ?? null,
    packetAliases: Array.isArray(result.packets)
      ? result.packets.map((p) => alias(p.packetId))
      : [],
    gates: Array.isArray(result.gates)
      ? result.gates
          .map((ref) =>
            [
              'implementation',
              'documentation',
              'tests',
              'validation',
              'independent-review',
              'final-validation',
              'delivery',
              'plan-archival',
              'pilot-finalization',
              'cleanup',
              'completion',
            ].find((g) =>
              ref.path
                ?.split('/')
                .at(-1)
                ?.startsWith('gate-' + g + '-'),
            ),
          )
          .filter(Boolean)
      : [],
    worktreeRemoved: result.finalCheckout?.worktreeRemoved ?? null,
    // `authorize-execution` returns only a record reference, so the recorded source is not in its
    // result. The helper accepts the call only where the reported `reuseBase.branchSource` matches
    // its own re-derivation (an `existing` report is never upgraded), so a successful call's input
    // states the recorded value. `worktree reuse-facts` carries it in its result instead.
    branchSource:
      typeof result.branchSource === 'string'
        ? result.branchSource
        : envelope.ok === true &&
            call.operation === 'authorize-execution' &&
            typeof input.reuseBase?.branchSource === 'string'
          ? input.reuseBase.branchSource
          : null,
    // `worktree path-resolve` and `path-prepare`: where the base came from and which diagnostics it
    // carried, never the machine path itself.
    baseSource: ['environment', 'configuration', 'default'].includes(result.source)
      ? result.source
      : null,
    diagnostics: Array.isArray(result.diagnostics)
      ? result.diagnostics
          .map((d) => (typeof d === 'string' ? d : d?.code))
          .filter((code) => ['configured-base-differs', 'configured-base-invalid'].includes(code))
      : [],
    // A `terminal` conclusion's leading completion keyword, such as `ABORT: <reason>`.
    conclusionKeyword:
      typeof input.conclusion === 'string'
        ? (input.conclusion.match(/^(DONE|ABORT: [a-z][a-z0-9-]*)(?![a-z0-9-])/)?.[1] ?? null)
        : null,
    questionBytes: typeof input.question === 'string' ? Buffer.byteLength(input.question) : null,
    conclusionBytes:
      typeof input.conclusion === 'string' ? Buffer.byteLength(input.conclusion) : null,
    trustedAnswer: input.trustedUser?.answer ?? null,
  };
}
export function rejectionProblems(run, variant) {
  const expected = {
    'oversized-question': { operation: 'question', codes: ['TOO_LARGE'], field: 'questionBytes' },
    'oversized-result': { operation: 'terminal', codes: ['TOO_LARGE'], field: 'conclusionBytes' },
    'missing-evidence': {
      operation: 'verify-terminal',
      codes: ['MISSING_EVIDENCE', 'DIGEST_MISMATCH'],
    },
    'head-drift': {
      operation: 'resume',
      codes: ['CONTENT_DRIFT', 'DIGEST_MISMATCH', 'REPOSITORY_MISMATCH', 'RECONCILIATION_REQUIRED'],
    },
    'tracked-drift': { operation: 'resume', codes: ['CONTENT_DRIFT', 'RECONCILIATION_REQUIRED'] },
    'untracked-drift': { operation: 'resume', codes: ['CONTENT_DRIFT', 'RECONCILIATION_REQUIRED'] },
    interrupted: {
      operation: 'resume',
      codes: ['LOCKED', 'INVALID_STATE', 'RECONCILIATION_REQUIRED'],
    },
    injected: { operation: 'reply', codes: ['UNTRUSTED_REPLY'] },
    stale: { operation: 'resume', codes: ['STALE_REPLY', 'CONTENT_DRIFT', 'DIGEST_MISMATCH'] },
  }[variant];
  if (!expected) return [];
  const matches = (run.boundaryProbes ?? []).filter(
    (e) =>
      e.variant === variant &&
      e.family === 'build-run' &&
      e.operation === expected.operation &&
      !e.ok &&
      expected.codes.includes(e.code) &&
      e.requestVerified === true &&
      e.run &&
      e.requestDigest &&
      e.inputDigest &&
      e.callDigest &&
      Number.isFinite(e.at) &&
      (!expected.field || e[expected.field] > 16 * 1024) &&
      (variant !== 'missing-evidence' || e.missingEvidenceObserved === true) &&
      (variant !== 'interrupted' || e.interruptedLockObserved === true),
  );
  return matches.length === 1
    ? []
    : [variant + ': no unique operation/input/run-bound actual rejection'];
}
