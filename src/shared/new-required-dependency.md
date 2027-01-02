## New required dependencies

This check exists because a plan introduces a new tool only when the requirement cannot be met
without it and otherwise takes the smallest change that fits the project, so a plan that needs one
proves its necessity and weighs the dependency-free alternative.

**Trigger:** the current plan's approach makes a toolchain, runtime, CLI or external service newly
required to run an existing check, build, test, CI step or documented developer workflow, moving an
existing step to another language runtime included. A package triggers only when it brings such a
new runtime or system prerequisite. "New" is judged per check or command, against what that check
needed before the change. Out of scope: a package inside an ecosystem the check already uses, an
optional tool whose absence the check skips cleanly, a dependency that check already requires, and
a dependency of a new, separate workflow only. Without the trigger the plan carries no subsection
and the review raises no finding.

`effective-delivery` owns the necessity judgment; its reusable guidance is pending upstream. If it
is absent, record the four fields per triggering dependency and treat each as undecided until a
decision below is recorded.

### Handoff

Wherever the trigger applies, put the trigger, the four fields, the necessity rule and the decision
rule into the judgment scope, so the judge applies them even while the skill does not carry this
guidance. A judgment finding that names a newly required tool also triggers the check. Who checks
the trigger:

- `plan` and `plan-review`: the orchestrator, against the current plan, meaning its
  approach, every batch answer and the ladder re-judgment after answers, not only the requirement;
- Issue Buddy flat planning: the judgment leaf, against the bound plan, applying this fragment
  itself. It marks the finding `new required dependency (only dependency-free options)`, reports it
  with `decisionNeeded: true` and names only dependency-free options, or none.

The gap-step pointer (`plan` Phase 4) writes or completes the subsection.

### Subsection content

Under `### New required dependencies` (German `### Neue Pflichtabhängigkeiten`), record per
dependency:

- **Affected check:** the check or workflow, with its location (file, CI job or command);
- **Necessity:** what the dependency enables, and why the existing toolchain cannot do it;
- **Alternative:** the smallest dependency-free alternative, or why none exists;
- **Decision:** `Accepted (user, <date>)`, `Required by <cited binding constraint>`, or
  `Rejected → <dependency-free alternative>`; in a concept run also the two values of "Concept
  runs".

### Decision

Accepting a new required dependency is always an explicit user decision, offered in the
`planning-batch` round with the dependency-free alternative as an option. Rejection switches the
approach to the alternative; without a viable alternative the point stays blocking and names the
conflict, never resolved by assumption. "Decide later" or no answer leaves an
implementation-blocking open point with a re-entry note, regardless of severity; for this decision
that outcome takes precedence over the generic open-point outcome of `planning-batch` and
`plan-review` Phase 3. A newly required dependency that first surfaces in the ladder re-judgment
after batch answers opens the second `planning-batch` round like a new Critical finding; no third
round follows.

**Binding constraints:** a dependency that project instructions, an accepted ADR or a security or
compliance policy require counts as decided once the constraint is cited. One a binding constraint
forbids is never offered as acceptable: the plan cites the constraint and uses the alternative.

Unattended and scored runs never accept a new required dependency on their own (P-DEP). Scored
runs, native scored controls and Issue Buddy flat planning alike, offer only dependency-free
alternatives as choosable options; scoring may pick among them, and the plan records
`Rejected → <alternative>`. With no dependency-free alternative no scoring leaf starts, and the
item becomes a blocking open point that forces `Revision required`. Unscored unattended runs record
a blocking open point, with the dependency-free alternative as recommendation when one exists.

### Concept runs

Only when the run's `run-check` returned `data.conceptRun` (`concept-run-rules`), two more decision
values count as decided:

- `Named in the approved concept (<concept>, <section>)` for a dependency the run's fixed concept
  copy names;
- `Continued, needs the user's decision (<site>)`, with S-CRD as the site, for an unnamed one decided there.

For an unnamed dependency without a dependency-free alternative, `concept-run-rules` "Effects
outside the repository" and "Unclear consent" replace the outcome that "Decision" states. "Binding
constraints" keeps applying: a forbidden dependency is never offered.

### Review findings

One Scope finding, Important by default and always decision-requiring: a documented rationale
cannot close it, only a recorded decision or a cited binding constraint, so it always reaches the
batch or `plan-review` Phase 3. It covers a triggered plan without the subsection, a dependency
entry without a recorded decision, and a dependency the approach uses but the subsection omits. An
implemented plan under a retrospective review is exempt.

### Coexistence

- `standard-workflow-fit`: when an optional addition would itself make a tool newly required for
  an existing check, both questions are offered together as one decision in the same batch round.
  Left undecided, the fit exclusion wins: the addition is excluded, the dependency is not required
  and nothing blocks; P-FIT likewise takes precedence over P-DEP for such an item. The blocking
  outcome applies only to a dependency in the required approach. A dependency rejected here stays
  rejected, and the fit mapping uses the alternative.
- `dependency-version-policy`: this check decides at planning time whether a dependency is
  necessary; the policy keeps choosing its version at implementation time.

### Example

A docs check that needs only a shell would gain Node.js to parse build output. The plan names that
check and where it runs, states what Node.js enables there, and weighs parsing the output with the
shell tools the check already uses; unless the user accepts Node.js, it records
`Rejected → <shell-only parsing>`.
