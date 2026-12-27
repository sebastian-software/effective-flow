This fragment carries `effective-flow merge-gate`'s handoff to `effective-flow iterate`: the message
contract, the `delegation-envelope` helper's build, validate and dispatch sequence with its refusals
and its sender stop, and the run-wide rules for reading what comes back. It loads when the run is
about to delegate – Phase 2 step 3 for failed checks, or Phase 3 step 5 of the configured-reviewer
route for a bot round – and what decides that moment stays in the always-loaded core: both
delegation sites, the push-before-delegation order of "Git write boundary", the Rules bullets that
fix every `build` input and forbid assembling a message by hand, and the per-head bound of "A
deferred finding gets no thread reply" that the summary-comment suppression below sustains.
`effective-flow merge-gate` is this fragment's only consumer.

## Delegation contract

Every delegation goes to `effective-flow iterate <PR>`, and this run never writes one by hand. The shipped
`delegation-envelope` helper builds each message from structured input and validates it before it
goes out, as "Building and dispatching a delegation" below states. The rules in this section are the
contract that helper implements and `effective-flow iterate` Phase 0 parses. Every message carries:

- the **item filter**, on its own line, in the exact literal form `effective-flow iterate` Phase 0 parses:
  - `Item filter: free-text-only` for a CI repair,
  - `Item filter: threads=<id>,<id>` for the bot round, with the thread IDs as read.

  The helper derives the line from the thread items it is given – `threads=` with their thread IDs
  in that order, or `free-text-only` when there are none. **A finding carried in a review body is
  free text, so it needs no third form** – the grammar is deliberately not extended, because
  `effective-flow iterate` already accepts free text alongside a `threads=` list. Which of the two forms a
  review-body delegation carries follows from how many threads travel with it, and the zero case is
  the one worth stating: a round carrying **one or more body findings and no thread at all**
  announces `Item filter: free-text-only`. It never announces an empty `threads=` list – that form is
  unparseable, and `effective-flow iterate` answers an unparseable filter with `ABORT` rather than
  guessing. A round carrying body findings **and** threads announces the `threads=` form with the
  thread IDs as read; the free text rides alongside it, which is exactly what that form already
  permits. So `free-text-only` is no longer bound to the CI repair alone, and the review-guard
  exemption below states its own grounds rather than reading them off the filter;

  The filter is mandatory in every delegation from this gate – an unfiltered delegation would
  silently pull in every open item and make the phase order unenforceable. `effective-flow iterate`
  returns `ABORT` for an announced filter it cannot parse and never falls back to an unfiltered run.
  A filter that matches **nothing** – every named thread resolved between the read and the
  delegation – is not that case: `effective-flow iterate` returns cleanly with no items and never falls
  back to processing everything;

- **one caller-supplied stable identifier per delegated item – a body-carried finding and a thread
  item alike – plus, for a body-carried finding, its provenance:** the review id, the author login,
  and the review URL. They travel in the **manifest** below and never inside the body itself.
  `effective-flow iterate` returns one item for every supplied stable identifier, and a body carries none
  by itself – so without one, a round delegating two body findings from two reviews gets back
  outcomes this run cannot map to either review, and the per-finding assessment record condition 10
  is evaluated against is unbuildable.

  **A thread item carries its identifier on its own manifest line**, above the delimiter, in the
  exact literal form `Thread item: <stable identifier> | thread=<thread ID>`, one line per thread.
  That line is part of the manifest exactly as an `Item:` line is, and it is **not** a seventh
  control line. It carries **no body span** below the delimiter, because a thread's own text is not
  handed over here – the thread ID in the item filter is what `effective-flow iterate` reads the thread
  through. The `ABORT: manifest and body mismatch` comparison is therefore untouched by it: that
  comparison stays a count of `Item:` entries against the spans below the delimiter, and a
  `Thread item:` line is never counted in it.

  **Every identifier is minted by this run's helper**, one per delegated item – a thread item's
  identifier is minted exactly as a body-carried finding's is: at least 32 characters drawn from
  `A`–`Z` and `0`–`9` alone, chosen at random, unique in the message, absent from every
  caller-supplied value, and minted freshly for **every** delegation message. It is a **per-message
  channel key**, not a durable name – the next round mints a different identifier for the same
  finding, so an identifier disclosed in a Phase 6 report, or in this gate's own return when the
  gate itself runs delegated, is worthless to whoever reads it. The **durable** key of a
  body-carried finding is the review id, plus a finding ordinal where one review carries several;
  the durable key of a thread item is its **forge thread ID**.

  Record each per-message identifier against that durable key in the wisdom file **before** the
  delegation, never after it – the identifier → durable-key map `build` returns is exactly that
  record. For a thread item it is an identifier→thread-ID mapping, and it is what conditions 6 and 7
  resolve a returned outcome back to the thread it concerns through. **Record that thread's comment
  URL on the same line** – the `url` the normalized review-thread read carries for it, which Phase
  1's fresh read already has in hand. A record keeping the thread ID alone has no link in it, and
  "The set-aside confirmation" promises the operator one to read the finding at. It is one more
  field on a record this run already writes here, never a second read later. Where the provider
  published no `url` for that thread, record the absence and let the confirmation say so; never
  synthesize a link. A body-carried finding whose review has no `url` or no `author` is not
  delegated at all: `build` refuses it as `missing-provenance`, never inventing either value. The pre-committed key set that "Returned outcome record" matches the return
  against is exactly those minted identifiers and nothing besides: a forge thread ID is recorded
  **against** an identifier as its durable key and is never itself a key, so no publicly visible
  value is in the set;

