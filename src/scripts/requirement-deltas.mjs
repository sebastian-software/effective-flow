#!/usr/bin/env node

// Thin JSON CLI over requirement-deltas-core.mjs (`shared/requirement-deltas.md`):
//   node requirement-deltas.mjs parse     (stdin: { cwd, artifactDir, file })
//   returns the plan's delta records, their payload version and the structural failures.
//   node requirement-deltas.mjs precheck  (stdin: { cwd, tool, artifactDir, file, mode? })
//   fetches the plan's base branch and checks every delta against the spec set at its tip (the
//   resolved layout decides hidden mode, which reads the hidden spec set without a fetch).
//   node requirement-deltas.mjs apply     (stdin: { cwd, tool, artifactDir, file, approvalDigest,
//                                                   planCwd?, mode? })
//   refuses a plan whose digest is not `approvalDigest` (null: none), renders the deltas into the
//   spec files of `cwd` and verifies them; `planCwd` is the checkout holding the plan when it is
//   not `cwd`.
//   node requirement-deltas.mjs verify    (stdin: { cwd, tool, base, candidate?, artifactDir?, file?,
//                                                   approvalDigest?, planCwd?, mode? })
//   compares the spec set at `base` with `candidate` (default: the working tree) against the plan's
//   deltas (its three plan fields together), or against none without a plan.
//   node requirement-deltas.mjs merge-check
//     (stdin: { cwd, tool, base, candidate, route, artifactDir, mode?, runtimeRoot?, publication? })
//   checks approved requirement deltas at two pinned commits for the chosen delivery route.
//   `publication` ({} or { pullRequest }, route forge only) asks whether the candidate may be pushed
//   to the pull request of its concept run. It counts only with a changed delivery order file; that
//   result carries `authority: "publication"` and never permits a merge.
//   Forge results report forgeSystemState: absent, present or unproven for merge routing.
//
//   forge-squash-precheck / forge-squash-merge
//     {cwd, tool:"merge-gate", artifactDir, number, expectedHead, expectedTarget, mergeSubject?}
//     qualify or submit a direct, head-guarded squash on GitHub (github.com) or Gitea 1.16+
//     (tracker provider forgejo, batches without delta changes only). Merge requires the
//     checked subject.
//   forge-squash-verify {cwd, tool:"merge-gate", number}
//     reconciles the original durable attempt and verifies its Git result: historical target
//     proof on GitHub, reachability evidence (targetEvidence: "reachability") on Gitea.
//   forge-squash-eligibility {cwd, tool:"merge-gate", number}
//     read-only Phase 0 route eligibility; writes no attempt or state file. Data status:
//     "not-needed" (no System-State at the fetched target tip), "qualified", or "unsupported"
//     with reason provider-unsupported, merge-method-unsupported, head-guard-unproven,
//     origin-unsupported, object-format-unsupported or, on Gitea only and with or without
//     System-State, affected-deltas-unqualified-provider (the head brings an archived delta plan
//     the target lacks; an inconclusive check changes nothing). A failed version read, target
//     read or unproven System-State fails the call (ELIGIBILITY_UNPROVEN).
//
// Hidden-mode operations also take {cwd, tool, mode?}. They return private data.
//   pending-record {artifactDir, file, planCwd?, supersedes?}
//     captures before archive. Data: {status:"captured", key, noDelta}.
//   pending-record {key, delivery, retryClosed?}
//     attaches before first push/PR creation or local delivery. Data: {status:"recorded",
//     key, attemptId, noDelta}. A completed key returns status:"completed".
//     delivery is {route:"pr"|"keep"|"local-merge"|"in-place", branch, target, head?,
//     expectedOld?, repository?}. Pin the actual final local source ref in head. Local merge
//     adds expectedOld from the actual local target, including an alternate return branch.
//     Before an in-place commit omit head and stage the full delivery. The helper pins the
//     target parent and staged tree. After commit, bind at the verified commit before replay.
//     For trusted uncommitted in-place handback also omit head. Supply delivery.expectedParent
//     as the exact checked-out HEAD OID and delivery.ownedPaths as the full array of literal
//     repository-relative changed file endpoints (both sides of renames). This snapshots their
//     working-tree versions over the parent in a private index. The real index is unchanged.
//     Retain the returned key and attemptId for cleanup after a manual commit.
//   pending-record {delivery, noChange:{head, verification, documentationSync}}
//     covers a planless PR. Both verdicts must explicitly be "no-normative-change" at head.
//   pending-bind {key, attemptId, number?}
//     reads the PR or local completion and returns {status:"bound", key, attemptId}.
//     Number is required when the caller has the verified PR number.
//   pending-list {repository?, observe?} returns {records} with attempt IDs and observed states.
//   pending-publication-check {delivery:{route:"pr",branch,target,head},
//                              texts:{title?,body?,commits?:string[],comments?:string[]}}
//     checks the actual outgoing surfaces and branch. Read-only, returns only {status:"clear"}.
//     A private match refuses with code publication-private and details.matches:
//     [{surface,index?,class}], never private text; index only for commits and comments.
//   pending-check {number, expectedHead, expectedTarget}
//     discovers by source and PR number. Returns status:"passed" for pending deltas or
//     status:"no-delta" for an exact receipt. A keyed local check takes {key, attemptId}.
//   pending-merge {number, expectedHead, expectedTarget, mergeMethod, mergeSubject?}
//     owns final no-delta authorization through guarded forge mutation. Data status:
//     "no-delta-merge" with provider and result. Pending deltas fail as unqualified-merge-route.
//   pending-merge {key, attemptId, localMerge:{operation,input}}
//     owns the lock through exact local CAS and replay. Operation is local-merge or
//     local-merge-direct. Input is that helper's exact update JSON (the same as --apply,
//     with targetOid). The adapter checks runtime root, source branch/tip, target, old OID
//     and candidate lineage before dispatch. The helper validates every remaining field.
//     Manifest previews or apply calls can return status:"base-moved" with baseMoved unchanged.
//     Proven refusal clears the durable merge attempt. Uncertainty preserves it; a verified
//     no-mutation recovery clears it and stops, so any later mutation requires a fresh call.
//   replay {key, attemptId, number?} or {number} returns status:"completed" on verified replay.
//   replay {key, attemptId, number?, cleanup:true, confirmVersion?, reconcileCommit?}
//     previews cleanup replay (status:"confirm-replay", version, files) or confirms it.
//     For manual in-place or kept-branch reconciliation, supply reconcileCommit as the exact
//     local target commit OID. Echo it and the same key and attemptId with confirmVersion.
//     Confirm only after verifying the previewed commit contains the complete delivery.
//   discard {key, action?:"discard"|"forward"|"rollback", confirmVersion?}
//     previews closed suppression or journal repair; confirm by echoing data.version.
//   pending-unlock {confirmVersion?} previews recovery of an absent lock owner. A preview
//     names the lock as "recovery" or "delivery". After "recovery-cleared", preview the
//     remaining delivery lock separately before removing it.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure: 2 for invalid
// input, 1 otherwise. A delta failure is a successful envelope with `status` or `verdict` blocked.
// Input never travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  MAX_STDIN_BYTES,
  REQUIREMENT_DELTAS_OPERATIONS,
  RequirementDeltasError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './requirement-deltas-core.mjs';
