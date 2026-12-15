#!/usr/bin/env node

// Proves that a change leaves the native agent sidecars byte-identical except for
// its declared deltas:
//   node scripts/compare-native-agent-baseline.mjs --base <commit>
// builds <commit>, which must be an ancestor of HEAD, and a copy of the working
// tree (tracked plus untracked, non-ignored files) into temporary output roots.
// Every worker in the baseline inventories (base, Fast and tier variants) must retain
// the same Claude and Codex sidecar bytes in the working build, apart from the deltas in
// EXPECTED_NATIVE_DELTAS; the report names each delta and the workers showing it. Base workers
// added since the pinned base are permitted only when listed in EXPECTED_ADDED_WORKERS.
// Importing the module runs nothing; main runs only when the file is executed
// directly.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  NATIVE_SIDECAR_CONFIG_PARSERS,
  assertBaselineWorkerMembership,
  parseNativeAgentInventory,
  reconcileNativeAgentInventories,
} from '../build-lib.mjs';

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const WORKER_PREFIX = 'effective-flow-';

// Rendered delegation-mandate bullets the body deltas anchor on, verbatim in every worker.
const MANDATE_ANALYSIS_BULLET =
  '- For analysis, exploration, and research, orchestration-level delegation is the **default**. Work inline only under this **triviality exception**: a single known file, one lookup, or a step whose whole cost is smaller than briefing a worker. Sites that name this exception mean exactly this definition.';
const MANDATE_WORKER_BULLET =
  '- Only the workflow/tool orchestrator may start worker roles or analysis fan-out. Every named worker is a **leaf executor**: it starts no sub-agent, never re-delegates its assignment or a write, and returns missing essential context to the orchestrator instead of seeking it through child delegation. Start each worker with **zero inherited turns** when supported, otherwise the smallest host-supported history, and supply a compact, self-contained handoff with the objective; relevant artifact paths; scoped paths and ownership; execution and runtime-state roots when writes are allowed; resolved language; authority and write limits; and the completion protocol.';
const MANDATE_LAST_BULLET =
  "- This mandate covers worker roles and analysis fan-out only. Delegation from one workflow to another keeps that tool's own mechanics, including its interactive/gated path.";

// The rendered environment-signature classes fragment that the code validator and the merge-conflict
// resolver include eagerly (issue #679); two body deltas below insert it.
const ENVIRONMENT_SIGNATURE_CLASSES =
  '**Environment signature classes.** An environment signature is one of four classes, each named by\n' +
  'its prerequisite id:\n' +
  '\n' +
  "- `wall-clock`: the execution environment's own wall-clock limit (the runner or container reports a\n" +
  '  deadline or timeout exit);\n' +
  '- `no-space`: no space left on device;\n' +
  '- `version-control`: version control unavailable for a check that needs it;\n' +
  '- `process-termination`: process termination unconfirmed.\n' +
  '\n' +
  'They apply only where the handoff switches the environment-signature rule on. A check with one\n' +
  'counts as not executed. A timeout of your own host tool, or one you cannot attribute, is none of\n' +
  'these.\n' +
  '\n' +
  '**Preflight mapping, only where the handoff names it:** a test entrypoint stopped at its own\n' +
  'environment preflight carries a signature only where its failed check is `git-checkout`, which is\n' +
  'version control unavailable; any other failed preflight check, such as loopback, sandbox or\n' +
  'temporary space, is a failing check, reported `FAILED` and never skipped.\n';

// The rendered worker-git-history fragment that every write-capable worker except the
// merge-conflict resolver includes eagerly (issue #825); the `worker-git-history` body delta
// inserts it.
const WORKER_GIT_HISTORY =
  '**Git history.** Never rewrite or move back the Git history of the checkout, branches and remote you were handed: no `rebase` of any kind, including `pull --rebase` or a `pull` under `pull.rebase`; no `commit --amend`; no squash; no `reset --hard` at all and no `reset` of any other mode to an earlier commit; no command that points an existing branch at another commit, such as `branch -f`, `checkout -B` or `update-ref`; and no force-push in any form, `--force-with-lease` included. Report a rejected push, or a branch that is behind or conflicts with its base, to the orchestrator instead of updating it. Git commands inside a temporary or fixture repository you create yourself are not covered.\n';

// The rendered worker-edit-path fragment that every worker with `Edit` or `Write` includes eagerly:
// after `worker-git-history`, or, in the merge-conflict resolver, between the delegation mandate
// and `skill-discovery`. The `worker-edit-path` body deltas insert it.
const WORKER_EDIT_PATH =
  "**Edit path.** Where the harness offers a file-read tool, read with it, and read only the needed range of a large file (for example Claude Code `Read` with `offset`/`limit`). Change and create files inside the execution root with the harness's edit and write tools (for example Claude Code `Edit`/`Write` or Codex `apply_patch`), never through shell redirection, `sed -i` or a script. This applies even when host or tool-server guidance permits shell or script edits. The one exception is a scripted mechanical change across many files: each replacement is asserted as unique or counted, the script changes only files inside the execution root, and your result names the script's purpose and the touched files. Formatter, build or code-generator output is project-command output, not an edit. Deleting, renaming and staging through version control (`git rm`, `git mv`, `git add`) inside the execution root is a file operation, not an edit.\n" +
  '\n' +
  "**Temporary files.** The one exception to the handoff's write limits for your own direct writes is a newly created private directory, removed before `DONE` or `ABORT`. Where the harness names a session scratchpad, create it inside that scratchpad, otherwise in the host's temporary directory (for example `mktemp -d`); remove only the private directory you created, never the shared scratchpad. Any other direct write outside the execution and runtime-state roots violates those limits. Writes by project commands you run (test temporary directories, caches, runner artifacts) fall under the handoff's command authority, not under this rule.\n";
const MODEL_TIERS_POINTER =
  '**Load on demand:** Read `shared/model-tiers.md`, when a tier is moved, a tier parameter is rejected, a host overrides the spawn model, or a spawn has no rendered tier line.';
// The anchor clause the delegation mandate's handoff gained; the `delegation-mandate-handoff-anchors`
// body delta inserts it after the field list.
const MANDATE_HANDOFF_ANCHORS =
  'Anchors are the locations the orchestrator already holds, forwarded without exploring to produce them: a repository-relative path plus a symbol, heading or test title, with a line number as a hint and an optional staleness label that is never a location. They are starting points, not scope. The worker resolves each anchor path against its own execution root and checks the anchor with its first read of that file, searching on its own when it no longer matches; it drops a path that is absolute, contains `..` or resolves through a symlink out of the execution root, and names each dropped or unresolved anchor in its result.';

// The capacity-refusal classification the environment-signature classes fragment gained (issue
// #829), with its rendered pointer to the lazily loaded retry contract; two body deltas below append
// it after the fragment's last line.
const ENVIRONMENT_SIGNATURE_CLASSES_TAIL =
  'temporary space, is a failing check, reported `FAILED` and never skipped.\n';
const CAPACITY_REFUSAL_CLASS =
  '\n' +
  '**Capacity refusal.** A check is `not executed (capacity)` only when documented, structured\n' +
  'launch metadata from the execution environment identifies the exact attempt and attests that the\n' +
  'command never started because of temporary lack of capacity. Diagnostic text alone is not proof.\n' +
  'A bare exit status, such as 75 under the common `EX_TEMPFAIL`\n' +
  'convention, output from the project after launch, an unknown launch status and the four classes\n' +
  'above are none, and keep their handling. A capacity refusal is no signature and no failure, also\n' +
  'where the environment-signature rule is off.\n' +
  '\n' +
  '**Load on demand:** Read `shared/capacity-refusal-retry.md`, when a check is classified `not executed (capacity)`.\n';
// Rendered worker load pointers the top-level gate-run deltas anchor on or insert.
const BUILD_FAILURE_ATTRIBUTION_POINTER =
  '**Load on demand:** Read `shared/build-failure-attribution.md`, when the handoff carries the line `Failure attribution: base-ci-then-local`.';
const CODE_VALIDATOR_ENVIRONMENT_POINTER_START =
  "**Load on demand:** Read `shared/validation-environment-unsupported.md`, when the project's test entrypoint stopped";
const TEST_WRITER_ENVIRONMENT_POINTER =
  "**Load on demand:** Read `shared/validation-environment-unsupported.md`, when a test run you start stops at the project's own environment preflight with a report naming a failed check, or a check reports version control unavailable.";
const DEFERRED_GATE_RETURN_POINTER =
  '**Load on demand:** Read `shared/deferred-gate-return.md`, when the handoff carries `Deferred gate: top-level`.';
const CLASSIFY_ONLY_POINTER =
  '**Load on demand:** Read `shared/classify-only-validation.md`, when the handoff carries the line `Validation scope: classify-only`.';
const CODE_VALIDATOR_ENVIRONMENT_POINTER =
  CODE_VALIDATOR_ENVIRONMENT_POINTER_START +
  ' at its own environment preflight with a report naming a failed check, or a check reported version control unavailable.';
// The rendered last bullet of the implementers' eager `pre-commit-gate` include, and the staged-fixture
// pointer the three `validation-case-order` deltas insert (issue #931).
const PRE_COMMIT_GATE_LAST_BULLET =
  '- This rule applies even when a separate verification phase exists — it is an additional safeguard, not a replacement.';
const VALIDATION_CASE_ORDER_POINTER =
  '**Load on demand:** Read `shared/validation-case-order.md`, when you are about to stage a fixture file in the checkout or its build output.';
