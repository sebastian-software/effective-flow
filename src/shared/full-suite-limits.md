**Full-suite limits.** This fragment owns the constraints Effective Flow adds around a run of the
project's full test suite: where it may start, its timeout bound, the `not executed (time)` label
and its evidence, including the admission wait of every execution-environment run.
`effective-delivery` owns command discovery, safe execution and terminal result states; nothing
here is a second timeout protocol.

**Full-suite point.** A workflow's full-suite point is its one designated full validation of the
complete candidate, usually the first; later repairs re-check targeted. The one rerun below is a
full-suite point too. Every other round is not final: it validates targeted and never starts, defers
or queues for the full suite. Where the project instructions declare a targeted selector, a targeted
run uses it, by its declared invocation, over the changed paths, and records each path it reports
unsupported as `not covered (targeted)`, left to the full-suite point; with none declared, select
the affected tests yourself. Neither falls back to a whole-suite command. A dependency workflow's
per-group run over a closed-list manifest or lockfile change is that group's full-suite point and
uses no rerun slot. Under an effective `quick` of `candidate-validation` the point starts no local
suite: the first slot stays unused until a switch to `full`, and that is not condition (a) below.

**Rerun rule (orchestrator only).** A candidate gets at most one second full run. Only the owning
orchestrator decides it, never a validator, and only while its second slot is unused, with no
environment signature or host-tool timeout on the first full run, under:

- (a) the first full run is invalid because its validator was never reached or the workflow's
  persisted first-run record is missing. A missing record cannot itself prove the slot free, and an
  unknown launch does not prove the validator was never reached.
- (b) a path changed since the first full run's tree is on this closed list, and on nothing else:
  `.github/workflows/`, `.forgejo/workflows/`, `.gitea/workflows/`; `action.yml` or `action.yaml`
  anywhere; the root files of `MANIFEST_FILES` in `conflict-validation-core.mjs` (`package.json`,
  `Cargo.toml`, `go.mod`, `pyproject.toml`, `pytest.ini`, `setup.cfg`, `setup.py`, `tox.ini`,
  `GNUmakefile`, `makefile`, `Makefile`) plus `pnpm-workspace.yaml`; the root lockfiles
  `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock`;
  `conftest.py` anywhere; `*.config.{js,mjs,cjs,ts}`, `tsconfig*.json`, `build.mjs`.

Each workflow keeps its own slot record, reservation and resume mechanics.

**Timeout bound.** A full suite started as a host background command or through the top-level gate
uses the host's maximum background timeout, never below 4500 s. Where that maximum is lower, leave
such a launch unstarted, report it `not executed (time)` and leave the suite to CI evidence. A host
without a time limit on background commands meets the bound with no timeout stated; the sizing below
then uses 4500 s as the minimum timeout. A leaf
without a qualified top-level wait keeps its ordinary foreground limits, unless its handoff carries
`Long command: to its end` (`waiting`), which puts its suite under this bound; a focused selection may use
a shorter limit. The timeout counts from the call's start: it covers the execution environment's
admission-wait limit, that limit's documented overrun and the run time, summed over every link of a
chained command. Size the admission-wait limits to fit, never the timeout, and spend the rest of the
capacity-wait budget on `capacity-refusal-retry`. Set no environment-imposed run-time limit on a full
suite below the timeout minus that admission sizing.

**`not executed (time)`.** The label for a full suite or check that ended before a result existed:
an environment-reported termination reason `deadline`, a timeout of your own host tool, a harness
interruption before a confirmed result, started or not, or a launch left unstarted under the bound.
An environment-reported hang keeps its own handling, a confirmed project exit code, 124 included, is
a test result, and an expired admission wait is a capacity refusal; none of them is time. The label
only reports: it neither passes nor fails a check, goes to no implementer and changes no rule. The
cause keeps its handling: an environment deadline is the `wall-clock` signature, every other case a
host-tool timeout (`host-timeout` in a build-run receipt). Never rerun it with the same limit, extend
a timeout or replay a command whose start is unproven; the environment's own recovery instructions
decide inspection first. A full run it ended is invalid and blocks the second slot. The suite goes to
the workflow's existing environment continuation and CI evidence. In a concept run CI evidence
replaces no suite, here or under the bound: `concept-run-rules` "Long checks" decides, also for a
launch ended from outside.

**Evidence.** Record a full suite's durations as `admission wait <duration>; run time <duration>`,
the admission wait taken from the execution environment's own record of the run where it provides
one, else measured from the caller-recorded call start to the run start the execution environment
reports. Without either, record `run time <call duration>; admission wait unknown`, never an
estimate. Any other execution-environment run may add `admission wait <duration>` from the same
sources, else nothing. Forge-bound text carries durations only, never the names of other runs from
the environment's wait messages.
