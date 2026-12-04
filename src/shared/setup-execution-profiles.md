## Setup field-pilot block

This fragment is loaded only when Guided Step 5 opens advanced block 10 (`executionProfiles`), or
when a Targeted run (`setup-targeted-change`) touches `executionProfiles.fast.enabled`, holds a
_pilot action_, or asks a _pilot state question_. It owns the setup opt-in for
`executionProfiles.fast.enabled` and the two confirmed generation actions `begin-baseline` and
`resume`. The loaded configuration contract stays the reader and encoding of the key, and the
shipped pilot helper stays the sole owner of generation state. Nothing here selects an execution
profile, writes a workflow record, or adds a setup invocation: Profile, Express, and
`{{SKILL:setup}} hidden` never load it.

### The opt-in

Explain first. `executionProfiles.fast.enabled` admits this project to the Quality/Fast field pilot
of `{{SKILL:build}}`, `{{SKILL:refactor}}`, and `{{SKILL:fix}}`. Literal `true` permits the pilot lifecycle, but starts no baseline, activates
no generation, proves no native capability, and never selects Fast by itself; while a baseline or
active generation exists, it also lets `{{SKILL:merge-gate}}` add anonymous period observations.
Missing or `false` is disabled; a malformed, ambiguous, or unreadable value is invalid; both run
every workflow as Quality. The key is a strict Boolean. Quality and Fast are provider-neutral
intents whose native mapping ships with the build, so no model or provider name is ever configured.
This installation is the `{{BUILD_TARGET}}` build. A native build selects Fast through its Fast
sidecars; a `portable` build through its rendered Fast tier line, and only on a harness family its
generation snapshot records as qualified.

Show the recorded value as the configuration contract classifies it: `enabled`, `disabled`, or
`invalid`. Preview an invalid value as `invalid – runs as Quality` and never repair it silently.
Pre-select `Keep`, also for a Targeted _ask_ with no requested value; otherwise, under Targeted,
pre-select the requested `Enable` or `Disable` instead and show the recorded value as "currently
recorded".

```ask
when: the user chose the advanced settings and block 10 is being asked, or a Targeted request touches executionProfiles.fast.enabled or implies the opt-in through a pilot action
header: Fast pilot
question: Should this project take part in the Quality/Fast field pilot of build, refactor, and fix?
options:
  - label: Keep
    description: Leave executionProfiles.fast.enabled exactly as recorded, including a missing row or an invalid value
  - label: Enable
    description: executionProfiles.fast.enabled = true — admits the pilot lifecycle; no baseline starts and nothing activates
  - label: Disable
    description: executionProfiles.fast.enabled = false — every workflow runs Quality; stored pilot evidence stays untouched
```

- `Enable` writes the literal `true`, `Disable` the literal `false`, and `Keep` writes nothing.
  Accept no other value, no free text, and no model or provider name; ask again on anything else.
  A Targeted request's text only chooses the pre-selection.
- The change goes through the Step 6 before/after list and confirmation like every other key. In
  hidden mode it is written to the local `<RUNTIME_STATE_ROOT>/.effective-flow/project-setup.md`
  like every other key and never to a tracked file.
- Whatever the answer, every stored generation, its suspension, and its evidence are preserved:
  disabling or keeping an invalid value needs no migration, deletes nothing, and starts no
  generation action.
- Profile and Express never ask this block and never add, change, or repair the row: an existing
  value, valid or invalid, is carried over byte-for-byte, exactly as Guided does when the user
  declines the advanced settings.

### Generation actions

Offer these actions only in this setup run. Guided offers them after Step 6 has finished without
stopping, in this order: these generation actions, then the allowlist step, then Step 7 (optional
decisions). Targeted offers them only at its pilot action step after its write
step, and only when all of these hold:

- the run is interactive;
- the request holds a _pilot action_, explicitly or through an `Enable` answer;
- the Targeted write step finished its write without stopping, or wrote nothing because the
  opt-in was answered `Keep`, because every other operation was refused, redirected, or a
  read-only question, or for another reason the Targeted "writes nothing" paragraph names;