// The rendered check-exit-status rule the five implementers (through their eager `pre-commit-gate`
// include), the test writer, docs writer, e2e tester, merge-conflict resolver and code validator
// include eagerly; the six `check-exit-status` deltas insert it.
const CHECK_EXIT_STATUS =
  '**Check exit status.** A check passes only when the complete project command exits with status 0.\n' +
  'The project command is the one the project defines, such as `pnpm lint`; one step of a compound\n' +
  'script (`oxlint` alone for `oxlint && eslint`) is not that check. Nothing that replaces its exit\n' +
  'status may follow it in the same call: no pipe, no trailing command; `&&` grouping and redirecting\n' +
  'the whole output are allowed. A completed foreground command whose tool result shows no error or\n' +
  'nonzero status counts as exit 0; a killed, timed-out or backgrounded command without a completion\n' +
  'notice, or one whose status the host does not show, has no known exit status and is no pass: report\n' +
  'it in your own failed or skipped form. Decide on a log before starting a check with long expected\n' +
  'output: the handed `logPath`, otherwise a fresh private directory (mode 0700) in the system\n' +
  'temporary location, never inside a checkout or under `.effective-flow/`; read it in a separate\n' +
  'call, otherwise read the full output the harness kept. Never rerun a check only to read its output;\n' +
  'when one is rerun for another reason, the last complete run counts and the report names both. A\n' +
  'focused run (one test file, a filter) is reported as focused with its exact command and exit code\n' +
  'and never stands in for the project check. A handoff asking for a summary shortens only what is\n' +
  'shown, never the command or how its exit status is read. A gate run under `top-level-gate-run` is\n' +
  "judged by the exit code that contract records; a check returned unrun under that contract's\n" +
  'top-level deferral is reported as deferred, with no exit code. The result report names each\n' +
  'check command, its working directory when that is not the project root, and its exit code.\n';

// The only deltas a native worker sidecar may show against the base build; any other byte
// difference fails the proof. A delta is permitted, never required: a worker that builds
// byte-identically always passes. A configuration delta changes exactly one key line; body deltas
// compose, each applied at most once and in declared order.
// The base-build workers that now default to `deep`: reviewers and the merge-conflict resolver.
const DEEP_TIER_WORKERS = Object.freeze(
  [
    'frontend-reviewer',
    'generic-product-reviewer',
    'merge-conflict-resolver',
    'nodejs-reviewer',
    'rust-reviewer',
  ].map((name) => `${WORKER_PREFIX}${name}`),
);
// The base-build Quality implementers, which now default to `deep-fast`.
const DEEP_FAST_TIER_WORKERS = Object.freeze(
  [
    'generic-implementer',
    'generic-product-implementer',
    'nodejs-implementer',
    'rust-implementer',
    'ui-implementer',
  ].map((name) => `${WORKER_PREFIX}${name}`),
);
// The base-build `standard` workers. The base build had no Codex Fast sidecars, so the Codex Fast
// model change has no baseline bytes and needs no delta.
const STANDARD_TIER_WORKERS = Object.freeze(
  [
    'code-documenter',
    'code-validator',
    'docs-writer',
    'e2e-tester',
    'marketing-writer',
    'test-writer',
  ].map((name) => `${WORKER_PREFIX}${name}`),
);

// Base workers added since the pinned base. Each must be absent from the base inventory and present
// in both working native inventories; it has no baseline bytes to compare, so the inventory
// reconciliation alone covers it. Any other base-worker membership change fails the proof.
export const EXPECTED_ADDED_WORKERS = Object.freeze(['effective-flow-acceptance-reviewer']);

// Returns the declared added workers present in `workingBaseWorkers`; throws unless removing exactly
// the declared added workers from the working base inventory yields the base inventory in order.
export function reconcileAddedBaseWorkers(
  harness,
  baselineBaseWorkers,
  workingBaseWorkers,
  added = EXPECTED_ADDED_WORKERS,
) {
  for (const worker of added) {
    if (baselineBaseWorkers.includes(worker)) {
      throw new Error(`${harness} declared added worker ${worker} already exists at base`);
    }
    if (!workingBaseWorkers.includes(worker)) {
      throw new Error(
        `${harness} declared added worker ${worker} is missing from the working build`,
      );
    }
  }
  const retained = workingBaseWorkers.filter((worker) => !added.includes(worker));
  if (JSON.stringify(baselineBaseWorkers) !== JSON.stringify(retained)) {
    throw new Error(`${harness} base worker membership changed`);
  }
  return [...added];
}

// The rendered full-suite limits fragment that the code validator and the test writer include
// eagerly (issue #979); the two `full-suite-limits` body deltas insert it.
const FULL_SUITE_LIMITS =
  '**Full-suite limits.** This fragment owns the constraints Effective Flow adds around a run of the\n' +
  "project's full test suite: where it may start, its timeout bound, the `not executed (time)` label\n" +
  'and its evidence, including the admission wait of every execution-environment run.\n' +
  '`effective-delivery` owns command discovery, safe execution and terminal result states; nothing\n' +
  'here is a second timeout protocol.\n' +
  '\n' +
  "**Full-suite point.** A workflow's full-suite point is its one designated full validation of the\n" +
  'complete candidate, usually the first; later repairs re-check targeted. The one rerun below is a\n' +
  'full-suite point too. Every other round is not final: it validates targeted and never starts, defers\n' +
  'or queues for the full suite. Where the project instructions declare a targeted selector, a targeted\n' +
  'run uses it, by its declared invocation, over the changed paths, and records each path it reports\n' +
  'unsupported as `not covered (targeted)`, left to the full-suite point; with none declared, select\n' +
  "the affected tests yourself. Neither falls back to a whole-suite command. A dependency workflow's\n" +
  "per-group run over a closed-list manifest or lockfile change is that group's full-suite point and\n" +
  'uses no rerun slot.\n' +
  '\n' +
  '**Rerun rule (orchestrator only).** A candidate gets at most one second full run. Only the owning\n' +
  'orchestrator decides it, never a validator, and only while its second slot is unused, with no\n' +
  'environment signature or host-tool timeout on the first full run, under:\n' +
  '\n' +
  "- (a) the first full run is invalid because its validator was never reached or the workflow's\n" +
  '  persisted first-run record is missing. A missing record cannot itself prove the slot free, and an\n' +
  '  unknown launch does not prove the validator was never reached.\n' +
  "- (b) a path changed since the first full run's tree is on this closed list, and on nothing else:\n" +
  '  `.github/workflows/`, `.forgejo/workflows/`, `.gitea/workflows/`; `action.yml` or `action.yaml`\n' +
  '  anywhere; the root files of `MANIFEST_FILES` in `conflict-validation-core.mjs` (`package.json`,\n' +
  '  `Cargo.toml`, `go.mod`, `pyproject.toml`, `pytest.ini`, `setup.cfg`, `setup.py`, `tox.ini`,\n' +
  '  `GNUmakefile`, `makefile`, `Makefile`) plus `pnpm-workspace.yaml`; the root lockfiles\n' +
  '  `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock`;\n' +
  '  `conftest.py` anywhere; `*.config.{js,mjs,cjs,ts}`, `tsconfig*.json`, `build.mjs`.\n' +
  '\n' +
  'Each workflow keeps its own slot record, reservation and resume mechanics.\n' +
  '\n' +
  '**Timeout bound.** A full suite started as a host background command or through the top-level gate\n' +
  "uses the host's maximum background timeout, never below 4500 s. Where that maximum is lower, leave\n" +
  'such a launch unstarted, report it `not executed (time)` and leave the suite to CI evidence. A leaf\n' +
  'without a qualified top-level wait keeps its ordinary foreground limits; a focused selection may use\n' +
  "a shorter limit. The timeout counts from the call's start: it covers the execution environment's\n" +
  "admission-wait limit, that limit's documented overrun and the run time, summed over every link of a\n" +
  'chained command. Size the admission-wait limits to fit, never the timeout, and spend the rest of the\n' +
  'capacity-wait budget on `capacity-refusal-retry`. Set no environment-imposed run-time limit on a full\n' +
  'suite below the timeout minus that admission sizing.\n' +
  '\n' +
  '**`not executed (time)`.** The label for a full suite or check that ended before a result existed:\n' +
  'an environment-reported termination reason `deadline`, a timeout of your own host tool, a harness\n' +
  'interruption before a confirmed result, started or not, or a launch left unstarted under the bound.\n' +
  'An environment-reported hang keeps its own handling, a confirmed project exit code, 124 included, is\n' +
  'a test result, and an expired admission wait is a capacity refusal; none of them is time. The label\n' +
  'only reports: it neither passes nor fails a check, goes to no implementer and changes no rule. The\n' +
  'cause keeps its handling: an environment deadline is the `wall-clock` signature, every other case a\n' +
  'host-tool timeout (`host-timeout` in a build-run receipt). Never rerun it with the same limit, extend\n' +
  "a timeout or replay a command whose start is unproven; the environment's own recovery instructions\n" +
  'decide inspection first. A full run it ended is invalid and blocks the second slot. The suite goes to\n' +
  "the workflow's existing environment continuation and CI evidence.\n" +
  '\n' +
  "**Evidence.** Record a full suite's durations as `admission wait <duration>; run time <duration>`,\n" +
  "the admission wait taken from the execution environment's own record of the run where it provides\n" +
  'one, else measured from the caller-recorded call start to the run start the execution environment\n' +
  'reports. Without either, record `run time <call duration>; admission wait unknown`, never an\n' +
  'estimate. Any other execution-environment run may add `admission wait <duration>` from the same\n' +
  'sources, else nothing. Forge-bound text carries durations only, never the names of other runs from\n' +
  "the environment's wait messages.\n";