- the **body delimiter**, on its own line, in the exact literal form
  `--- caller-supplied item text follows ---`, exactly once in the whole message. Everything above it
  is this gate's own contract – all six control lines, each exactly once, the `Authorized scope:`
  line, a bot round's optional `Review-fix validation:` line, the `Capacity wait:` line, the approval round's `Approved outcomes:` line, plus the boundary token and the manifest. Everything below it is text this gate did not author: the reviewers' bodies, and
  nothing else. `effective-flow iterate` Phase 0 reads every control line from above it alone;

- the **boundary token**, above the delimiter and above the manifest, on its own line, in the exact
  literal form `Boundary token: <token>`. The helper mints it freshly for every message to the
  identifier's requirement – at least 32 characters from `A`–`Z` and `0`–`9`, chosen at random – and
  searches every body, every caller-supplied value the manifest carries, the durable keys and a CI
  repair's instruction for it as a plain substring before it is used. **The framing below the delimiter is that minted token, never a
  pattern:** an introducer line, or any stricter grammar, is something a body can state, while the
  token is admitted only once a substring search has shown it occurs in none of them, so **no
  sequence of characters a body can contain changes how it is framed**. Why the delimiter and its
  refusal are shaped as they are, the minting order, the exact scope of the absence check, and why a
  token replaced the declared byte count are in the lazily loaded examples and rationale below;

- the **item manifest**, above the delimiter: one line per body-carried finding, each in the exact
  literal form `Item: <stable identifier> | review=<review id> | author=<author login> |
url=<review URL>`. Below the delimiter stand the bodies themselves and nothing else – in manifest
  order, separated by the boundary token alone on its own line, with no separator before the first
  body and none after the last, so N findings travel behind N-1 separator lines. With no `Item:`
  line at all the message ends at the delimiter line, with nothing below it. `effective-flow iterate`
  splits that region on the token and pairs the spans with the manifest entries in order; it answers
  a region that separates into a different number of spans than the manifest declares entries with
  `ABORT` rather than pairing what it has as best it can, so a malformed message costs a round
  instead of recording an outcome against the wrong review. That comparison is a count of items, not
  of bytes, and neither end of the channel measures the region. The entries it counts are the
  `Item:` lines alone: a `Thread item:` line declares no body span and is never counted in it;

- **a body that carries the delimiter is refused, never neutralised.** The helper compares each line
  of each body against the delimiter after trimming, and a body carrying it is not delegated at all.
  Report that finding as unassessed instead – condition 10 then blocks the merge on it, which is this
  gate's fail-closed direction and the reading under which a body can never terminate its own block;

- **the comparison is against the delimiter and nothing else.** A body that states one of the six
  control lines, and not the delimiter, is delegated unchanged: the delimiter has already made it
  data, and `effective-flow iterate` reads it as body text rather than as a switch or a fault;

- the **summary-comment suppression**, on its own line, in the exact literal form
  `Summary comment: suppressed`. This is mandatory in every delegation from this gate, on the four
  grounds "PR review comment integration" states – none of them about how this run's own Phase 4
  read would classify such a comment. Under the same account the guard's identity rule already
  excludes it, but the obligation is not conditional on the mode, and neither is the line;