import {
  executeHiddenDelivery,
  HIDDEN_DELIVERY_OPERATIONS,
} from './requirement-deltas-delivery-core.mjs';
import {
  executeForgeSquash,
  FORGE_SQUASH_OPERATIONS,
} from './requirement-deltas-forge-squash-core.mjs';
import {
  HiddenRequirementDeltasError,
  publicationMatches,
} from './requirement-deltas-hidden-core.mjs';
import { MAX_INPUT_BYTES } from './runtime-state-guard.mjs';

const OPERATIONS = [
  ...REQUIREMENT_DELTAS_OPERATIONS,
  ...HIDDEN_DELIVERY_OPERATIONS,
  ...FORGE_SQUASH_OPERATIONS,
];

// Reads stdin as one JSON object, at most `MAX_STDIN_BYTES`; anything else is `INVALID_INPUT`.
async function readStdin(stream = process.stdin, limit = MAX_STDIN_BYTES) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > limit) {
      throw new RequirementDeltasError('INVALID_INPUT', `stdin exceeds ${limit} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new RequirementDeltasError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RequirementDeltasError('INVALID_INPUT', 'stdin JSON must be an object');
  }
  return parsed;
}

// Runs the CLI: `io` injects `stdin`, `stdout`, `stderr`, a parsed `input`, `runner`, `deps` and
// `setExitCode` for tests. Returns the envelope it wrote.
export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    // Reject bad usage before waiting on stdin, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !OPERATIONS.includes(operation)) {
      throw new RequirementDeltasError(
        'INVALID_INPUT',
        `usage: requirement-deltas.mjs <${OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
      );
    }
    const limit = ['pending-merge', 'pending-publication-check'].includes(operation)
      ? MAX_INPUT_BYTES
      : MAX_STDIN_BYTES;
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin, limit));
    const deps = {
      runner: io.runner ?? createProcessRunner(),
      env: process.env,
      ...io.deps,
    };
    if (FORGE_SQUASH_OPERATIONS.includes(operation)) {
      const data = await executeForgeSquash(operation, input, {
        ...deps,
        authorizeHiddenSquash: (fields, _mutation, qualify) =>
          executeHiddenDelivery(operation, fields, deps, qualify),
      });
      envelope = { ok: true, operation, data };
    } else {
      envelope = HIDDEN_DELIVERY_OPERATIONS.includes(operation)
        ? { ok: true, operation, data: await executeHiddenDelivery(operation, input, deps) }
        : await executeOperation(operation, input, deps);
    }
  } catch (error) {
    if (HIDDEN_DELIVERY_OPERATIONS.includes(operation)) {
      const known =
        error instanceof HiddenRequirementDeltasError || error instanceof RequirementDeltasError;
      const code = known ? error.code : 'delivery-unverified';
      const publication = operation === 'pending-publication-check';
      envelope = {
        ok: false,
        operation,
        error: {
          code,
          message: publication
            ? code === 'publication-private'
              ? 'Publication text contains private requirement data'
              : 'The hidden publication could not be verified'
            : known
              ? error.message
              : 'The hidden delivery could not be verified',
          ...(!publication && known && Object.keys(error.details).length > 0
            ? { details: error.details }
            : {}),
          // A publication refusal names only the surface and class to rephrase, rebuilt from
          // the allowed values; every other publication error carries no details.
          ...(publication && code === 'publication-private'
            ? {
                details: {
                  matches:
                    error instanceof HiddenRequirementDeltasError
                      ? publicationMatches(error.details)
                      : [],
                },
              }
            : {}),
        },
      };
    } else if (FORGE_SQUASH_OPERATIONS.includes(operation)) {
      envelope = { ...errorEnvelope(operation, error), operation };
    } else envelope = errorEnvelope(operation, error);
  }
  stdout.write(`${JSON.stringify(envelope)}\n`);
  if (!envelope.ok) {
    stderr.write(`${envelope.error.code}: ${envelope.error.message}\n`);
    const exitCode = exitCodeFor(envelope);
    if (io.setExitCode) io.setExitCode(exitCode);
    else process.exitCode = exitCode;
  }
  return envelope;
}

// Runs only as the invoked script, so a test can import `main` and drive it with injected io.
function invokedDirectly() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) await main();