// The pointer the environment-signature classes fragment gained to the time label (issue #979).
const ENVIRONMENT_SIGNATURE_TIME_LABEL_FROM =
  'counts as not executed. A timeout of your own host tool, or one you cannot attribute, is none of\n' +
  'these.\n';
const ENVIRONMENT_SIGNATURE_TIME_LABEL_TO =
  'counts as not executed. A timeout of your own host tool, or one you cannot attribute, is none of\n' +
  'these. A `wall-clock` signature and such a timeout are both labeled `not executed (time)` per\n' +
  "`full-suite-limits`, which changes neither's handling.\n";

export const EXPECTED_NATIVE_DELTAS = Object.freeze({
  // Per-spawn model tiers move the five reviewer and resolver workers to the `deep` tier: Claude
  // effort xhigh to high, and the Codex model gpt-5.6-sol to gpt-6.2-sol (reasoning effort stays
  // high). The five Quality implementers move to `deep-fast`: Claude effort xhigh to medium, the
  // Codex model gpt-5.6-sol to gpt-6.2-sol and its reasoning effort high to medium. The Codex
  // `standard` tier moves from gpt-5.6-luna to gpt-6.1-terra.
  configuration: Object.freeze([
    Object.freeze({
      id: 'claude-deep-tier-effort',
      harness: 'claude',
      key: 'effort',
      from: 'xhigh',
      to: 'high',
      workers: DEEP_TIER_WORKERS,
    }),
    Object.freeze({
      id: 'codex-deep-tier-model',
      harness: 'codex',
      key: 'model',
      from: 'gpt-5.6-sol',
      to: 'gpt-6.2-sol',
      workers: DEEP_TIER_WORKERS,
    }),
    Object.freeze({
      id: 'claude-deep-fast-tier-effort',
      harness: 'claude',
      key: 'effort',
      from: 'xhigh',
      to: 'medium',
      workers: DEEP_FAST_TIER_WORKERS,
    }),
    Object.freeze({
      id: 'codex-deep-fast-tier-model',
      harness: 'codex',
      key: 'model',
      from: 'gpt-5.6-sol',
      to: 'gpt-6.2-sol',
      workers: DEEP_FAST_TIER_WORKERS,
    }),
    Object.freeze({
      id: 'codex-deep-fast-tier-reasoning',
      harness: 'codex',
      key: 'model_reasoning_effort',
      from: 'high',
      to: 'medium',
      workers: DEEP_FAST_TIER_WORKERS,
    }),
    Object.freeze({
      id: 'codex-standard-tier-model',
      harness: 'codex',
      key: 'model',
      from: 'gpt-5.6-luna',
      to: 'gpt-6.1-terra',
      workers: STANDARD_TIER_WORKERS,
    }),

    Object.freeze({
      id: 'claude-parent-messaging-1',
      harness: 'claude',
      key: 'tools',
      from: 'Read, Bash, Glob, Grep, Skill',
      to: 'SendMessage, Read, Bash, Glob, Grep, Skill',
      workers: Object.freeze(['effective-flow-code-validator']),
    }),
    Object.freeze({
      id: 'claude-parent-messaging-2',
      harness: 'claude',
      key: 'tools',
      from: 'Read, Glob, Grep, Skill',
      to: 'SendMessage, Read, Glob, Grep, Skill',
      workers: Object.freeze([
        'effective-flow-frontend-reviewer',
        'effective-flow-nodejs-reviewer',
        'effective-flow-rust-reviewer',
        'effective-flow-generic-product-reviewer',
      ]),
    }),
    Object.freeze({
      id: 'claude-parent-messaging-3',
      harness: 'claude',
      key: 'tools',
      from: 'Read, Write, Edit, Glob, Grep, Skill',
      to: 'SendMessage, Read, Write, Edit, Glob, Grep, Skill',
      workers: Object.freeze(['effective-flow-code-documenter']),
    }),
    Object.freeze({
      id: 'claude-parent-messaging-4',
      harness: 'claude',
      key: 'tools',
      from: 'Read, Write, Edit, Bash, Glob, Grep, Skill',
      to: 'SendMessage, Read, Write, Edit, Bash, Glob, Grep, Skill',
      workers: Object.freeze([
        'effective-flow-rust-implementer',
        'effective-flow-merge-conflict-resolver',
        'effective-flow-generic-implementer',
        'effective-flow-ui-implementer',
        'effective-flow-e2e-tester',
        'effective-flow-test-writer',
        'effective-flow-docs-writer',
        'effective-flow-marketing-writer',
        'effective-flow-nodejs-implementer',
        'effective-flow-generic-product-implementer',
        'effective-flow-rust-implementer-fast',
        'effective-flow-generic-implementer-fast',
        'effective-flow-ui-implementer-fast',
        'effective-flow-nodejs-implementer-fast',
        'effective-flow-generic-product-implementer-fast',
      ]),
    }),
  ]),
  // The delegation mandate's worker-start bullet gains the tier sentence and the mandate gains the
  // `model-tiers` load pointer; every edit of one body delta applies together, each to exactly one
  // occurrence.
  body: Object.freeze([
    Object.freeze({
      id: 'delegation-mandate-model-tiers',
      edits: Object.freeze([
        Object.freeze({
          from: `${MANDATE_WORKER_BULLET}\n`,
          to: `${MANDATE_WORKER_BULLET} The orchestrator gives every spawn it starts the tier rendered at its spawn site.\n`,
        }),
        Object.freeze({
          from: `${MANDATE_LAST_BULLET}\n`,
          to:
            `${MANDATE_LAST_BULLET}\n\n` +
            '**Load on demand:** Read `shared/model-tiers.md`, when a tier is moved, a tier parameter is rejected, a host overrides the spawn model, or a spawn has no rendered tier line.\n',
        }),
      ]),
    }),
    // The lean-orchestrator sentence closes the analysis-default bullet.
    Object.freeze({
      id: 'delegation-mandate-lean-orchestrator',
      edits: Object.freeze([
        Object.freeze({
          from: `${MANDATE_ANALYSIS_BULLET}\n`,
          to: `${MANDATE_ANALYSIS_BULLET} The orchestrator sends all other substantive work to a sub-agent as well, unless a tool's explicit in-run rule binds that work to the run (such as the \`merge-gate\` state reading and guard evaluation) or the triviality exception applies.\n`,
        }),
      ]),
    }),
    // The conditional progress pointer extends only the worker-start bullet; its native
    // canonical prefix also keeps worker-only eval load-set discovery complete.
    Object.freeze({
      id: 'delegation-mandate-subagent-progress',
      edits: Object.freeze([
        Object.freeze({
          from: `${MANDATE_WORKER_BULLET} The orchestrator gives every spawn it starts the tier rendered at its spawn site.\n`,
          to: `${MANDATE_WORKER_BULLET} The orchestrator gives every spawn it starts the tier rendered at its spawn site. **Load on demand:** Read \`shared/subagent-progress.md\` only as the overview owner considering genuinely long or multi-phase work with a candidate native parent channel, or as a worker explicitly enabled by its handoff with the actual parent address and messaging capability; known fallback workers skip it.\n`,
        }),
      ]),
    }),
    // Compact checkpoints replace the historical worker load pointer without changing any
    // native configuration, tool allowlist, or other worker text.
    Object.freeze({
      id: 'delegation-mandate-compact-checkpoint',
      edits: Object.freeze([
        Object.freeze({
          from: '**Load on demand:** Read `shared/subagent-progress.md` only as the overview owner considering genuinely long or multi-phase work with a candidate native parent channel, or as a worker explicitly enabled by its handoff with the actual parent address and messaging capability; known fallback workers skip it.',
          to: '**Load on demand:** Read `shared/subagent-progress.md` only as the active overview owner considering longer ordinary worker/analysis work with a candidate native channel and ordinary parent event wait; workers never load it. If an ordinary handoff enables progress and supplies the parent address and messaging tool, check your own actual tool and supplied parent address, then send at most one meaningful checkpoint (current phase, observed result, next action; at most 20 words); none for short tasks, no acknowledgement, and continue work if unavailable or denied.',
        }),
      ]),
    }),
    Object.freeze({
      id: 'delegation-mandate-model-selection',
      edits: Object.freeze([
        Object.freeze({
          from: `${MANDATE_LAST_BULLET}\n`,
          to: `${MANDATE_LAST_BULLET} Before dispatch, resume, or terminal result acceptance, the orchestrator reads \`shared/model-selection.md\` and applies its executable selection and result checks.\n`,
        }),
      ]),
    }),
    Object.freeze({
      id: 'delegation-mandate-parent-chain-progress',
      edits: Object.freeze([
        Object.freeze({
          from: '**Load on demand:** Read `shared/subagent-progress.md` only as the active overview owner considering longer ordinary worker/analysis work with a candidate native channel and ordinary parent event wait; workers never load it. If an ordinary handoff enables progress and supplies the parent address and messaging tool, check your own actual tool and supplied parent address, then send at most one meaningful checkpoint (current phase, observed result, next action; at most 20 words); none for short tasks, no acknowledgement, and continue work if unavailable or denied.',
          to: '**Load on demand:** Read `shared/subagent-progress.md` only as an orchestrator considering longer delegated work or receiving trusted progress context; leaves never load it. An eligible compact handoff supplies the actual immediate-parent tool/channel, parent address and dispatch. A leaf verifies its own tool and that parent, then sends at most one `PROGRESS/1 <dispatch>: <checkpoint>` (phase, observed result, next action; checkpoint at most 20 words), none for short work; continue without acknowledgement if unavailable/denied. Send only to that parent; no sibling/cross-session/ancestor messages, starts/resumes, permission forwarding or message-based approvals. Recovery resumes keep the same allowance.',
        }),
        Object.freeze({
          from: '- when the task is done in fewer than three simple steps\n',
          to: '- when the task is done in fewer than three simple steps\n\nOnly the active overview owner emits user-facing progress; a delegated leaf returns to its parent.\nAn orchestrator considering longer delegated work or receiving trusted progress context reads\n`shared/subagent-progress.md` on demand, including when this tool has no goal-completion include.\nReturning orchestrators relay material changes through their own immediate-parent context;\nsame-session calls integrate into the existing overview without inventing a recipient.\n',
        }),
      ]),
    }),
    // The conditional duty replaces exactly the whole voluntary progress pointer in the
    // worker-start bullet; historical progress deltas remain unchanged and compose before it.
    Object.freeze({
      id: 'delegation-mandate-conditional-checkpoint',
      edits: Object.freeze([
        Object.freeze({
          from:
            `${MANDATE_WORKER_BULLET} The orchestrator gives every spawn it starts the tier rendered at its spawn site. ` +
            '**Load on demand:** Read `shared/subagent-progress.md` only as an orchestrator considering longer delegated work or receiving trusted progress context; leaves never load it. An eligible compact handoff supplies the actual immediate-parent tool/channel, parent address and dispatch. A leaf verifies its own tool and that parent, then sends at most one `PROGRESS/1 <dispatch>: <checkpoint>` (phase, observed result, next action; checkpoint at most 20 words), none for short work; continue without acknowledgement if unavailable/denied. Send only to that parent; no sibling/cross-session/ancestor messages, starts/resumes, permission forwarding or message-based approvals. Recovery resumes keep the same allowance.\n',
          to:
            `${MANDATE_WORKER_BULLET} The orchestrator gives every spawn it starts the tier rendered at its spawn site. ` +
            '**Load on demand:** Read `shared/subagent-progress.md` only as an orchestrator considering longer delegated work or receiving trusted progress context; leaves never load it. An eligible compact handoff supplies the actual immediate-parent tool/channel, parent address and dispatch. A leaf verifies its own tool and that parent; when it has confirmed a materially useful intermediate result for that parent and necessary domain work remains, it sends one `PROGRESS/1 <dispatch>: <checkpoint>` (phase, observed result, next action; checkpoint at most 20 words). Keep at most one per logical handoff. Stay silent for short work, no such result, unsupported shape, missing/denied channel or missing trusted parent; continue domain work without acknowledgement. Require no parent idle/busy attestation or probe; use no time/read/file-count trigger or artificial work/delay. Send only to that parent; no sibling/cross-session/ancestor messages, starts/resumes, permission forwarding or message-based approvals. Recovery resumes keep the same allowance.\n',
        }),
      ]),
    }),
    // The triviality exception states that it waives delegation only, between its definition and
    // the lean-orchestrator sentence.
    Object.freeze({
      id: 'delegation-mandate-triviality-scope',
      edits: Object.freeze([
        Object.freeze({
          from: `${MANDATE_ANALYSIS_BULLET} The orchestrator sends all other substantive work`,
          to: `${MANDATE_ANALYSIS_BULLET} It waives delegation only, never a workflow step such as a reservation, a report, a lock or a commit. The orchestrator sends all other substantive work`,
        }),
      ]),
    }),
    // The foreground-first await rule follows the leaf definition and precedes the handoff rule;
    // it runs after the deltas that embed the full worker bullet, so their literals still match.
    Object.freeze({
      id: 'delegation-mandate-await-commands',
      edits: Object.freeze([
        Object.freeze({
          from: 'seeking it through child delegation. Start each worker with **zero inherited turns**',
          to: 'seeking it through child delegation. A leaf starts no background command it would have to wait for; it runs each command in the foreground and returns `DONE` or `ABORT` only after every foreground call it made has returned. A command it expects to outlast the foreground limit stays unstarted and is named in its result as not run. Start each worker with **zero inherited turns**',
        }),
      ]),
    }),
    // Handoff anchors: the worker-start bullet lists anchors as a handoff field and defines them
    // after the field list. Declared after the deltas that embed the full worker bullet and the
    // tier sentence, so their literals still match.
    Object.freeze({
      id: 'delegation-mandate-handoff-anchors',
      edits: Object.freeze([
        Object.freeze({
          from: 'relevant artifact paths; scoped paths and ownership;',
          to: 'relevant artifact paths; anchors; scoped paths and ownership;',
        }),
        Object.freeze({
          from: 'and the completion protocol. The orchestrator gives every spawn it starts',
          to: `and the completion protocol. ${MANDATE_HANDOFF_ANCHORS} The orchestrator gives every spawn it starts`,
        }),
      ]),
    }),
    // The delegated-orchestrator bullet points to the shared blocking-wait contract.
    Object.freeze({
      id: 'delegation-mandate-prescribed-waits',
      edits: Object.freeze([
        Object.freeze({
          from: "- An orchestrator that itself runs as a sub-agent — a workflow delegated by another workflow — starts its own worker and analysis sub-agents in the foreground or awaits each one's result, and **never ends its turn while a child is still pending**: a delegated run is not reliably resumed when a background child finishes. This binds its own fan-out only; the handoff that started it keeps the mechanics below.\n",
          to: '- A delegated orchestrator starts no background commands. It reads `shared/waiting.md` before using its delegated forms and **never ends its turn while a child is still pending**. The handoff that started it keeps the mechanics below.\n',
        }),
      ]),
    }),
    // The generic-product reviewer accepts the `tooling` paths a pre-commit review assigns, and
    // its reduced-depth notice no longer calls them product code.
    Object.freeze({
      id: 'generic-product-reviewer-tooling-assignment',
      edits: Object.freeze([
        Object.freeze({
          from: 'framework reviewer applies. Ground every judgment',
          to: 'framework reviewer applies, and for the `tooling` paths a pre-commit review assigns. Ground every judgment',
        }),
        Object.freeze({
          from: 'specialist matches this product code; findings are limited',
          to: 'specialist matches this review scope; findings are limited',
        }),
        Object.freeze({
          from: 'review only the generic product bucket assigned through `Project routing`; specialist and tooling buckets stay with their corresponding reviewers',
          to: 'review only the generic product bucket assigned through `Project routing`, and `tooling` paths when the assignment states it is a pre-commit review and gives their route; every specialist bucket, and `tooling` from any other assignment, stays with its corresponding reviewer',
        }),
      ]),
    }),
    // Explicit implementation full-pass assignments widen only this reviewer's assigned paths;
    // ordinary routing and the disclosed lack of specialist depth remain intact.
    Object.freeze({
      id: 'generic-product-reviewer-implementation-full-pass',
      edits: Object.freeze([
        Object.freeze({
          from: 'framework reviewer applies, and for the `tooling` paths a pre-commit review assigns. Ground every judgment',
          to: 'framework reviewer applies, for the `tooling` paths a pre-commit review assigns, and for explicit bounded implementation full-pass assignments as defined below. Ground every judgment',
        }),
        Object.freeze({
          from: 'no dedicated Effective Flow specialist matches this review scope; findings are limited',
          to: 'this generic pass provides no dedicated Effective Flow language or framework specialist depth; findings are limited',
        }),
        Object.freeze({
          from: '- review only the generic product bucket assigned through `Project routing`, and `tooling` paths when the assignment states it is a pre-commit review and gives their route; every specialist bucket, and `tooling` from any other assignment, stays with its corresponding reviewer',
          to: "- outside an explicit implementation full-pass assignment, review only the generic product bucket assigned through `Project routing`, and `tooling` paths when the assignment states it is a pre-commit review and gives their route; every specialist bucket, and `tooling` from any other assignment, stays with its corresponding reviewer\n- for an explicit bounded implementation full-pass assignment from `effective-flow fix`, `effective-flow build`, or `effective-flow refactor`, accept only the supplied paths and their confirmed routes, including specialist and tooling/CI paths; this exception covers `review-depth` floor hits or triggers and fix's missing-`reviewTree` fallback; it does not change ordinary specialist routing",
        }),
      ]),
    }),
    // An item workflow's targeted scope replaces the validator's mode mapping, the merge gate's
    // conflict-commit scope and iterate's review-fix scope form one CI-backed quick scope that
    // replaces the `quick` mapping, and an environment signature is reported without a suite split,
    // base comparison or rerun; the paragraphs close the validation-mode section before the minimal
    // fallback. The id predates the targeted and review-fix scopes, which it now covers as well; it
    // stays unchanged because the comparison's pinned stdout names it.
    Object.freeze({
      id: 'code-validator-conflict-commit-scope',
      edits: Object.freeze([
        Object.freeze({
          from: 'subcommands merely to fill a report.\n\n## Minimal fallback\n',
          to:
            'subcommands merely to fill a report.\n\n' +
            'A **targeted scope** from an item workflow under `Validation: targeted` replaces the mode mapping:\n' +
            'run the established non-test checks for the assigned paths and only the tests affected by them,\n' +
            'never a whole-suite command or a combined gate that contains one. With no identifiable affected\n' +
            'test, report the test surface as `SKIPPED (coverage from the round validator)`.\n\n' +
            'A **conflict-commit scope** from the merge gate and a **review-fix scope** from `iterate` Phase 4\n' +
            'are one CI-backed quick scope, which replaces the `quick` mapping: skip only the named excluded test\n' +
            'command, by normalized script identity, as `SKIPPED (covered by CI)`; run every other established\n' +
            'check for the assigned buckets, plus the affected tests the caller names; replace a mandated\n' +
            'combined gate that contains the excluded command by its remaining established subcommands. Where\n' +
            'those cannot run separately, run `full` and report why. Where the scope names several excluded test\n' +
            "commands, as the caller's detection `data.testCommands` does, this holds for each.\n\n" +
            '**On an environment signature, report the check and its diagnostic; no suite split, no base\n' +
            'comparison, no rerun.** An environment signature is one of the signature classes the handoff names;\n' +
            "report it in the owner's result states. A timeout of your own host tool, or one you cannot\n" +
            'attribute, is none of these.\n\n' +
            '## Minimal fallback\n',
        }),
      ]),
    }),
    // The resolver is handed the validation mode and the environment-signature rule, runs only
    // targeted checks under `quick` until it classifies a conflicted path high-risk, reports an
    // environment signature without a suite split, base comparison or rerun, and reports the mode
    // it applied.
    Object.freeze({
      id: 'merge-conflict-resolver-validation-mode',
      edits: Object.freeze([
        Object.freeze({
          from:
            'conflicted paths, the resolved language values, and whether this run is gated or a non-interactive\n' +
            'delegation. Work only inside that checkout, and use its absolute root for every command and every\n' +
            'path — never a relative path resolved against some other working directory.\n',
          to:
            'conflicted paths, the resolved language values, whether this run is gated or a non-interactive\n' +
            'delegation, the validation mode (`full` or `quick`), and the environment-signature rule with its\n' +
            'signature classes. Work only\n' +
            'inside that checkout, and use its absolute root for every command and every path — never a\n' +
            'relative path resolved against some other working directory.\n',
        }),
        Object.freeze({
          from: '  check rests on, and a role-scoped subset that declines to run it leaves the commit ungated.\n',
          to:
            '  check rests on, and a role-scoped subset that declines to run it leaves the commit ungated.\n' +
            '- **Under the validation mode `quick`, run targeted checks only:** the established checks for the\n' +
            '  conflicted and adjacent paths, never the combined or top-level gate, which the independent\n' +
            '  validator runs once. As soon as you classify a conflicted path high-risk, validate as under\n' +
            '  `full`. Under `full`, or with no mode handed, the rules above apply unchanged.\n' +
            '- **On an environment signature, report the check and its diagnostic; no suite split, no base\n' +
            '  comparison, no rerun.** An environment signature is one of the signature classes the gate hands\n' +
            '  you. A timeout of your own host tool, or one you cannot attribute, is none of these.\n',
        }),
        Object.freeze({
          from:
            '- the exact validation commands with their terminal results, including every check skipped with its\n' +
            '  reason;\n',
          to:
            '- the validation mode you applied and the exact validation commands with their terminal results,\n' +
            '  including every check skipped with its reason and every environment signature with its\n' +
            '  diagnostic;\n',
        }),
      ]),
    }),
    // A test-executing role loads the unsupported-environment rule lazily when the project's test
    // entrypoint stops at its own preflight (issue #676).
    Object.freeze({
      id: 'code-validator-validation-environment',
      edits: Object.freeze([
        Object.freeze({
          from: 'attribute, is none of these.\n\n## Minimal fallback\n',
          to:
            'attribute, is none of these.\n\n' +
            "**Load on demand:** Read `shared/validation-environment-unsupported.md`, when the project's test entrypoint stopped at its own environment preflight with a report naming a failed check, or a check reported version control unavailable.\n\n" +
            '## Minimal fallback\n',
        }),
      ]),
    }),
    Object.freeze({
      id: 'test-writer-validation-environment',
      edits: Object.freeze([
        Object.freeze({
          from: '  gaps to the caller.\n',
          to:
            '  gaps to the caller.\n\n' +
            "**Load on demand:** Read `shared/validation-environment-unsupported.md`, when a test run you start stops at the project's own environment preflight with a report naming a failed check, or a check reports version control unavailable.\n",
        }),
      ]),
    }),
    // The resolver names the forbidden substitutes for a check that cannot run, and its
    // adjacent-file allowance excludes the test preflight (issue #676).
    Object.freeze({
      id: 'merge-conflict-resolver-forbidden-substitutes',
      edits: Object.freeze([
        Object.freeze({
          from: '  **reported** adjacent files, never for unreported ones.\n',
          to:
            '  **reported** adjacent files, never for unreported ones;\n' +
            '- the allowance never covers the test preflight, its probe or the test script: a failing preflight\n' +
            '  is reported, never fixed.\n',
        }),
        Object.freeze({
          from: '  you. A timeout of your own host tool, or one you cannot attribute, is none of these.\n',
          to:
            "  you. A test entrypoint stopped at its own environment preflight follows the gate's preflight\n" +
            '  mapping: the class it names, else `FAILED`, never skipped. A timeout of your own host tool, or one\n' +
            '  you cannot attribute, is none of these.\n' +
            '- **Never substitute for a check that cannot run here:** never run the suite, or a\n' +
            "  suite-equivalent selection, outside the project's test entrypoint, such as a bare `node --test`\n" +
            '  or one over a suite-covering directory or glob; never neutralize the preflight by editing the\n' +
            '  probe or the test script; never set, unset or alter `GIT_DIR` or `GIT_WORK_TREE`.\n',
        }),
      ]),
    }),
    // Build's orchestrator-assigned targeted scope, the environment-signature classes defined once in
    // their own fragment, the build-only failure-attribution pointer and the attribution annotation
    // (issue #679).
    Object.freeze({
      id: 'code-validator-build-validation-budget',
      edits: Object.freeze([
        Object.freeze({
          from:
            '`SKIPPED (coverage from the round validator)`.\n' +
            '\n' +
            'A **conflict-commit scope**',
          to:
            '`SKIPPED (coverage from the round validator)`.\n' +
            '\n' +
            'An **orchestrator-assigned targeted scope** from the `build` workflow, in its correction rounds\n' +
            'and final check after its one full run, replaces the mode mapping too: its assigned paths select\n' +
            'only the affected tests, previously failing tests named by identity run by identity, never through\n' +
            'their suite command, and the non-test checks (format, typecheck, lint, build) run at\n' +
            'repository-native breadth. With no affected test, report the test surface as\n' +
            '`SKIPPED (no affected test; full run at Phase 5 tree)`.\n' +
            '\n' +
            'A **conflict-commit scope**',
        }),
        Object.freeze({
          from:
            'comparison, no rerun.** An environment signature is one of the signature classes the handoff names;\n' +
            "report it in the owner's result states. A timeout of your own host tool, or one you cannot\n" +
            'attribute, is none of these.\n' +
            '\n',
          to:
            'comparison, no rerun.** This rule applies only when the handoff hands it; report a signature in\n' +
            "the owner's result states with its class.\n" +
            '\n' +
            ENVIRONMENT_SIGNATURE_CLASSES +
            '\n' +
            "**Build's handoff names no preflight mapping.** A handoff that names the signature classes without\n" +
            "the preflight mapping, as the `build` workflow's does, is no handed rule for the Precedence\n" +
            "paragraph of `validation-environment-unsupported`: that fragment's trigger, permitted evidence and\n" +
            'result `SKIPPED (environment: <prerequisite id>)` apply unchanged to a stopped preflight.\n' +
            '\n' +
            '**Load on demand:** Read `shared/build-failure-attribution.md`, when the handoff carries the line `Failure attribution: base-ci-then-local`.\n' +
            '\n',
        }),
        Object.freeze({
          from: '- terminal states, decisive diagnostics, and warnings;\n',
          to:
            "- terminal states, decisive diagnostics, and warnings, plus each failure's `attribution:`\n" +
            '  annotation under a `Failure attribution:` line;\n',
        }),
      ]),
    }),
    // The resolver includes the environment-signature classes and preflight mapping instead of
    // restating them (issue #679).
    Object.freeze({
      id: 'merge-conflict-resolver-environment-signature-classes',
      edits: Object.freeze([
        Object.freeze({
          from:
            '  comparison, no rerun.** An environment signature is one of the signature classes the gate hands\n' +
            "  you. A test entrypoint stopped at its own environment preflight follows the gate's preflight\n" +
            '  mapping: the class it names, else `FAILED`, never skipped. A timeout of your own host tool, or one\n' +
            '  you cannot attribute, is none of these.\n',
          to:
            "  comparison, no rerun.** The gate's handoff switches this rule on with the signature classes and\n" +
            '  the preflight mapping below: a stopped preflight is the class it names, else `FAILED`, never\n' +
            '  skipped.\n',
        }),
        Object.freeze({
          from:
            '  probe or the test script; never set, unset or alter `GIT_DIR` or `GIT_WORK_TREE`.\n' +
            '\n' +
            'Carry the exact commands',
          to:
            '  probe or the test script; never set, unset or alter `GIT_DIR` or `GIT_WORK_TREE`.\n' +
            '\n' +
            ENVIRONMENT_SIGNATURE_CLASSES +
            '\n' +
            'Carry the exact commands',
        }),
      ]),
    }),
    // Insert this pointer before the capacity paragraph so both standalone and combined deltas compose.
    Object.freeze({
      id: 'merge-conflict-resolver-deferred-gate-return',
      edits: Object.freeze([
        Object.freeze({
          from: 'temporary space, is a failing check, reported `FAILED` and never skipped.\n\nCarry the exact commands',
          to: `temporary space, is a failing check, reported \`FAILED\` and never skipped.\n\n${DEFERRED_GATE_RETURN_POINTER}\n\nCarry the exact commands`,
        }),
      ]),
    }),
    // A capacity refusal is classified in the embedded environment-signature classes and reported
    // by both test-executing roles; the resolver hands a still-refused check back as a waiting
    // result instead of an abort (issue #829).
    Object.freeze({
      id: 'code-validator-capacity-refusal',
      edits: Object.freeze([
        Object.freeze({
          from: ENVIRONMENT_SIGNATURE_CLASSES_TAIL,
          to: ENVIRONMENT_SIGNATURE_CLASSES_TAIL + CAPACITY_REFUSAL_CLASS,
        }),
        Object.freeze({
          from: '- validation-generated working-tree changes and skipped prerequisites;\n',
          to:
            '- validation-generated working-tree changes and skipped prerequisites;\n' +
            '- each `not executed (capacity)` check with its `Capacity refusal:` line, and the current\n' +
            '  `Capacity wait:` line;\n',
        }),
      ]),
    }),
    Object.freeze({
      id: 'merge-conflict-resolver-capacity-refusal',
      edits: Object.freeze([
        Object.freeze({
          from:
            'delegation, the validation mode (`full` or `quick`), and the environment-signature rule with its\n' +
            'signature classes. Work only\n',
          to:
            'delegation, the validation mode (`full` or `quick`), the environment-signature rule with its\n' +
            "signature classes, and the run's `Capacity wait:` line. Work only\n",
        }),
        Object.freeze({
          from: 'regardless of what you return.\n',
          to:
            'regardless of what you return. A check that stays `not executed (capacity)` returns\n' +
            '`ABORT: waiting for capacity` instead, with the checkout and index left exactly as they are.\n' +
            'Include the partial per-file record, scope and pending checks for re-entry. A verified\n' +
            'validation-only resume continues from the supplied resolved tree and pending gate, not conflict\n' +
            'editing; complete staging and the normal return only after validation succeeds.\n',
        }),
        Object.freeze({
          from:
            '  including every check skipped with its reason and every environment signature with its\n' +
            '  diagnostic;\n',
          to:
            '  including every check skipped with its reason, every environment signature with its\n' +
            '  diagnostic, and every `not executed (capacity)` check with its `Capacity refusal:` line;\n',
        }),
        Object.freeze({
          from: ENVIRONMENT_SIGNATURE_CLASSES_TAIL,
          to: ENVIRONMENT_SIGNATURE_CLASSES_TAIL + CAPACITY_REFUSAL_CLASS,
        }),
      ]),
    }),
    // Skill Markdown routes as product source (Fast pilot): the embedded project-routing contract
    // gains one paragraph before its precedence rule.
    Object.freeze({
      id: 'project-routing-skill-sources',
      edits: Object.freeze([
        Object.freeze({
          from: 'Explicit task scope and the closest repository instructions take precedence over filename heuristics.',
          to:
            "Skill and prompt sources that a build ships as product behaviour (such as an agent skill's `src/**/*.md`) are product source, not documentation: route them through the product route of their build, `node-backend-cli` for a Node.js-built skill. User and developer guides stay `documentation`.\n" +
            '\n' +
            'Explicit task scope and the closest repository instructions take precedence over filename heuristics.',
        }),
      ]),
    }),
    // Every write-capable worker carries the history-rewrite ban in its own contract (issue #825):
    // the eager `worker-git-history` include renders between the delegation mandate's closing
    // `model-tiers` pointer and `## Recommended skills`. Declared after
    // `delegation-mandate-model-tiers`, whose pointer it anchors on.
    Object.freeze({
      id: 'worker-git-history',
      edits: Object.freeze([
        Object.freeze({
          from:
            '**Load on demand:** Read `shared/model-tiers.md`, when a tier is moved, a tier parameter is rejected, a host overrides the spawn model, or a spawn has no rendered tier line.\n' +
            '\n' +
            '## Recommended skills',
          to:
            '**Load on demand:** Read `shared/model-tiers.md`, when a tier is moved, a tier parameter is rejected, a host overrides the spawn model, or a spawn has no rendered tier line.\n' +
            '\n' +
            WORKER_GIT_HISTORY +
            '\n' +
            '## Recommended skills',
        }),
      ]),
    }),
    // Every worker with `Edit` or `Write` carries the tool-based edit path: after
    // `worker-git-history`, whose paragraph it anchors on, and in the merge-conflict resolver, which
    // has no `worker-git-history`, between the mandate's `model-tiers` pointer and `## Skill
    // discovery`.
    Object.freeze({
      id: 'worker-edit-path',
      edits: Object.freeze([
        Object.freeze({
          from: `${WORKER_GIT_HISTORY}\n`,
          to: `${WORKER_GIT_HISTORY}\n${WORKER_EDIT_PATH}\n`,
        }),
      ]),
    }),
    Object.freeze({
      id: 'merge-conflict-resolver-worker-edit-path',
      edits: Object.freeze([
        Object.freeze({
          from: `${MODEL_TIERS_POINTER}\n\n## Skill discovery`,
          to: `${MODEL_TIERS_POINTER}\n\n${WORKER_EDIT_PATH}\n## Skill discovery`,
        }),
      ]),
    }),
    // Code-span-aware reference rendering (plan decision 7): an internal-tool or worker placeholder
    // that is exactly a code span renders as one backtick pair instead of a doubled one. A pattern
    // edit, last in order, because a worker may show it any number of times.
    Object.freeze({
      id: 'code-span-placeholder-pairs',
      edits: Object.freeze([
        Object.freeze({
          pattern:
            /(?<!`)``((?:effective-flow-[a-z0-9]+(?:-[a-z0-9]+)*|tools\/[a-z0-9-]+\.md))``(?!`)/g,
          replacement: '`$1`',
        }),
      ]),
    }),
    // Top-level gate runs: the three gate-running workers load the deferred-gate return rule only
    // under the handoff line `Deferred gate: top-level`, and the code validator loads its
    // classify-only scope only under `Validation scope: classify-only`; each pointer is one line.
    Object.freeze({
      id: 'code-validator-deferred-gate-return',
      edits: Object.freeze([
        Object.freeze({
          from: `${BUILD_FAILURE_ATTRIBUTION_POINTER}\n`,
          to: `${BUILD_FAILURE_ATTRIBUTION_POINTER}\n\n${DEFERRED_GATE_RETURN_POINTER}\n`,
        }),
      ]),
    }),
    Object.freeze({
      id: 'code-validator-classify-only',
      edits: Object.freeze([
        Object.freeze({
          from: `\n${CODE_VALIDATOR_ENVIRONMENT_POINTER_START}`,
          to: `\n${CLASSIFY_ONLY_POINTER}\n\n${CODE_VALIDATOR_ENVIRONMENT_POINTER_START}`,
        }),
      ]),
    }),
    Object.freeze({
      id: 'test-writer-deferred-gate-return',
      edits: Object.freeze([
        Object.freeze({
          from: `${TEST_WRITER_ENVIRONMENT_POINTER}\n`,
          to: `${TEST_WRITER_ENVIRONMENT_POINTER}\n\n${DEFERRED_GATE_RETURN_POINTER}\n`,
        }),
      ]),
    }),
    // Staged-fixture validation: the case-executing workers load the case-order rule lazily when they
    // are about to stage a fixture (issue #931). Declared after the deltas whose pointers they anchor
    // on: the validator's after its environment pointer, the test writer's after its deferred-gate
    // pointer, and the implementers' after their pre-commit gate.
    Object.freeze({
      id: 'code-validator-validation-case-order',
      edits: Object.freeze([
        Object.freeze({
          from: `${CODE_VALIDATOR_ENVIRONMENT_POINTER}\n\n## Minimal fallback\n`,
          to: `${CODE_VALIDATOR_ENVIRONMENT_POINTER}\n\n${VALIDATION_CASE_ORDER_POINTER}\n\n## Minimal fallback\n`,
        }),
      ]),
    }),
    Object.freeze({
      id: 'test-writer-validation-case-order',
      edits: Object.freeze([
        Object.freeze({
          from: `${TEST_WRITER_ENVIRONMENT_POINTER}\n\n${DEFERRED_GATE_RETURN_POINTER}\n`,
          to: `${TEST_WRITER_ENVIRONMENT_POINTER}\n\n${DEFERRED_GATE_RETURN_POINTER}\n\n${VALIDATION_CASE_ORDER_POINTER}\n`,
        }),
      ]),
    }),
    Object.freeze({
      id: 'implementer-validation-case-order',
      edits: Object.freeze([
        Object.freeze({
          from: `${PRE_COMMIT_GATE_LAST_BULLET}\n`,
          to: `${PRE_COMMIT_GATE_LAST_BULLET}\n\n${VALIDATION_CASE_ORDER_POINTER}\n`,
        }),
      ]),
    }),
    // Check exit status: each check-running worker carries the complete-command exit-status rule as
    // one eager paragraph, inserted after its own report or validation text (the implementers'
    // after the pre-commit gate's opening paragraph).
    Object.freeze({
      id: 'code-validator-check-exit-status',
      edits: Object.freeze([
        Object.freeze({
          from: '- one honest overall result and the evidence gaps that remain.\n\nDo not fix findings',
          to:
            '- one honest overall result and the evidence gaps that remain.\n\n' +
            CHECK_EXIT_STATUS +
            '\nDo not fix findings',
        }),
      ]),
    }),
    Object.freeze({
      id: 'docs-writer-check-exit-status',
      edits: Object.freeze([
        Object.freeze({
          from: '- Return changed files, checked implementation sources, exact validation evidence, and remaining\n  gaps to the caller.\n',
          to:
            '- Return changed files, checked implementation sources, exact validation evidence, and remaining\n  gaps to the caller.\n\n' +
            CHECK_EXIT_STATUS,
        }),
      ]),
    }),
    Object.freeze({
      id: 'e2e-tester-check-exit-status',
      edits: Object.freeze([
        Object.freeze({
          from: '- Return changed tests, the protected journey, exact commands and results, cleanup status, and\n  remaining evidence gaps to the caller.\n',
          to:
            '- Return changed tests, the protected journey, exact commands and results, cleanup status, and\n  remaining evidence gaps to the caller.\n\n' +
            CHECK_EXIT_STATUS,
        }),
      ]),
    }),
    Object.freeze({
      id: 'merge-conflict-resolver-check-exit-status',
      edits: Object.freeze([
        Object.freeze({
          from: 'missing check reads as a passing one.\n\n## Staging\n',
          to: 'missing check reads as a passing one.\n\n' + CHECK_EXIT_STATUS + '\n## Staging\n',
        }),
      ]),
    }),
    Object.freeze({
      id: 'test-writer-check-exit-status',
      edits: Object.freeze([
        Object.freeze({
          from: '- Return changed tests, the protected claim, exact commands and results, and remaining evidence\n  gaps to the caller.\n\n',
          to:
            '- Return changed tests, the protected claim, exact commands and results, and remaining evidence\n  gaps to the caller.\n\n' +
            CHECK_EXIT_STATUS +
            '\n',
        }),
      ]),
    }),
    Object.freeze({
      id: 'implementer-check-exit-status',
      edits: Object.freeze([
        Object.freeze({
          from: '`pnpm agent:check`).\n\n- If a check reports errors: fix the errors first, then check again.\n',
          to:
            '`pnpm agent:check`).\n\n' +
            CHECK_EXIT_STATUS +
            '\n- If a check reports errors: fix the errors first, then check again.\n',
        }),
      ]),
    }),
    // The fix workflow gives reproduction and targeted validation distinct worker scopes.
    Object.freeze({
      id: 'code-validator-fix-validation-scopes',
      edits: Object.freeze([
        Object.freeze({
          from: 'An **orchestrator-assigned targeted scope** from the `build` workflow, in its correction rounds\n',
          to:
            '`Validation scope: fix-reproduction` limits execution to the assigned reproduction and its nearest\n' +
            'existing tests by file or identity. `Validation scope: fix-targeted` selects affected tests from the\n' +
            'handed paths and runs named tests by identity, with established non-test checks at repository-native\n' +
            'breadth. Both replace the mode mapping. Run no whole-suite command or combined gate containing one,\n' +
            'even when there is no supported selector. Report whether selection is unsupported or there are no\n' +
            'affected tests, and identify any failed check or test that remains unverified. Only the calling\n' +
            'workflow can authorize a separate full run.\n\n' +
            'An **orchestrator-assigned targeted scope** from the `build` workflow, in its correction rounds\n',
        }),
      ]),
    }),
    Object.freeze({
      id: 'test-writer-fix-targeted-validation',
      edits: Object.freeze([
        Object.freeze({
          from: '- Return changed tests, the protected claim, exact commands and results, and remaining evidence\n',
          to:
            '- Under `Validation: targeted`, run only the assigned tests, by identity when one is named. If\n' +
            '  no supported selector can run them, report the coverage gap. Never start or defer a whole-suite\n' +
            '  command or a combined gate containing one under that scope.\n' +
            '- Return changed tests, the protected claim, exact commands and results, and remaining evidence\n',
        }),
      ]),
    }),
    // The code validator includes the full-suite limits, selects targeted tests through them, reads
    // the time label in the embedded signature classes and reports it with the two evidence values
    // (issue #979).
    Object.freeze({
      id: 'code-validator-full-suite-limits',
      edits: Object.freeze([
        Object.freeze({
          from: 'subcommands merely to fill a report.\n',
          to:
            'subcommands merely to fill a report. Every targeted scope below selects its tests through the\n' +
            'targeted selector of the full-suite limits further down.\n',
        }),
        Object.freeze({
          from: ENVIRONMENT_SIGNATURE_TIME_LABEL_FROM,
          to: ENVIRONMENT_SIGNATURE_TIME_LABEL_TO,
        }),
        Object.freeze({
          from: `${VALIDATION_CASE_ORDER_POINTER}\n\n## Minimal fallback`,
          to: `${VALIDATION_CASE_ORDER_POINTER}\n\n${FULL_SUITE_LIMITS}\n## Minimal fallback`,
        }),
        Object.freeze({
          from: '  `Capacity wait:` line;\n- one honest overall result',
          to:
            '  `Capacity wait:` line;\n' +
            "- each `not executed (time)` check with its cause, and each full suite's admission wait and run\n" +
            "  time, and any other command's admission wait when known;\n" +
            '- one honest overall result',
        }),
      ]),
    }),
    // The test writer includes the full-suite limits and selects targeted tests through them
    // (issue #979).
    Object.freeze({
      id: 'test-writer-full-suite-limits',
      edits: Object.freeze([
        Object.freeze({
          from:
            '- Under `Validation: targeted`, run only the assigned tests, by identity when one is named. If\n' +
            '  no supported selector can run them, report the coverage gap. Never start or defer a whole-suite\n',
          to:
            '- Under `Validation: targeted`, run only the assigned tests, by identity when one is named,\n' +
            '  otherwise through the targeted selector of the full-suite limits below. If no supported\n' +
            '  selector can run them, report the coverage gap. Never start or defer a whole-suite\n',
        }),
        Object.freeze({
          from: TEST_WRITER_ENVIRONMENT_POINTER,
          to: `${FULL_SUITE_LIMITS}\n${TEST_WRITER_ENVIRONMENT_POINTER}`,
        }),
      ]),
    }),
    // The merge-conflict resolver reads the time label in its embedded signature classes and
    // reports it (issue #979).
    Object.freeze({
      id: 'merge-conflict-resolver-time-label',
      edits: Object.freeze([
        Object.freeze({
          from: ENVIRONMENT_SIGNATURE_TIME_LABEL_FROM,
          to: ENVIRONMENT_SIGNATURE_TIME_LABEL_TO,
        }),
        Object.freeze({
          from: '  diagnostic, and every `not executed (capacity)` check with its `Capacity refusal:` line;\n',
          to:
            '  diagnostic, every `not executed (capacity)` check with its `Capacity refusal:` line, and every\n' +
            '  check `not executed (time)` (`full-suite-limits`) with its cause;\n',
        }),
      ]),
    }),
    // Merge-time delta checking routes conflicted specs to renewed approval.
    Object.freeze({
      id: 'merge-conflict-resolver-requirement-deltas',
      edits: Object.freeze([
        Object.freeze({
          from: '## Conflict inventory\n\nBuild the inventory first, before editing anything:\n',
          to:
            '## Conflict inventory\n\n' +
            'Build the inventory first, before editing anything. Pin `HEAD`, the single `MERGE_HEAD` and\n' +
            'their unique merge base with Git replacements disabled and no grafts or redirected object\n' +
            'database. For each OID, use `system-state read` with `tool: merge-gate` and `oid` to resolve\n' +
            "the capability-spec directory from that commit's configuration (the verified hidden directory\n" +
            'in hidden mode). Require an OK result bound to the exact commit and a safe directory for all\n' +
            'three reads. If the commit or directory cannot be established, return `ABORT: stale-delta`.\n' +
            'If any unmerged endpoint is a capability spec under any of those `specs/` directories, return\n' +
            '`ABORT: stale-delta` with the paths and the repair: rebase the requirement delta and renew\n' +
            'approval. This applies to every conflict shape, including rename endpoints, and no path is\n' +
            'edited or staged in that case.\n\n' +
            'For all other paths:\n',
        }),
      ]),
    }),
    // The embedded doc-categories write boundary admits the three system-state files under
    // `<system.dir>/` when the documentation sync gate assigns them (compact system-state layer).
    Object.freeze({
      id: 'doc-categories-system-state-exception',
      edits: Object.freeze([
        Object.freeze({
          from:
            '(analogous to the collision rule for existing target paths).\n' +
            '- Every **other** existing file outside these directories',
          to:
            '(analogous to the collision rule for existing target paths).\n' +
            '- **Exception `<system.dir>/`:** its three system-state files are write targets when the documentation sync gate assigns them.\n' +
            '- Every **other** existing file outside these directories',
        }),
      ]),
    }),
  ]),
});