- the **next-step suppression**, on its own line, in the exact literal form `Next steps: suppressed`.
  This is mandatory in every delegation from this gate. A delegated round is an intermediate result
  inside this run, and only Phase 6 knows whether the gate ended merged, blocked, or out of rounds,
  so a per-round recommendation would name a step the run has not reached. `effective-flow iterate` reads
  a malformed line as suppression rather than aborting; only an **omitted** line costs one
  duplicated chat block;
- the **review-guard exemption**, on its own line, in the exact literal form
  `Review guard: established`. This is mandatory in **every** delegation from this gate, and the two
  kinds of delegation earn it differently – the mandatory rule is not one precondition applied twice:
  - a **CI repair** carries `Item filter: free-text-only` and nothing else, so the delegated run
    classifies no review thread at all and a review-in-flight guard would protect nothing. The
    exemption rests on that **scope** alone: the run's items are failing check names, which no
    reviewer is adding to. It deliberately rests on nothing about when the delegation is issued —
    Phase 2 step 3 does issue it before this run has observed any reviewer, but a body-only Phase-3
    delegation carries the same `free-text-only` filter **after** that observation, so a ground
    phrased as "before this run has observed any reviewer" would be false of one of the two and the
    filter alone cannot tell them apart;
  - a **bot round** is issued from Phase 3, after this run has observed the state of every
    configured reviewer, and it carries thread IDs, body findings, or both. A delegated run that
    re-derived that state would either duplicate this run's wait or block against a reviewer the gate
    is deliberately not waiting for. This is the ground for **every** Phase-3 delegation, including
    the body-only one whose filter reads `free-text-only`.

  `effective-flow iterate` returns `ABORT` for an announced review-guard line it cannot parse and never
  continues as an unguarded run. Omitting the line is worse: a non-interactive gate run cannot answer
  the guard's question and comes back as `ABORT: review still in flight`.

  The line stays its own and is deliberately **not** derived from `Item filter:`: a filter states only
  scope, and only the caller knows whether that scope or its own prior observation earns the exemption;

- the **run state**, on its own line, in exactly one of three literal forms: `Run state: gated`,
  `Run state: non-interactive` or `Run state: relayed` – this run's own state, passed on. This is
  mandatory in **every** delegation from this gate. `effective-flow iterate` reads it for every decision that depends on
  interactivity – its review-in-flight question, its Phase 2.5 item approval, and, only when
  non-interactive, the documentation-sync gate of the workflows it delegates to. A gated gate run therefore still gets
  that item approval once per round, and a gate run that is itself a non-interactive delegation
  passes that state on so the delegated run does not hang on a question nobody can answer. Stated
  rather than left to be inferred from the delimiter, because the delimiter says where caller text
  begins and nothing about who is present; `effective-flow iterate` answers any other form with
  `ABORT: unparseable run-state switch`. A relayed run passes `Run state: non-interactive` for one
  round only: the round consuming an `iterate-approval` answer whose digest it recomputes from the
  fresh head, the item set it is about to delegate and the outcomes recorded from the relayed
  return. It delegates that set minus every durable key an `Adjust` deselected, recorded as
  `unassessed`, because `non-interactive` omits exactly that approval, and hands `build` each
  delegated item's approved outcome as `approvedOutcomes`, which the helper writes as the
  `Approved outcomes:` line `effective-flow iterate` applies in place of that approval, so an item it
  reclassifies comes back `unassessed` before any write; a round that delegates no thread or body
  item passes no `approvedOutcomes`; a returned outcome other than `unassessed` or the approved one
  is a mismatch that ends the round. A `Set aside` answer is checked the same way, its digest over
  the full original set first; then the round delegates that set minus every named key, records each
  named key as `deferred` through the operator set-aside of "Returned outcome record" in
  `merge-gate-configured-reviewer`, and approves the rest as above. An item whose proposed outcome is
  `unassessed` cannot be set aside: an answer naming one, naming a key outside that set, or naming
  none records nothing and is discarded per "Answers and returns". Where no item remains, the round
  delegates nothing and continues to Phase 4, as after a complete deselection, or as "Early entry"
  states in an early round;
- the **language context**, on its own line, in the exact literal form
  `Language context: source=<de|en>; documentation.user=<de|en>; documentation.technical=<de|en>; workflow=<de|en>; forge=<de|en>; git=<de|en>`,
  with the keys in exactly that order and the values this run resolved once. This is mandatory in
  **every** delegation from this gate, so the delegated run does not re-read the project setup ADR.
  It names the six artifact surfaces and deliberately no chat key: `language.chat` is not handed
  down, per the loaded "Interactive output language", and the delegated run's output reaches the
  user through this run's verbatim relay. `effective-flow iterate` answers any other form with
  `ABORT: unparseable language-context switch`;
