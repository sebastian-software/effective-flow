**Current route: active on T3 Code with the Claude driver only.** On that host, recognized from
its session-context signals as the router recognizes the client surface, the orchestrator applies
the rules below to every Quality correction pass. On every other host no worker is continued, and
every correction goes to a fresh Quality spawn.

**Same-worker correction** continues the Quality worker that owns a correction item's paths, with
its context intact, instead of starting a fresh Quality spawn. It is distinct from the
Fast→Quality retained-state continuation, `scope-growth-continuation`, outcome continuation, the
build-run same-agent continuation and a keyword-recovery resume. The fragment is harness-neutral;
the host mechanism is, for example, a send-message continuation.

**Owner.** Each correction item has exactly one owner: the last worker that wrote the item's paths
in this run, meaning the worker whose handoff ownership covers those paths and whose returned
changed-path list, or the phase delta attributed to it, names them. If no single worker matches, or
the evidence is ambiguous, the item has no owner and goes to the fresh spawn.

**Test-only items.** An item whose correction touches only test paths and whose owner is the test
writer is continued in the test writer, not routed to the implementer; its tier floor is the test
writer role's own tier. Any item that also needs product paths, or has another owner, keeps the
routed Quality implementer and its floor.

**Conditions.** Continue an owner only when every condition holds; otherwise, or when its evidence is
missing, fail closed to a fresh Quality spawn.

| Condition                                                                                                                                                                                                                                         | Evidence                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The host offers a permitted way to address a finished worker with its context.                                                                                                                                                                    | The continuation tool is present and permitted, and the worker's address or handle was kept from its spawn result.                                                                                                                                                                                  |
| The orchestrator can wait for the continued worker. A top-level orchestrator may wait for its completion notification like any background child; a delegated orchestrator needs a blocking form and never ends its turn while a child is pending. | Orchestrator level plus the host mechanism's form.                                                                                                                                                                                                                                                  |
| The worker was dispatched natively. A T3 delegation-transport child starts fresh and cannot be continued.                                                                                                                                         | The retained dispatch route.                                                                                                                                                                                                                                                                        |
| The worker returned `DONE`.                                                                                                                                                                                                                       | The terminal result.                                                                                                                                                                                                                                                                                |
| The worker ran as Quality, never Fast.                                                                                                                                                                                                            | The retained profile selection.                                                                                                                                                                                                                                                                     |
| The worker's tier selection meets the correction's tier floor, and no tier move is needed.                                                                                                                                                        | `model-tiers` rules with the retained selection.                                                                                                                                                                                                                                                    |
| The worker's owned paths contain no changes the run cannot attribute.                                                                                                                                                                             | The diff-baseline render the site already takes after the worker's phase (its retained `currentTree`), and one unscoped delta since that tree, taken at a single quiet point before any continuation of the pass. Every delta entry in the owner's paths must map to a named later step of the run. |
| The host reported no context exhaustion for the worker.                                                                                                                                                                                           | A host signal, or an `ABORT` that cites context.                                                                                                                                                                                                                                                    |

**Message.** Before sending, revalidate the execution receipt (`worktree-integration`). The
continuation message carries the correction items with their anchors, the current failing evidence,
the owned paths changed since the worker's last turn, the site's mandatory correction-handoff
additions verbatim (such as `refactor`'s Phase 2 baseline evidence and "change only structure"),
and, for an eligible progress shape, the new dispatch.

**Ordering.** All owner deltas come from that one unscoped delta render; no scoped render is written
to the run's `dir`, so later consumers keep the full path list and the delta render directly follows
its cumulative render. Owner continuations run in parallel only on disjoint owned paths. The fresh
spawn for unowned or cross-owner items starts only after every continuation of that pass has
returned, and after a fresh diff-baseline render.

**Failures.** A continuation the host refuses or cannot deliver (worker not addressable, handle
expired, tool error) goes at once to a fresh Quality spawn; it counts no extra round and starts no
retry escalation. A delivered continuation whose worker returns without a keyword follows the
existing resume-once and retry escalation of `completion-protocol`.

**Out of scope.** Corrections started by other workflows (`iterate`, `merge-gate`, `apply-review`)
run in another orchestrator, where the original worker cannot be addressed; they stay fresh Quality
spawns.

**Bookkeeping.** One correction round is one logical correction pass, however many dispatches it
uses (continuations plus at most one fresh spawn); it counts once toward the bound of "Goal-driven
completion control" and once in `qualityCorrectionRounds`. For model selection, a same-worker
correction is the same attempt: no `retry: true`, the selection is kept, and the terminal result
check covers its continued turns. For progress, it is a new dispatch with its own allowance of one
checkpoint, not a keyword-recovery resume. Continuation is an orchestrator action; the worker stays
a leaf executor, and progress never authorizes a resume.