const CODEX_BODY_START = "developer_instructions = '''";

// Splits a sidecar into its native configuration text and its prompt body. Claude: the `---`
// frontmatter block and the rest. Codex: the file with the `developer_instructions` literal body
// cut out, and that body.
export function splitNativeSidecar(harness, content, file) {
  if (harness === 'claude') {
    const match = /^---\n[\s\S]*?\n---\n/.exec(content);
    if (!match) throw new Error(`Unparseable native sidecar ${file}: missing frontmatter`);
    return { configuration: match[0], body: content.slice(match[0].length) };
  }
  if (harness === 'codex') {
    const start = content.indexOf(CODEX_BODY_START);
    const bodyStart = start + CODEX_BODY_START.length;
    const end = start === -1 ? -1 : content.indexOf("'''", bodyStart);
    if (end === -1) throw new Error(`Unparseable native sidecar ${file}: missing prompt body`);
    return {
      configuration: `${content.slice(0, bodyStart)}\0${content.slice(end)}`,
      body: content.slice(bodyStart, end),
    };
  }
  throw new Error(`Unsupported native sidecar harness "${harness}"`);
}

// One native configuration key line, newline-delimited: Claude YAML frontmatter or Codex TOML.
function configurationLine(harness, key, value) {
  return harness === 'codex' ? `\n${key} = "${value}"\n` : `\n${key}: ${value}\n`;
}