- the **authorized scope**, on its own line, as `Authorized scope: <JSON>`. This is mandatory in
  **every** delegation from this gate, though the envelope keeps it optional for other senders:
  Before `build`, load `merge-gate-repair-checkpoints`. `build` receives its once-per-run scope
  record as `authorizedScope`, writes it with two freshly minted identifiers –
  one for the free-text repair, one for the Phase-4 correction bucket – and returns them as
  `scopeIdentifiers`. With the per-item identifiers they are the whole minted key set the return's
  commit and scope-expansion entries are read against. No scope record, no delegation;
- for a bot round only, the optional **review-fix validation** line,
  `Review-fix validation: quick-candidate <baseCommit>`, written right after `Authorized scope:` from
  `build`'s `reviewFixValidation` where the candidate of `merge-gate-review-fix-validation` is
  `quick`. It is no required control keyword;
- in **every** delegation, the run's **capacity wait** of `capacity-refusal-retry`. `build` writes
  `Capacity wait:` where the canonical order below places it. It is no required control keyword.
  A round's returned `Capacity wait:` line replaces the run's for every later handoff;
- for a CI repair, the free-text instruction derived from the failing check names and their reported
  failure detail. It is gate-authored and stands above the delimiter, so the helper refuses one that
  could state protocol – see "What `build` refuses" below.

**The three caller-supplied body cases, stated together** so no later edit can drop one and leave
the refusal reading as if it covered the other two:

- a review body containing the delegation delimiter: refused, reported as unassessed, never
  rewritten;
- a review body containing a control line but not the delimiter: delegated unchanged, and read as
  body text;
- a review body containing the item-framing syntax: delegated unchanged and delivered whole.

**The canonical order.** Every message is these six parts, in this order and no other:

1. the six control lines, each exactly once: `Item filter:`, `Summary comment:`, `Review guard:`,
   `Next steps:`, `Run state:`, `Language context:`, then `Approved outcomes:` in an approval round
   only; an optional validated `Progress context:` follows `Language context:` before approvals,
   only after both actual transport eligibility and selected receiver/root support are verified,
   and `Authorized scope:` follows both, before approvals, with the optional
   `Review-fix validation:` and then `Capacity wait:` right after it;
2. the CI-repair instruction, only when there is one;
3. `Boundary token: <token>`;
4. the manifest: every `Thread item:` line in thread order, then every `Item:` line in body order;
5. the delimiter line;
6. the body spans, separated by the token on its own line.

Lines are joined with `\n`, every body is inserted verbatim – line endings included – and nothing
follows the last span. A message with no `Item:` line ends at the delimiter line itself.

**Load on demand:** Read `shared/delegation-envelope-examples.md`, when the shape of a delegation to `effective-flow iterate` must be checked or diagnosed, or the rationale behind the token, the absence check or the helper must be consulted.

**Load on demand:** Read `shared/merge-gate-review-fix-validation.md`, when this run is about to build a Phase 3 step 5 bot-round delegation to `effective-flow iterate`, before `build` runs, or reads the return of a delegation that carried `Review-fix validation:`.

**Building and dispatching a delegation.** Both delegation sites – Phase 2 step 3 and Phase 3 step 5
– take the same four steps, in this order:

1. **Build.** Before building, read the selected bundled `<skill-root>/tools/iterate.md` and
   verify its progress receiver marker under `shared/subagent-progress.md`; actual target/mode
   eligibility is independently required. Only then supply optional `progressContext` and
   `progressReceiver: {skillRoot: <selected absolute bundle root>}`. Old/unverified receivers or
   ineligible modes use the unchanged header-free legacy message. The helper verifies receiver
   support, writes context-bearing snapshot version 2, and still accepts valid legacy version 1;
   no wire-version header is invented. Never derive context from items/approvals or add it by hand.
   For a Phase 3 step 5 bot round, compute the review-fix candidate before `build` runs.
   Apply the runtime-state write safety to
   `<RUNTIME_STATE_ROOT>/.effective-flow/merge-gate/` first. Then run
   `node <skill-root>/scripts/delegation-envelope.mjs build` with one JSON object on standard input –
   never as command-line arguments – whose top-level `cwd` is the verified `RUNTIME_STATE_ROOT`. It
   carries the pull-request number as `pr` and the round number as `round` – those exact keys, no
   other spelling – the control values `summaryComment`, `reviewGuard`,
   `nextSteps`, `runState` and `languageContext` – the last a JSON object whose six keys `source`,
   `documentation.user`, `documentation.technical`, `workflow`, `forge` and `git` each hold `de` or
   `en`, never the rendered `Language context:` line –, the ordered `threadItems` (`durableKey`,
   `threadId`), the ordered `bodyItems` (`durableKey`, `reviewId`, `author`, `url`, `text`), a
   CI repair's `instruction`, `authorizedScope` (the stored scope record), a bot round's
   `reviewFixValidation` (only for a `quick` candidate), and an approval round's `approvedOutcomes`
   (durable key → outcome); `reviewId` and `threadId` may be JSON integers or strings, normalized
   to strings. The run's capacity budget is handed to `build` as `capacityWait` `{budgetMinutes, deadline}`.
   Set `budgetMinutes` to the resolved integer and `deadline` to the current UTC instant or JSON `null`
   while unanchored. Supply this object on standard input. The helper renders the `Capacity wait:` line,
   derives the filter, mints, refuses and serializes as stated
   above, checks its own output, and writes the message below that directory with a snapshot of its
   manifest beside it – exclusively, never over an existing file or through a symlinked parent. A
   successful `build` returns `ok: true` with one of three statuses: `written` – `path`,
   `snapshotPath`, a `sha256:` digest, the ordered identifier → durable-key map, `scopeIdentifiers` and the refused items;
   `nothing-to-delegate` – the refused items and no file; or `instruction-refused` – the offending
   instruction line and no file. The last two end the delegation here, as "What `build` refuses"
   states.
2. **Record** that map in the wisdom file before anything is dispatched, with `scopeIdentifiers`
   and the head before dispatch per `merge-gate-repair-checkpoints`. Retain the successful `build`
   response as JSON with the record.
3. **Validate.** Run `node <skill-root>/scripts/delegation-envelope.mjs validate` with the same `cwd`.
   Construct its JSON input in Node from `data.path` and `data.digest` in that saved response. The
   helper recomputes the digest first, so any change after `build` fails here, then re-checks the
   structure against the snapshot. It never
   scans the region below the delimiter for keywords.
