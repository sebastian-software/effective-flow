## Refactor capacity recovery

Read `capacity-refusal-retry` before applying this recovery contract.

**Capacity resume.** Before Phase 1, session-ID creation, setup or any mutation, a user's invocation
with `Capacity resume:` enters the shared explicit-resume procedure, never ordinary implementation.
Require the retained binding, owning session's `active` worktree record when owned, plan identity
and digest, approved scope, execution receipt, validation mode and external inputs to match.
Adopt the original session ID only after verification succeeds. Resume `refactor-baseline` at
Phase 2 checks, or `refactor-post-validation` at Phase 5, with a fresh capacity window. Never replay
Phase 3 implementation, Phase 4 incorporation or reserve another pilot record. Missing proof,
drift or a failed helper stops for reconciliation without mutation or reuse of validation results.
A former Autopilot run resumes without scored/Automation lines or its closed ledger: preserve its
approved scope, ask for new decisions and stop locally before delivery.

**Capacity pause.** Read every `Capacity refusal:` or `ABORT: waiting for capacity` before the
required-check stops in refactor. Follow the shared fragment, then `bind` with the verified execution
root, `workflow: refactor`, original session ID and gate `refactor-baseline` or
`refactor-post-validation`. Retain its complete binding in that session's wisdom under the verified
runtime root with the invocation, pending checks and launch contexts, plan/scope/input digests,
validation mode, execution receipt, record identity and owner, baseline evidence and diff-baseline
handle if captured, latest review and its tree, and any pilot reservation and attempt state.
In a concept run the capacity hold of `concept-run-rules` "Long checks" comes next, and repeating the
gate follows the resume rules below; the rest of this pause is its capacity exit.
If binding or persistence fails, keep the work and report the missing durable handoff; allow no
automatic re-entry. Leave the owned record `active`, all work and unfinished tasks intact; finalize
no pilot or external review state and run no later phase. Return `ABORT: waiting for capacity`,
the exact local checks and directories, attempts and elapsed time, `Capacity resume:` and the last
`Capacity wait:` line. Forge-visible capacity details use only `forge-line` output.

Retained baseline comparisons and review results are reusable only with their original input and
tree bindings verified; retain those bindings in wisdom rather than a publishable evidence record.
On post-validation resume, discard earlier Phase 5 results, render a fresh diff baseline before
rerunning the complete Phase 5 gate, and build verification evidence only from those fresh results
on that render's unchanged `currentTree`. A changed tree invalidates them and requires fresh
validation; an unprovable baseline or review binding stops for reconciliation. Build no evidence
record until Phase 6 proves invariance, and never persist or replay an earlier evidence record.
