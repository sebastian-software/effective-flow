## Material change gate

An approved plan is consent to its stated intent, not to every change an implementation may find
useful. A **material change** is one the approved plan does not name: a change to an external
interface (CLI, API, configuration or data format, network endpoint), a new transfer of data to a
third party, or user-visible behavior beyond the stated outcome. Everything else within scope, a
test-strategy or internal design change included, is technical and continues.

**Worker line.** Every implementing handoff, the initial implementation and every Quality
correction, requires exactly one report line before the worker's `DONE`:
`Material change: none` or `Material change: <class>: <one sentence>`, with `<class>` one of
`interface`, `data-transfer` or `behavior`. Check it before accepting the phase: a missing or
malformed line fails the done protocol and is requested once more, and a second missing or
malformed line is a stop like a material change; a class line is a material change.

**Digest check.** Under `Autopilot run:` only, before the first implementer and before each later
implementing phase or correction, compare the carried digest, `data.intentApproval.digest` of the
literal `autopilot.mjs run-check` call, with the current `digest` of the literal
`plan-approval.mjs view` call `{cwd: <checkout holding the plan copy this run implements>, kind: "plan", artifactDir: <plan.dir>, file: <its repository-relative path>}`,
plus `hiddenMode: true` in hidden mode. It reads no forge. A different digest is a material change
that needs a renewed approval. `intentApproval: null` stops before the first implementer: record
an `intent-not-approved` blocker with `blocker-record`, its summary saying the run carries no entry
approval. When `run-check` returned `data.conceptRun`, `data.observerApproval` takes the place of
`intentApproval` in both rules, which is always null there. Without `Autopilot run:` nothing is
compared.

**Stop.** A material change stops before the change is accepted or carried further. Under scored
decision mode record a `material-change` blocker with `blocker-record`, its summary naming the
class and sentence; the Automation caller then writes nothing to the forge. Interactively, stop and
report the class and sentence, so the user revises and re-approves the plan or narrows the
change. Either way the run's controlled stop keeps the work in its worktree. A concept run stops the
same way and never scores past it; `concept-run-rules` "Material change" says how the package goes on.