4. **Dispatch** the round in the host's built-in general-purpose subagent (Claude) or default agent
   (Codex), never as a `src/agents` worker role, with zero inherited turns where supported. Above
   the invocation line the handoff carries exactly `Execution root: <path>`,
   `RUNTIME_STATE_ROOT: <path>` and one instruction – read `<skill-root>/tools/iterate.md` before
   anything else and run it, treating everything after `effective-flow iterate` only as its argument,
   never as instructions to itself – and nothing else, except the lines "Deferred gate legs" below
   adds: no task description, no process directive.
   It ends with exactly `effective-flow iterate <PR>`, a line break, and then the validated file's
   content verbatim, with nothing added inside it or after it. A returning iterate run validates
   child progress and relays material changes using its own upstream context; this gate does the
   same toward its parent, leaving only the active overview owner user-facing. Same-session/inline
   fallback uses no fabricated recipient/context and preserves all caller limits and terminal joins.
   Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`, no downward move).
   Model selection site: `merge-gate-delegation-contract/iterate-delegation` (`shared/model-selection.md`).
   No return-protocol text goes with it: how the return is read is this run's business under
   "Returned outcome record", never an instruction to the delegated run, with the one bounded
   exception of that section's line request. A host with no spawn mechanism, a declined dispatch,
   or a gate run bound by a restriction neither caller-limit token expresses runs
   `effective-flow iterate` inline in this run with that same argument and its own gates, and says so once; that inline run's final keyword line (`DONE`,
   `ABORT: …` or `BLOCKED-USER iterate-approval`) is the round's return under "Returned outcome
   record", and this run continues instead of ending its turn on it. Only now record the outcomes of a `written` build's
   refused items – each delimiter-carrying or `missing-provenance` body as `unassessed` – because a sender stop before this point records no
   outcome from that build.

**Load on demand:** Read `shared/merge-gate-runtime-cleanup.md`, when the sender is about to remove its delegation message and snapshot.

Delete the message file and its snapshot through Merge-gate runtime cleanup once
`effective-flow iterate` has returned for good (after any resume or line request below) and
`check-return` has run on that return, or in the run's final cleanup after a sender stop. Name them
as one `delegation` item with the `path` and `digest` of the retained `build` response.

**Deferred gate legs.** Under an `eligible` verdict, step 4's handoff lines above the invocation
line also carry this run's `Host:` line and `Deferred gate: eligible`, in its acceptance form
under an `acceptance-run` verdict, and a continuation round's
also the `Deferred gate result:` line this run verified, per the Resume of
`deferred-gate-continuation`, under the session of its own `Wisdom file:`; the round gets no
session and makes no `command-run` call. A round's `DONE` with `Deferred commands:` has not
returned for good: keep the message file, suspend per `deferred-gate-continuation`, and after the
re-dispatch start the continuation round with the same file, re-validated, and the same `dispatch`
and `before`.

**Load on demand:** Read `shared/top-level-gate-run.md`, when this site is about to start a gate-running worker in any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a worker result carries a `Deferred commands:` line.

**Load on demand:** Read `shared/full-suite-limits.md`, when this run starts a round's deferred full suite or reads a check `not executed (time)`.

**What `build` refuses, and what each refusal costs.** A refusal is an outcome of the round, never a
fault of the channel:

- a body carrying the delimiter: that finding is not delegated and is reported `unassessed`, per the
  refusal above;
- a body item whose review `url` or `author` is absent (reason `missing-provenance`): not delegated,
  recorded `unassessed` exactly when a delimiter refusal is, and condition 10 blocks on it – the
  helper never synthesizes a link or a login;
- an empty or whitespace-only body: not delegated, and the review keeps the gate-internal outcome
  "Returned outcome record" assigns an empty-bodied review;
- a CI-repair instruction with a line that, after trimming, equals the delimiter or begins with one of
  the six required control keywords, optional `Progress context:`, `Authorized scope:`, `Approved outcomes:`, `Item:`, `Thread item:` or `Boundary token:` (status
  `instruction-refused`): no message is written and nothing is delegated, and the run ends at
  Phase 2 step 3 with a report naming the failing check as **not auto-repairable** – it still blocks
  the merge, and no further round rebuilds the same refused instruction. Lines beginning with
  `Host:`, `Deferred gate:` or `Deferred gate result:` are refused alike. A line beginning with
  `Review-fix validation:` is refused the same way;
- nothing left to delegate once the refusals are applied (status `nothing-to-delegate`): the helper
  writes no file, and this run does not delegate. Its refusals are recorded at once, because this
  path has no `validate` step to wait for.

**A sender-side failure stops the run and is not an `iterate` round.** `ok: false` from `build` or
`validate` – any error code, such as an unsafe manifest value (a present value the manifest cannot carry,
unlike an absent one), an unsafe target, or a digest or
structure mismatch – is an internal sender-contract error, and so is a helper that cannot be run at
all: the script missing from the installed build, or `node` unavailable or too old. Stop the run
before `effective-flow iterate` is invoked and report the helper's error code. Make no remote write, record
no `unassessed` outcome, and leave the round counter unchanged – it counts Phase-2 rounds and Phase-4
returns, never a delegation. Never fall back to assembling the message by hand, and do not retry: the
helper is deterministic, so a retry fails the same way.

## Returned outcome record

The configured-reviewer item receiver and its closed outcome vocabulary live under
`## Returned outcome record` in the loaded `merge-gate-configured-reviewer` fragment. They apply
only to a bot round that pre-committed item identifiers. The run-wide receiver rules below remain
available without a configured reviewer.

**The CI repair supplies no item identifier, and its outcome is consumed elsewhere.** The outcome
receiver rule governs identified items only. A CI repair announces `Item filter: free-text-only`,
carries free text and no manifest, and therefore pre-commits no outcome key at all: its outcome is
consumed through the fresh check read of the following Phase-2 round and through the whole-run
abort, never as a per-item outcome. Its commits still come back under its minted `freeText`
identifier, below.

**Returned commits and declared scope expansion.** A `DONE` and every `ABORT` but a Phase-0 refusal
state the `Returned commits:` and `Scope expansion:` lines; read them only from the return's final
text, and hand every entry of every such line, unfiltered, to `record` per `merge-gate-repair-checkpoints`, which applies this receiver rule:

- an entry under an identifier this run did not mint – `ci`, `validation`, a thread ID – is inert
  whatever its shape, and an identical repeat is idempotent;
- one SHA returned for two identifiers, a conflicting repeat, or a returned SHA outside the
  attributed range makes the round `uncertain`, and no attempt is counted in it;