// A literal edit (`from`, `to`) must occur exactly once; a pattern edit (`pattern`, a global
// RegExp, and `replacement`) replaces every match and must match at least once.
function applyEdits(text, edits) {
  let result = text;
  for (const edit of edits) {
    if (edit.pattern) {
      const next = result.replace(edit.pattern, edit.replacement);
      if (next === result) return null;
      result = next;
      continue;
    }
    const { from, to } = edit;
    if (result.split(from).length !== 2) return null;
    result = result.replace(from, () => to);
  }
  return result;
}

// Whether the ascending index set `a` stands for a numerically smaller delta mask than `b`: compared
// from the highest index down, the lower index at the first difference wins, and a set that runs
// out of indices first wins ({3}, mask 8, precedes {0,3}, mask 9).
function precedesByMask(a, b) {
  for (let i = a.length - 1, j = b.length - 1; ; i -= 1, j -= 1) {
    if (i < 0) return j >= 0;
    if (j < 0) return false;
    if (a[i] !== b[j]) return a[i] < b[j];
  }
}

// The ids of the one combination of body deltas that turns the base body into the working body,
// in declared order; null when none does. The winner is the non-empty combination with the
// numerically smallest delta mask (bit i for delta i), each applied in ascending index order.
// An include/skip walk applies each included delta to its prefix text once and prunes a branch as
// soon as an edit does not apply, so inapplicable deltas cost linear time instead of 2^n masks.
// The walk does not reach the smallest mask first, so it collects every match and keeps the
// smallest by precedesByMask.
function matchBodyDeltas(baselineBody, workingBody, bodyDeltas) {
  const included = [];
  let best = null;
  const visit = (index, text) => {
    if (index === bodyDeltas.length) {
      if (
        included.length > 0 &&
        text === workingBody &&
        (best === null || precedesByMask(included, best))
      ) {
        best = [...included];
      }
      return;
    }
    const next = applyEdits(text, bodyDeltas[index].edits);
    if (next !== null) {
      included.push(index);
      visit(index + 1, next);
      included.pop();
    }
    visit(index + 1, text);
  };
  visit(0, baselineBody);
  return best === null ? null : best.map((index) => bodyDeltas[index].id);
}