- no operation of the run stopped, on any key;
- the fresh read of step 1, never the preview value, classifies the key as `enabled`.

A declined confirmation or a stopped run offers none. No action writes, rewrites, or removes
`executionProfiles.fast.enabled`, and none changes the configuration.

Invoke `node <skill-root>/scripts/pilot-measurement.mjs <operation>` with the operation as the sole
positional argument and exactly one JSON object with exactly the listed keys on standard input.
`runtimeStateRoot` is the verified `RUNTIME_STATE_ROOT` and `repositoryIdentity` the canonical
absolute physical Git common directory. Accept only the single JSON envelope on standard output
(`ok`, `operation`, and either `protocolDigest` plus `result` or `error`); never scrape standard
error or interpolate prose into a payload. Report every failure value-free: the operation and its
stable error code, never a payload value or rejected input. A sent action whose response failed,
was lost, or was malformed may still have completed its write, so the earlier proven state no
longer holds; nothing is claimed that the helper did not return.

1. Re-read `executionProfiles.fast.enabled` freshly through the configuration contract, then read
   the generation with `inventory` and exactly `runtimeStateRoot` and `repositoryIdentity`.
   `generationStatus=absent` is `none`; a present generation yields `generationId`,
   `generationState`, `protocolCurrent`, `inventoryDigest`, `suspensionDigest`, `incompleteCounts`,
   and `orphanTemporaries`; every inventory also returns `qualification` (the `installed` record
   and the generation's `snapshot`) and a `busyCause`. Report each harness family's installed
   outcome and host version. When `busyCause` names open reservations, report that they block
   activation until finalized: only the run that holds a record's capability can still finalize or
   reconcile it (`reconcile-record`), and `{{SKILL:cleanup}}` abandons an orphaned one after
   confirmation once its process is proven dead or its staleness beyond 24 hours is confirmed. When
   it names open observations, report that a `merge-gate` run, also one waiting across
   `SUSPENDED host-pr-watch` or `SUSPENDED deferred-gate` re-dispatches, holds a gate observation
   that blocks activation until that run finalizes it; `{{SKILL:cleanup}}` removes an orphaned one
   after confirmation once it is older than 24 hours and no wisdom file names it. `begin-review`
   then `discard-generation` with the pilot disabled, which loses the generation, stays the last
   resort. An ambiguous or failed inventory offers no action.
2. Offer at most the one action the proven state allows, and only with `configState=enabled`:

   | Proven generation state                                                   | Offered action   |
   | ------------------------------------------------------------------------- | ---------------- |
   | `none`                                                                    | `begin-baseline` |
   | `suspended` with `protocolCurrent: true` and healthy evidence             | `resume`         |
   | `baseline`, `active`, `review`, unhealthy or earlier-protocol `suspended` | none             |

   Evidence is healthy only when every `incompleteCounts` value is zero and no orphan temporary is
   listed. Setup never activates: a `baseline` generation is activated automatically by the next
   measured `{{SKILL:build}}`, `{{SKILL:refactor}}`, or `{{SKILL:fix}}` run once the preregistered sample is met, so
   report it as collecting its baseline. `review` is terminal under every configuration state,
   including disabled or invalid: report that the generation is under review and can never resume.
   An unhealthy `suspended` generation is reported as not resumable until its incomplete evidence
   is reconciled. `protocolCurrent: false` means an earlier protocol recorded the generation: report
   that it can never resume and that its only exit is offered by no workflow and must be run through
   the helper directly with the pilot disabled: `begin-review` then `discard-generation` from
   `suspended`, `discard-generation` alone from `review`. A disabled or invalid
   configuration offers no action and reports the stored state unchanged.

3. Each action has its own `ask` below. Send `confirmation: true` only after the user's explicit
   confirmation of that action in this same run. A refused, skipped, unanswered, or non-interactive
   ask sends nothing. Show the `Baseline` and `Resume` asks in full after their digests and
   disclosure, and never pre-select an option: the invocation text is never consent, so a Targeted
   request to start or resume the baseline selects this step and nothing more.

**`begin-baseline`.** Call `protocol` with `{}` and take `protocolVersion` from `result.version`
and `protocolDigest` from the envelope, which must equal `result.digest`; on a mismatch send
nothing. Before asking, display the exact digest and version and disclose: a Quality-only baseline
starts; later `build`, `refactor`, and `fix` runs store minimal local records below
`<RUNTIME_STATE_ROOT>/.effective-flow/model-tiering-pilot/`, holding bounded structured
measurements and no prompts, diffs, source, paths, commands or output, environment values, model
aliases, URLs, or personal, repository, branch, task, PR, or session identifiers; while a run is
open, its reservation also holds a reservation-salted digest of the owning session process (host
name, process id, and start time), a salt that also carries a salted host binding (host name,
kernel boot id, and process-namespace id) and salted digests of up to two ancestor processes (process
id and start time), and the reservation time, all removed when the record ends; an open merge-gate
observation keeps its random capability in a helper-owned file below
`<RUNTIME_STATE_ROOT>/.effective-flow/pilot-observation-handles/` until finalization reduces it to
its hash;
after activation, a Fast packet on a portable build has its own child transcript (Claude Code) or
rollout file (Codex) read locally for model, effort and host version only; on Claude Code the
helper finds it through `CLAUDE_CODE_SESSION_ID` and `CLAUDE_CONFIG_DIR` and may list project folder
names, never their contents, below the projects root;
nothing leaves this machine; a detailed trace needs separate current-run consent; no second confirmation follows,
because a later `{{SKILL:build}}`, `{{SKILL:refactor}}`, or `{{SKILL:fix}}` run activates the generation
automatically once the protocol's `aggregation.baselineEligiblePacketMinimum` eligible packets from
`aggregation.baselineRecordMinimum` completed baseline records, shown with their values, are met,
with no calendar window. Also disclose that the baseline snapshots the installed harness
qualification shown, so a harness qualified later needs a new generation; that one host's probe
qualifies a harness for every installation of this release; and that a provider gateway may map
the model aliases differently.

```ask
when: block 10 proved configState=enabled and generationState=none and showed the digest and disclosure
header: Baseline
question: Start the Quality-only pilot baseline under the protocol digest shown?
options:
  - label: Start
    description: Start the baseline; build, refactor, and fix keep running Quality and record the local minimal data disclosed above
  - label: Not now
    description: Start nothing; the opt-in stays as written
```

On `Start`, send exactly `runtimeStateRoot`, `repositoryIdentity`, `configState: "enabled"`,
`fastEnabled: true`, `protocolVersion`, `protocolDigest`, and `confirmation: true`. After any
failure, including a lost or malformed response, re-read the guarded, read-only `inventory` with
exactly `runtimeStateRoot` and `repositoryIdentity` before reporting the outcome, and report the
generation state it proves; never report the state as unchanged without that re-read, and an
ambiguous or failed re-read reports the state as unknown. Never re-send `begin-baseline` in the
same run.

**`resume`.** Offer it only while the guarded `inventory` proves `generationState=suspended`,
`protocolCurrent: true`, healthy evidence, and `configState=enabled`. Show the generation state and the exact
`inventoryDigest` and `suspensionDigest` it is bound to. Show no cause summary, because the
inventory exposes none, and offer no target: the helper restores only its stored `resumeTo`.

```ask
when: block 10 proved configState=enabled and a suspended current-protocol generation with healthy evidence and showed both digests
header: Resume
question: Clear the suspension bound to the digests shown and restore the stored prior state?
options:
  - label: Resume
    description: Clear this suspension; the helper restores the state it stored when suspending
  - label: Not now
    description: Keep the generation suspended; later runs stay on Quality
```

On `Resume`, send exactly `runtimeStateRoot`, `repositoryIdentity`, `generationId`,
`configState: "enabled"`, `expectedSuspensionDigest`, `expectedInventoryDigest`, and
`confirmation: true`. After any failure, read a fresh `inventory` before reporting any state, and
never retry with new digests without showing them and asking again.

Step 8 reports the classified opt-in value and whether it changed, the proven generation state,
and each offered action with its outcome (confirmed and done, declined, or the failed operation's
error code).