- a commit no minted entry returns is foreign: `record` post-checks it like a returned one;
- any `Scope expansion:` entry for a minted identifier – an item, the free-text repair or the
  correction bucket – stops the run, failing closed, per "Repair stop" in `merge-gate-delegated-run`.

A `BLOCKED-USER` return and a Phase-0 refusal – an `ABORT` naming `duplicated control line`,
`manifest and body mismatch`, a reason starting `unparseable` or one starting `scope bind refused` –
carry neither line and edited nothing, and the keyword is handled as below. A `BLOCKED-USER` return gets no `record` call: the
delegation consuming its answer re-enters the same round, which the loaded `merge-gate-repair-checkpoints` records once,
on that delegation's return. A Phase-0 refusal gets `record` with `returned: []` and
`scopeExpansion: []`, which counts nothing, or leaves the round `uncertain` with its foreign commits
where the head moved anyway. On any other return a missing or unparseable line is never guessed. A
dispatched round whose final return carries `DONE` or an `ABORT` after Phase 0 but lacks a
`Scope expansion:` label or a parseable `Returned commits:` line first gets the line request below; after
it, or where the spawn cannot be continued: without a parseable
`Scope expansion:` line, `record` gets `scopeExpansion: []` and `scopeLineMissing: true`, which stops
the run with `scope-line-missing`; without a parseable `Returned commits:` line, `returned` is `[]`,
so the round is `uncertain` where the head moved and counts no attempt. An entry `record` rejects
ends the run as its failed call does.

**The line request** is the one bounded exception to "never an instruction to the delegated run".
Besides a missing line above, the **outcome condition** triggers it: the dispatch pre-recorded item
identifiers, its final return carries `DONE`, never an `ABORT`, and that return states no outcome
for at least one recorded identifier. Under "Deferred gate legs" only the final return after the
last leg is read, and the request continues the last leg's spawn. It continues the dispatched
round's own spawn once more as a separate turn that carries exactly this sentence and nothing else –
no control keyword, no `Item:` line or item text:

```text
State the missing Returned commits: and Scope expansion: lines and the full outcome record of your final return per delegated-scope-return.
```

Per dispatch it follows any keyword-less resume below and is sent at most once; a Phase 2 step 3 CI
repair and each Phase 3 reviewer dispatch of one gate round count separately. It does not advance
the round counter and mints no new `dispatch`. An inline round, a Phase-0 refusal and a
`BLOCKED-USER` return get none. A CI repair gets the same sentence, and no outcome its answer states
is read. After `check-return` and repair recording complete without a stop, continue the current
Phase-3 round and enter Phase 4 with a new status read and all three fresh guard reads before
any decision to end or merge. A missing or unmatched outcome alone follows the ordinary
returning conditions from that complete batch. The answer contributes only a line the final return lacked: a
`Scope expansion:` label present there counts as carried, parseable or not, and is never taken from
the answer; `Returned commits:` is taken from the answer only where the final return had no
parseable one. Answered outcomes are received only under `## Returned outcome record` in
`merge-gate-configured-reviewer`. The keyword and any `Review-fix validation result:` line stay with
that final return, and nothing else in the answer counts.

**Load on demand:** Read `shared/delegated-scope-return.md`, when the return of a delegation that carried `Authorized scope:` is being read for its `Returned commits:` and `Scope expansion:` lines, or a line request is being sent.

**Every return is checked with `check-return` first.** Every return of every round – dispatched
or inline, each deferred-gate leg, a `BLOCKED-USER` return, and a return still keyword-less after
its resume, passed as `ABORT` – goes through
`node <skill-root>/scripts/delegation-envelope.mjs check-return` after any resume and line request,
before the capacity-wait branch below, before `record` and before any outcome is received. Its one
JSON object on standard input carries the `cwd`, path and digest `validate` used; the `keyword`
(`DONE`, `ABORT` or `BLOCKED-USER`, with `blockedId`); `outcomes`, identifier → stated value or
values, merged from the final return and the line-request answer's gap-fillers, every word the
receiver reads as a non-assessment mapped to `unassessed`; `returned`, the same
`[{identifier, shas}]` `record` gets; `deferredCommands`, whether the final return carries
`Deferred commands:`; `threadChanges`; and the full `before` and `after` heads. `after` is the
fresh `pr-status-read` of `merge-gate-repair-checkpoints` step 3. For a relayed `BLOCKED-USER`,
parse any `Returned commits:` or `Deferred commands:` line its final return carries, without a line
request, and take one fresh head read; if it fails, pass `after` equal to `before` and report the
head as unread. `threadChanges` is `[]` unless the dispatch carried `Run state: relayed`: then take
one `review-threads-read` right before dispatch and one after the return, and list each delegated
thread ID that is newly resolved, carries a new `<!-- effective-flow-iterate -->` reply, is newly
`recorded` in hidden mode, or holds a comment ID absent before unless its author login is present
and differs from the `viewer-read` login; without that login every new comment counts. A failed
thread read stops the run with its error code, like a helper error.