function configurationDrift(harness, file, baseline, working) {
  const parse = NATIVE_SIDECAR_CONFIG_PARSERS[harness];
  const before = parse(baseline, file);
  const after = parse(working, file);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .sort()
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(
      (key) =>
        `key "${key}": ${JSON.stringify(before[key]) ?? '<absent>'} -> ${JSON.stringify(after[key]) ?? '<absent>'}`,
    );
}

// Compares one worker's native sidecar against its base build and returns the ids of the expected
// deltas it shows; throws on any other difference. `deltas` defaults to EXPECTED_NATIVE_DELTAS.
export function compareNativeSidecar(
  harness,
  worker,
  baselineContent,
  workingContent,
  deltas = EXPECTED_NATIVE_DELTAS,
) {
  if (baselineContent === workingContent) return [];
  const file = `${worker} (${harness})`;
  const baseline = splitNativeSidecar(harness, baselineContent, file);
  const working = splitNativeSidecar(harness, workingContent, file);
  const used = [];

  if (baseline.configuration !== working.configuration) {
    const candidates = deltas.configuration.filter(
      (candidate) => candidate.harness === harness && candidate.workers.includes(worker),
    );
    const ids = matchBodyDeltas(
      baseline.configuration,
      working.configuration,
      candidates.map((candidate) => ({
        id: candidate.id,
        edits: [
          {
            from: configurationLine(harness, candidate.key, candidate.from),
            to: configurationLine(harness, candidate.key, candidate.to),
          },
        ],
      })),
    );
    if (ids === null) {
      const drift = configurationDrift(harness, file, baselineContent, workingContent);
      throw new Error(
        `Base native configuration drift outside the expected deltas: ${file}` +
          (drift.length > 0 ? `: ${drift.join('; ')}` : ' (formatting)'),
      );
    }
    used.push(...ids);
  }

  if (baseline.body !== working.body) {
    const ids = matchBodyDeltas(baseline.body, working.body, deltas.body);
    if (ids === null) {
      throw new Error(`Base native body drift outside the expected deltas: ${file}`);
    }
    used.push(...ids);
  }
  return used;
}

function run(command, args, { cwd = ROOT_DIR, env, encoding = 'utf8' } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding,
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    const stdout = result.stdout?.toString?.() ?? '';
    const stderr = result.stderr?.toString?.() ?? '';
    throw new Error(`${command} ${args.join(' ')} failed\n${stdout}${stderr}`);
  }
  return result.stdout;
}

function copyWorkingTree(destination) {
  mkdirSync(destination, { recursive: true });
  const tracked = run('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    encoding: 'buffer',
  });
  for (const relativePath of tracked.toString('utf8').split('\0').filter(Boolean)) {
    const source = join(ROOT_DIR, relativePath);
    // A tracked path deleted in the working tree (an unstaged removal or rename) is not part of it.
    if (!existsSync(source)) continue;
    const target = join(destination, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target, { dereference: false });
  }
}

function build(checkout, outputRoot) {
  run(process.execPath, ['build.mjs'], {
    cwd: checkout,
    env: {
      EFFECTIVE_FLOW_BUILD_GIT_HASH: 'baseline-proof',
      EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: outputRoot,
    },
  });
}

function inventory(outputRoot, harness, allowLegacy = false) {
  return parseNativeAgentInventory(
    readFileSync(
      join(outputRoot, 'dist', harness, 'effective-flow', 'native-agent-inventory.json'),
      'utf8',
    ),
    { context: `${harness} baseline comparison inventory`, allowLegacy },
  );
}