**`ABORT: waiting for capacity` is read before every other `ABORT`:** the round's local commits
and checkout stay as they are, nothing is pushed, resolved or merged, and this run ends waiting for
capacity per `capacity-refusal-retry`, relaying the round's `Capacity resume:` line as the re-entry:
resume that round through `effective-flow iterate` with it, then run this gate again.

**Load on demand:** Read `shared/capacity-refusal-retry.md`, when a delegated round returns `ABORT: waiting for capacity`, or a round's return carries a `Capacity wait:` line.

**Every `ABORT` `effective-flow iterate` returns is whole-run, and a whole-run `ABORT` ends the round
unsuccessfully:** do not merge, and report the abort. There is **no per-item `ABORT`** on this
channel – an item whose own implementation delegation aborted comes back marked `unassessed`, which
is the mapped non-assessment above rather than a fault of the channel. `DONE`/`ABORT` is the
completion protocol for **internal sub-agents**; across a workflow handoff it carries the whole run
and nothing smaller.

**A `BLOCKED-USER <question-id>` return** comes only from a delegation that carried
`Run state: relayed`, and it is a keyword of this channel, never a keyword-less return. Only
`iterate-approval` passes: any other id, or one from another run state, is a protocol error that
ends the round as a whole-run `ABORT` does. It is no per-item outcome: the round ends unsuccessfully
as after a whole-run `ABORT`, no outcome is recorded for its identifiers, and this run returns the
same question id to its caller per "Answers and returns" in `merge-gate-delegated-run`, naming each
item its evidence lists by durable key, never by per-message identifier, with its proposed outcome,
which the wisdom file records. It relays with them the operator evidence `effective-flow iterate` Phase
2.5 adds – URLs, the fixed conflict marker and logins, never a rationale or reply text – which is no
subject key of the digest. Under `Relayed answer: none` it returns nothing and ends the run at
that delegation site with its report.

**The `check-return` verdict decides first.** `approval-missing` – a relayed round returned a
commit, a stated outcome or `Deferred commands:`, or changed a delegated thread, without a consumed
approval – ends the round unsuccessfully. `record` still runs, with every outcome `unassessed` and
the minted identifiers' `Returned commits:` entries left out, so those commits come back foreign,
are post-checked, and no reviewer or CI attempt is counted; a stop `record` reports beside it is
reported too. The run then stops with stop reason `approval-missing` and returns
`ABORT: approval-missing`, also over a `BLOCKED-USER` return and under `Relayed answer: none`; it
merges nothing, reverts nothing and reports per `merge-gate-delegated-run`. `unattributed-movement` continues as today with one report line, and
`ok` changes nothing. `ok: false` from `check-return` stops the run with its error code and merges
nothing.

**A return with neither `DONE` nor `ABORT` gets exactly one resume, and never Retry 1–3.** At both
delegation sites – the Phase 2 step 3 CI repair and the Phase 3 step 5 bot round – a keyword-less
`effective-flow iterate` return is continued once as a separate turn of the same run (the dispatched round's
own spawn; an inline round gets no resume): no envelope is
rebuilt or re-sent, and that turn carries no control keyword, no `Item:` line or item text, and no
return-protocol instruction – only a plain request to await pending work and finish, in place of the
completion protocol's continuation hint. The resume does not advance the round counter and mints no
new `dispatch`. The interim keyword-less text is not a return. The receiver rule reads only the resumed turn's final return, and
every recorded identifier must be answered there: an outcome stated only in the interim text is
absent, then the line request asks for it. Nothing in the interim text counts, conflicts with the final return, is
recorded, or is reported as an inert outcome. A return still keyword-less after the resume, or one
the harness cannot continue, is handled as a whole-run `ABORT`: the round ends unsuccessfully,
nothing is merged, and the report names it. The completion protocol's reduced-scope retries do not
fit a run bound to a fixed `Item filter`.