function compareBaseline(baseOutput, workingOutput) {
  const claude = inventory(workingOutput, 'claude');
  const codex = inventory(workingOutput, 'codex');
  const claudeDir = join(workingOutput, 'dist', 'claude', 'agents');
  const codexDir = join(workingOutput, 'dist', 'codex', 'agents');
  reconcileNativeAgentInventories(claude, codex, {
    claudeArtifacts: readdirSync(claudeDir),
    codexArtifacts: readdirSync(codexDir),
    context: 'working-tree native distribution',
  });

  const usage = new Map();
  for (const [harness, extension, native] of [
    ['claude', 'md', claude],
    ['codex', 'toml', codex],
  ]) {
    const baselineDir = join(baseOutput, 'dist', harness, 'agents');
    const workingDir = join(workingOutput, 'dist', harness, 'agents');
    const baseline = inventory(baseOutput, harness, true);
    reconcileAddedBaseWorkers(harness, baseline.baseWorkers, native.baseWorkers);
    const workers = [
      ...baseline.baseWorkers,
      ...baseline.fastWorkers,
      ...(baseline.tierWorkers ?? []),
    ];
    assertBaselineWorkerMembership(harness, readdirSync(baselineDir), workers, extension);
    for (const worker of workers) {
      const file = `${worker}.${extension}`;
      for (const id of compareNativeSidecar(
        harness,
        worker,
        readFileSync(join(baselineDir, file), 'utf8'),
        readFileSync(join(workingDir, file), 'utf8'),
      )) {
        if (!usage.has(id)) usage.set(id, new Set());
        usage.get(id).add(worker);
      }
    }
  }

  if (
    existsSync(
      join(workingOutput, 'dist', 'portable', 'effective-flow', 'native-agent-inventory.json'),
    )
  ) {
    throw new Error('Portable output unexpectedly contains a native agent inventory');
  }
  return usage;
}

// `usage` maps an expected-delta id to the workers showing it; ids are reported in the order of
// EXPECTED_NATIVE_DELTAS, workers sorted, after the sorted `added` workers.
export function formatBaselineReport(base, usage, added = []) {
  let report = `Native agents match ${base}\n`;
  if (added.length > 0) report += `Expected added workers: ${[...added].sort().join(', ')}\n`;
  for (const { id } of [...EXPECTED_NATIVE_DELTAS.configuration, ...EXPECTED_NATIVE_DELTAS.body]) {
    const workers = usage.get(id);
    if (workers === undefined || workers.size === 0) continue;
    report += `Expected delta ${id}: ${[...workers].sort().join(', ')}\n`;
  }
  return report;
}

function main(args) {
  if (args.length !== 2 || args[0] !== '--base' || !args[1]) {
    throw new Error('usage: compare-native-agent-baseline.mjs --base <commit>');
  }
  const base = args[1];
  run('git', ['rev-parse', '--verify', `${base}^{commit}`]);
  run('git', ['merge-base', '--is-ancestor', base, 'HEAD']);

  let usage;
  const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-native-baseline-'));
  try {
    const baselineCheckout = join(temporary, 'baseline');
    const workingCheckout = join(temporary, 'working');
    const baselineOutput = join(temporary, 'baseline-output');
    const workingOutput = join(temporary, 'working-output');
    run('git', ['clone', '--quiet', '--no-hardlinks', '--no-checkout', ROOT_DIR, baselineCheckout]);
    run('git', ['checkout', '--quiet', '--detach', base], { cwd: baselineCheckout });
    copyWorkingTree(workingCheckout);
    build(baselineCheckout, baselineOutput);
    build(workingCheckout, workingOutput);
    usage = compareBaseline(baselineOutput, workingOutput);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  process.stdout.write(formatBaselineReport(base, usage, EXPECTED_ADDED_WORKERS));
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
