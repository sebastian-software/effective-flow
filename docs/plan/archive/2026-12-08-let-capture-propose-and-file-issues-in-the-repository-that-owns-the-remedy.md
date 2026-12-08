# Let capture propose and file issues in the repository that owns the remedy

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #942

## Requirement

Today `effective-flow capture` creates issues only in the forge of the current checkout. That is
the configured remote tracker in standard mode, or the forge of `origin` in hidden mode. A finding
often belongs to another repository. One example: a `retro` run in a product repository recommends
a change to the Effective Flow skill itself or to a central `effective-*` skill. The user then has
to leave the workflow and file that issue by hand, without the preview, duplicate check,
reference check and disclosure safeguards of `capture`.

Goal (issue #942, refined with the user in this planning run):

- For each draft, the model infers which repository owns the remedy. When that owner is not the
  current target, `capture` proposes it and asks the user one question with three answers: create
  the issue there, name a different target, or do not create it. Nothing is ever retargeted
  without that answer.
- After confirmation, the draft runs through the existing pipeline against the chosen repository.
  That covers its labels, its duplicate inventory, a reference check at its base commit, a preview
  that names the target, the per-draft gate, and the separate disclosure confirmation. The draft
  uses the target repository's forge language.
- The reference check of a foreign repository reads it remotely through new read-only operations
  of the remote helper. No local clone is needed.
- The target's language and labels are derived from the target repository: its project-setup ADR,
  contributor documents and existing issues.
- Without a proposal, or when the user keeps the current target, behaviour is unchanged.

Workflow rationale: this adds new user-visible capability across the tool prose, the capture
runtime and the remote helper, so it is a Feature (`effective-flow build`).

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow, issue #942
**Original outcome:** `capture` can file a confirmed draft in the repository that owns the remedy,
with the same duplicate, label, reference, preview and disclosure safeguards it applies to the
current target; without confirmation, behaviour is unchanged.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** one feature change in `src/tools/capture.md`, `src/scripts/capture-core.mjs`
and the remote helper, plus tests and user and developer guides.
**Continuation decision:** none

## Architecture decisions

- **The target is a per-draft proposal, never derived authority.** The drafting leaf returns an
  owner proposal per draft, with the repository and its evidence. The proposal comes from session
  input and repository context, which may contain third-party text. So it only sets which question
  is asked. The write target always comes from the user's answer. After that it is only the
  `repository` of the sealed context named in the write set, and `apply` calls the forge with
  exactly that repository. The binding between context and write set is the safeguard:
  `contextFile`, `contextHash`, `runId` and `cwd`. This narrows the issue's "no target taken from session or issue text" safeguard to its
  intent, as the user decided: no target is used without explicit confirmation.
- **Only `apply` writes.** The target question is a decision gate before drafting is finalised. The
  per-draft Create/Revise/Skip gate and the disclosure gate stay unchanged and run after it, on the
  preview of the chosen target.
- **Two-stage foreign target: probe, then context.** Today every `context-read` mints a new run
  (`capture-core.mjs:387-397`, `:444`). Two new or extended inputs separate the stages:
  - **Probe.** A read-only `target-probe` operation (no run files) takes an explicit
    `repository` (`{host, owner, repository}`).
    - **Inputs are validated.** Owner and repository must match `[A-Za-z0-9_.-]+`, and `.` and
      `..` are rejected. This is checked in `capture-core` and again in the helper.
    - **The provider is derived locally.** A provider proposed by the leaf is never forwarded.
      `capture-core` derives it from local data only: `github` for `github.com` or for a host
      where `gh auth token --hostname <host>` succeeds (no network), and `forgejo` for a host in
      `tea logins list`. Only the exit status of `gh auth token` is used. Its stdout is discarded
      and never logged or placed in an envelope or error detail, and a test asserts that the stub's
      token string never appears. The helper's existing host classification
      (`remote-tracker-core.mjs:1460-1485`) is exported and reused rather than copied into
      `capture-core`. It passes `provider`, `teaLogins` and the Forgejo `login` explicitly to the
      helper. Any other host is skipped without a network call
      (`remote-tracker-core.mjs:1400-1430` otherwise fails with `AMBIGUOUS_HOST`).
    - **Metadata is checked.** The probe confirms that the repository exists, is not archived and
      has issues enabled. Otherwise it fails closed before the question.
    - **Base before language.** The probe reads `repository-base-read`, then
      `repository-forge-language-read` at that OID.
    - **Both visibilities are read.** It reads `repository-visibility-read` for the origin and the
      target. The origin comes from `repository-resolve(cwd)` and is also used for the
      same-repository check.

    It returns the resolved repository with its provider, viewer, `baseSha`, both visibilities and
    the derived language. It runs before the target question, so a declined proposal leaves no
    inventory behind and does not count toward the cap.

  - **Context.** After confirmation, `context-read` takes the existing `runId` and
    `target.repository`. It writes a further context file `context-<runId>-t<n>.json`, matched by
    the run-file naming pattern `OUTPUT` and the `runtimeFiles` cleanup scan
    (`capture-core.mjs:28-30`, `:719-733`), with that target's label and duplicate inventory. A
    second draft for the same normalized `{host, owner, repository}` reuses that context, and the
    core decides that: `context-read` with `runId` and an already known normalized repository
    returns the existing `context-<runId>-t<n>.json`, allocates no new slot and writes no new
    inventory. So the cap counts distinct repositories.

  The remote helper already accepts the explicit repository shape through `repositoryFromInput` /
  `resolveRepositoryInput` in `src/scripts/remote-tracker-core.mjs`. The change is in
  `capture-core`, not in the helper's target resolution. Each foreign context persists these
  fields, all part of the context hash:
  - `foreign: true`;
  - `origin`: the originating `repository-resolve(cwd)` result;
  - `originVisibility` and `targetVisibility`;
  - the origin run's `visibility` (`standard` or `hidden`);
  - the resolved target repository with its own provider. The origin's `target.provider`
    override is never copied (`capture-core.mjs:193-202` forwards it).
  - `baseSha` from the probe;
  - `{forgeLanguage, source}`, including a user override;
  - `viewer` (from `readViewer` at `context-read`) and `startedAt`, which `recoverCreate` and the
    hidden-mode viewer recheck at `apply` need.

  `build` and `apply` stay hash-bound to the context of the entry's target. `state.drafts[id]`
  also stores `contextFile` and `contextHash`. A revision whose context differs is rejected, even
  when the `baseSha` is equal, for example when the target is a fork of the origin. For a foreign
  context,
  `build` uses the stored `baseSha` and `forgeLanguage` and rejects a mismatching input `baseSha`
  or `language`. `build` previews carry `targetVisibility` and `originVisibility` from the sealed
  context. At most three confirmed foreign targets are allowed per run. A
  further proposal is reported, and that draft is offered only on the current target or as Skip.

- **Remote reference check through new read-only helper operations.** Two new operations are
  registered in `remote-tracker-core.mjs`, the GitHub and Forgejo cores, and
  `src/shared/remote-tracker-operations.md`:
  - `repository-base-read`: default branch and head commit OID of an explicit repository.
  - `repository-paths-check`: existence of a bounded list of repository paths at that OID, by
    forge API with no checkout. It answers from one recursive tree read at the OID (GitHub
    `git/trees?recursive=1`, Forgejo's tree API). Only when the tree result is truncated does it
    fall back to per-path contents reads, capped at 50 paths per call.
    For a foreign target, the `capture/reference-check` leaf is not used. `verified` may hold path
    tokens only. `build` checks them through `repository-paths-check` at the foreign `baseSha` and
    seals the per-path result into the write-set entry. `apply` relies on that sealed result and
    makes no second network check, because the content and `baseSha` are hash-bound. Sections and
    named symbols in a foreign repository cannot be verified without reading content, so they are
    rejected from Current state there and go to Open questions marked unverified. Line-range tokens
    (`path:12-20`) are rejected there as well, because `pathReference` strips the range
    (`capture-core.mjs:281-292`).
    `repository-paths-check` answers from the tree inside the helper and never returns it. A tree
    response over 8 MB, or one flagged truncated, falls back to per-path reads.
- **Forge language is derived inside the helper, and only a value is exposed.** A new read-only
  operation, `repository-forge-language-read`, resolves the target's forge language in this order:
  1. the target's project-setup ADR at the default path only,
     `docs/adr/effective-flow-project-setup.md`, at most 64 KiB, read remotely at `baseSha`. The
     narrow path is deliberate: the local resolver's marker and directory search is not mirrored
     remotely. The rows come from `parseConfigurationDocument`
     (`src/scripts/config-resolve-core.mjs`), and only `de`/`en` literals are accepted as values.
     The `language.forge` row wins; without it, the `language.project` row is used. A superseded
     ADR, more than one envelope, or an invalid value falls through to source 2.
  2. a declared language in `CONTRIBUTING.md`, `.github/CONTRIBUTING.md` or `AGENTS.md`, by a
     deterministic `de`/`en` signal. The first existing file is used, at most 64 KiB.
  3. the dominant language of the target's 30 most recent issue titles, by the same deterministic
     signal.
     It returns only `{value: "de" | "en" | null, source}`. No third-party prose enters the
     orchestrator context, which keeps the "Third-party text stays private" boundary. `null` falls
     back to `en`. The value and its source are shown with the target question, and an "other
     target" answer can also override the language. `src/shared/language-rules.md` gets one sentence:
     a confirmed foreign capture target uses this helper-derived value instead of the local
     `language.forge`. The helper operation row owns the precedence.
- **Labels and duplicates come from the target.** `context-read` against the foreign repository
  runs the existing `label-list` and duplicate inventory there. It keeps the `allowedLabel`
  filter, and `label-create` is never called. On GitHub, a viewer without triage rights on the
  target may lose the labels at creation. The existing `labelsDiffer` report covers that, and no
  write-permission preflight is added: public GitHub repositories accept issues from any account.
- **Origin identity does not leak into a foreign body.** For a foreign target, `build` blocks:
  - when the origin's visibility is `private` or `unknown`, or the run is in hidden mode (user
    decision), the originating repository's identity from the context's `origin`. A public origin
    in standard mode may be referenced, so an upstream issue can link back to the downstream one.
    The blocked forms are:
    `owner/repo`, `host/owner/repo`, `https://host/owner/repo`, `git@host:owner/repo`, each with
    or without a `.git` suffix. Matching is case-insensitive, and each form has a test. The same
    normalization, against the canonical name the probe returns, decides whether a proposal
    equals the current target, so a renamed repository's old slug still counts as the origin;
  - checkout and runtime paths;
  - unqualified short tracker references (`#123`, `GH-123`, `!45`), which would autolink to
    unrelated items in the target. Qualified `owner/repo#N` references to a repository other than
    the origin stay allowed, and a positive test covers that.
  - Current state references that do not verify at the foreign base.

  Under the same private, unknown or hidden condition, the bare origin owner name and repository
  name, matched case-insensitively on word boundaries, form a new lower-confidence scan class
  `origin-name` (user decision). Like `absolute-local-path`, it needs one explicit acknowledgement
  per finding at the gate and does not block.

  The path and short-reference blocks apply in standard and hidden mode. The disclosure gate reads `repository-visibility-read`
  for the foreign repository. In hidden mode, a foreign target gets only this origin-identity block
  and the viewer check (user decision), because hidden mode protects the originating repository.
  Today one predicate, `context.visibility === 'hidden'`, drives all hidden checks. It is split
  per check:
  - **Current target only:** the tool-name check in `assertUndisclosed`
    (`capture-core.mjs:297-302`) and the hidden label filter (`:309-321`).
  - **Foreign hidden targets too:** the checkout and runtime path block (`:303-306`), create-only
    entries, the fail-closed non-bot viewer check and the viewer recheck at `apply`.

- **Private origin to a public target is shown, not gated.** When the origin is `private` and the
  foreign target is `public` or `unknown`, the target question and every foreign preview show both
  visibilities side by side, as private → public or private → unknown (user decision). An origin
  whose visibility is `unknown` is shown the same way as a private one. That is display-only and
  errs toward showing. The separate disclosure confirmation still applies only to flagged drafts.
  The live `repository-visibility-read` at the disclosure gate wins over the sealed probe value.
  When the two differ, the more public one is shown, and `unknown` counts as public.
- **No-attribution applies to every target.** Capture's no-attribution rule applies
  unconditionally, whatever the target repository's own conventions are.
- **Skill source repositories come from shipped skill metadata (user decision).** A `retro`
  result usually names "the Effective Flow skill" as owner, not a repository slug.
  - **Single source.** `package.json` gains a `repository` field, the one source of truth.
    `build.mjs` writes it into the shipped skill metadata of every target as a `source-repository`
    entry: `https://github.com/sebastian-software/effective-flow`.
  - **Mapping.** At entry, the capture orchestrator reads that entry from the installed skill
    roots it can see locally. That covers Effective Flow itself and any central skill that ships
    the same entry. It passes the drafting leaf a map from skill name to repository. Leaves stay
    within their boundary of repository plus supplied input.
  - **Fallbacks.** A skill without the entry maps to nothing, and the leaf then needs a slug in
    the input. Adding the entry to the central `effective-*` skills is a follow-up issue in the
    sister repository, outside this plan.
- **Foreign drafts carry no guessed paths.** Leaves have no network (`capture.md:27-28`). For a
  foreign target, the drafting leaf omits Current state unless the input names concrete target
  paths. Claims about the target go to Open questions.

## Affected files

| File                                                                                                       | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`, `build.mjs`                                                                                | Add the `repository` field. Build it into the shipped skill metadata of all three targets as `source-repository`, with a build guard that fails when the field is missing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `test/` (build output test)                                                                                | Asserts that every target's shipped skill metadata carries `source-repository` equal to `package.json` `repository`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/shared/language-rules.md`                                                                             | One sentence: a confirmed foreign capture target uses the helper-derived forge language, owned by the `repository-forge-language-read` operation row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/tools/capture.md`                                                                                     | Amend "Forge only" so that the current target stays the default and a confirmed foreign forge target is allowed. Extend the drafting leaf output with `owner`. Add a "Target proposal" section with its `ask` block (Create there / Other target / Do not create) after drafting and before `build`. Name the foreign exception in step 2's `language.forge` sentence and in the drafting and `build` inputs (`capture.md:128-129`, `:146`, `:176`). Describe the per-target `context-read`, the remote reference check for foreign targets, and a target line in every foreign preview. Re-measure `contextBudget`.                                                                                                                                                                                              |
| `src/scripts/capture-core.mjs`                                                                             | Payload validation of `target.repository`, `runId`, the language override and the extended `build` input. New read-only `target-probe`. `context-read` accepts `runId` and `target.repository` and writes `context-<runId>-t<n>.json` with `origin`, `baseSha` and `forgeLanguage`. The run caps confirmed foreign targets at three. `build` switches path verification to `repository-paths-check` for a foreign context and adds the origin-identity block. `checkDraft` gets a foreign branch: at `apply` it consumes the sealed per-path result instead of `git cat-file`, and that result is part of the re-derivation comparison. `apply` writes only to `context.repository` of the sealed context named in the write set and refuses a changed or foreign context hash. `run-remove` covers all contexts. |
| `src/scripts/capture.mjs`                                                                                  | Add `target-probe` to `CAPTURE_OPERATIONS` only. All payload validation lives in `capture-core.mjs`, per the thin CLI/core pattern.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/scripts/remote-tracker-core.mjs`, `remote-tracker-github-core.mjs`, `remote-tracker-forgejo-core.mjs` | New read-only operations `repository-base-read`, `repository-paths-check` and `repository-forge-language-read`, each with bounded inputs, capability probing and `UNSUPPORTED_CAPABILITY` where a provider lacks the API.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/shared/remote-tracker-operations.md`                                                                  | Rows for the three new operations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `test/capture-contract.test.mjs`                                                                           | Prose invariants: the target question exists and precedes `build`; no write without confirmation; foreign preview names target and viewer; the origin identity is blocked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `test/capture-core.test.mjs`                                                                               | Runtime: per-target contexts, three-target cap, foreign path check via the helper stub, origin-identity block, `apply` target recheck, `run-remove` of all contexts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `test/remote-tracker*.test.mjs`                                                                            | The new operations on GitHub and Forgejo stubs: bounds, unsupported capability, language-signal precedence, no prose in the envelope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `docs/user-guide/tools-record.md`, `docs/user-guide/remote-tracker.md`                                     | Describe the target proposal and its safeguards.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `docs/developer-guide/architecture.md`                                                                     | "Capture runtime boundary": per-target contexts and the remote reference check.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Implementation details

### Approach

1. **Helper operations.** Add `repository-base-read`, `repository-paths-check` and
   `repository-forge-language-read` to the remote helper. Each takes an explicit `repository` and
   is a forge read and validates owner and repository with the same charset as `target-probe`.
   `repository-paths-check` accepts at most 50 normalized repository-relative paths. It rejects
   `..`, absolute paths, control characters, `?`, `#` and `%`, percent-encodes each path segment
   in a per-path request, and returns per-path `exists: true | false`. Every rejection has a test.
   `repository-forge-language-read` returns only the value and its source. Document them in
   `remote-tracker-operations.md` and cover both providers with tests.
2. **Capture runtime.**
   - Add `target-probe` as specified under "Two-stage foreign target". It writes no file.
   - Extend `context-read` with `runId`, `target.repository`, the probe's `baseSha` and an
     optional language override. After confirmation it runs the existing label and duplicate
     inventory against the target, and persists the foreign context fields listed above in
     `context-<runId>-t<n>.json`. Foreign contexts are capped at three distinct repositories.
   - Bind `build` and `apply` to the context file of the chosen target. For a foreign context,
     `build` takes `baseSha` from the context and runs path verification through
     `repository-paths-check`.
   - Add the origin-identity and short-reference block to the deterministic scan for foreign
     contexts.
3. **Drafting leaf output.** Add
   `owner: {kind: "current" | "foreign", repository?: "<host>/<owner>/<repo>", evidence}` to the
   `capture/draft` result. The leaf infers it from the input, the repository context and the
   supplied skill-to-repository map, for example a `retro` recommendation that names the
   Effective Flow skill or a central skill as owner. It may report `foreign` only with a concrete repository and evidence. Otherwise it
   reports `current`.
4. **Target proposal in `capture.md`.** The target decision runs for every draft before the single
   `capture/reference-check` leaf. That leaf then runs only over drafts whose final target is the
   current one, including drafts that fell back to it. For a draft whose owner is `foreign`, the
   order is strict: probe, then question, then `context-read`, then redraft, then `build`. Once
   the three-repository cap is reached, no probe runs, and the draft gets the current-target gate.
   - **Probe.** Call `target-probe` for the proposed repository. A skipped or failed probe is
     reported, and the draft falls back to the current-target gate without the foreign option.
   - **Question.** Ask once per draft, showing the proposed repository, the evidence, the derived
     forge language with its source, the authenticated viewer and the repository visibility.
   - **Context.** After "Create there" or a confirmed other repository, call `context-read` with
     `runId`, or reuse the run's context for the same repository. A failure is reported, and the
     draft falls back to the current-target gate.

   The answers:
   - **Create there:** redraft the draft once in the target's forge language with the target's
     filtered labels. This does not count as the user's one revision. Then run `build` against the
     target context.
   - **Other target:** the user names `owner/repo`, `host/owner/repo`, the current target, or a
     language override. A bare `owner/repo` resolves to the proposed host. A named repository runs
     the same `target-probe` verification and is asked again once, offering only Create there and
     Do not create. Once the cap is reached, "Other target" accepts only the current target. No
     answer means Do not create.
   - **Do not create:** skip the draft and repeat it in chat.

   No answer means Do not create.

5. **Preview and gates.** Every foreign preview shows the target host, owner/repository and
   viewer, in addition to the existing content. The per-draft gate and the disclosure confirmation
   run unchanged, each against the draft's own target. A foreign Revise skips the
   `capture/reference-check` leaf and keeps the same foreign context, `baseSha` and language.
   `build` verifies new path tokens through `repository-paths-check`, and a revision cannot change
   the target. "Comment on
   candidate" stays available for foreign candidates in standard mode.
6. **Docs and budget.** Update the user and developer guides. Re-measure `contextBudget` from the
   `node build.mjs` "Always-loaded core" report. Move the target-proposal detail behind a
   ` ```lazy-include ` if the core would otherwise grow by more than about 25 lines.

### Edge cases

- **Proposed repository equals the current target** (any spelling): treat as `current`, ask nothing.
- **Proposed repository on an unsupported or unknown host:** the foreign option is not offered.
  Report the reason and ask the current-target gate as today.
- **Foreign repository not found, issues disabled, or archived:** `target-probe` fails closed
  before the question. Report it, and no foreign option is offered.
- **Language override in "Other target":** the drafting leaf redrafts in the overridden language.
  The source is shown as `user`.
- **Hidden mode:** foreign targets are allowed. Only creation is offered, and the viewer must
  verify for that target. The origin-identity block applies, and the hidden-mode tool-name and
  label blocks do not.
- **Two drafts for the same foreign repository:** the second reuses the run's context for that
  repository and does not use another slot of the cap.
- **Recursive tree too large or truncated:** `repository-paths-check` falls back to per-path reads,
  capped at 50; covered by a truncated-tree stub test in `test/remote-tracker*.test.mjs`.
- **More than three foreign targets in one run:** later foreign proposals are reported and offered
  only on the current target or as Skip.
- **Created issue's labels dropped by the forge** (no triage rights): reported through
  `labelsDiffer`; not an error.
- **Unknown create outcome on a foreign target:** the existing recovery read runs against that
  target's context. It never retries.

## Acceptance criteria

- [x] `capture` asks the three-option target question (Create there / Other target / Do not create)
      before any `build` of a draft whose inferred owner is a different repository, and never
      creates or comments in a repository other than the current target without a "Create there"
      or a confirmed "Other target" answer. Covered by `test/capture-contract.test.mjs`, and by a
      `capture-core` test proving that `apply` refuses a write set whose `contextFile` or
      `contextHash` names a different or modified foreign context.
- [x] `target-probe` makes no network call for a host other than `github.com`, a gh-authenticated
      host or a configured tea-login host, and ignores a leaf-supplied provider. It fails closed on
      a missing or archived repository or one with issues disabled. Covered by
      `test/capture-core.test.mjs`.
- [x] After confirmation, the issue is created in the chosen repository, with label filtering and
      duplicate candidates from that repository and path references verified by
      `repository-paths-check` at its base OID, without a local clone; covered by
      `test/capture-core.test.mjs` with remote-helper stubs.
- [x] The draft for a foreign target uses that repository's forge language from
      `repository-forge-language-read` (ADR, then contributor documents, then issue titles, else
      `en`), and the operation's envelope carries no third-party prose; covered by
      `test/remote-tracker*.test.mjs`.
- [x] A foreign body is blocked at `build` when it contains the originating repository's slug, a
      checkout or runtime path, or a short tracker reference. A foreign `build` with an input
      `baseSha` different from its context's `baseSha` is rejected. Both are covered by
      `test/capture-core.test.mjs`.
- [x] In hidden mode, a foreign draft that names Effective Flow tools passes `build`, while the
      same draft for the current target is still blocked, and a checkout path is blocked for both;
      covered by `test/capture-core.test.mjs`.
- [x] A foreign `build` rejects a line-range token, a language other than the context's, and an
      owner, repository or path outside the allowed charset; covered by
      `test/capture-core.test.mjs` and, for the helper-side charset, `test/remote-tracker*.test.mjs`.
- [x] With a public origin in standard mode, a foreign body may name `origin-owner/origin-repo#N`.
      With a private or unknown origin, or in hidden mode, that body is blocked, and a bare origin
      name yields an `origin-name` finding that needs acknowledgement; covered by
      `test/capture-core.test.mjs`.
- [x] Every built target carries `source-repository` in its skill metadata, and capture passes the
      skill-to-repository map to the drafting leaf; covered by a build output test and
      `test/capture-contract.test.mjs`.
- [x] A private or unknown origin with a public or unknown target shows both visibilities in the
      foreign `build` preview; covered by `test/capture-core.test.mjs`. `capture.md` requires them
      in the target question; covered by `test/capture-contract.test.mjs`.
- [x] A revision built against a different context with an equal `baseSha` is rejected, and a
      second `context-read` for a known repository reuses its context; covered by
      `test/capture-core.test.mjs`.
- [x] A foreign `apply` makes no `git cat-file` and no `repository-paths-check` call, and the
      stdout of `gh auth token` never appears in an envelope; covered by
      `test/capture-core.test.mjs`.
- [x] A declined proposal leaves no context file and does not count toward the three-target cap,
      and `run-remove` removes every `context-<runId>-t<n>.json`; covered by
      `test/capture-core.test.mjs`.
- [x] `capture.md` states that the no-attribution rule applies to every target; covered by a
      prose invariant in `test/capture-contract.test.mjs`.
- [x] Without a foreign owner proposal, or after "Do not create" or no answer, capture's output and
      writes are unchanged. Existing `capture-core` runtime tests pass unchanged, and prose-contract
      assertions in `test/capture-contract.test.mjs` (for example `:22`, `:49`) change only where
      an amended sentence requires it.
- [x] The CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs` (including the
      `contextBudget` guard), `pnpm test:distribution`.

## Validation plan

- Unit tests as named in the acceptance criteria, run through `t3-project` in CI order.
- `node build.mjs` for the `contextBudget` report and the placeholder and include guards.
- Manual check in an interactive session: in another repository, paste into `capture` a `retro`
  recommendation that names the Effective Flow skill as owner but no repository slug. The proposal
  must name `sebastian-software/effective-flow` from the skill metadata. Confirm the target question, the foreign
  preview with target and viewer, and Skip, without creating anything.

## Assumptions and open points

- Assumption: the forge APIs used by `repository-base-read` and `repository-paths-check` are
  `gh api` contents and refs on GitHub and the equivalent `tea` or API calls on Forgejo. Where a
  Forgejo version lacks them, the operation returns `UNSUPPORTED_CAPABILITY`, and the foreign option
  is not offered for that target.
- Assumption: a deterministic `de`/`en` signal (stop-word ratio) is accurate enough for the
  fallback sources 2 and 3. The value is always shown and can be overridden.
- Assumption: no write-permission preflight. A failed create surfaces the forge error, and
  existing unknown-outcome handling covers partial failures.
- Assumption: the central `effective-*` skills gain `source-repository` through a follow-up issue
  in their own repository; until then, they map only when the input names a slug.
- Assumption: `retro` itself is not changed; pasting its result into `capture` stays the hand-off.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    2 |
| Security        |        0 |         1 |    2 |
| Data protection |        0 |         0 |    2 |
| Error cases     |        0 |         0 |    3 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Architecture, Important: where the target question sits relative to the single reference-check
  leaf was unspecified. Incorporated: the target decision runs first, and the leaf covers only
  drafts with the current target as final target.
- Security, Important: nothing enforced "a revision cannot change the target", and a fork with an
  equal `baseSha` could pass. Incorporated: `contextFile` and `contextHash` are stored per draft,
  with a test.
- Data protection, Note, decided: the origin-identity block applies only to a private or unknown
  origin or in hidden mode. A public origin may be linked back.
- Data protection, Note, decided (open point from the previous pass): bare origin names become the
  acknowledgement-required scan class `origin-name`.
- Scope, decided (open point from the previous pass): skill source repositories come from a
  `source-repository` entry built into the shipped skill metadata.
- Notes incorporated:
  - `checkDraft` foreign branch at `apply`;
  - `viewer` and `startedAt` in the foreign context;
  - reworded the "tests pass unchanged" criterion;
  - the `language.forge` sentence in `capture.md`;
  - `gh auth token` stdout discarded, and host classification reused from the helper;
  - the live visibility read wins;
  - normalized origin matching;
  - "Other target" re-ask, host and cap rules;
  - context reuse decided in the core;
  - split acceptance criteria.

### Review history (2026-12-08, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    2 |
| Security        |        0 |         3 |    2 |
| Data protection |        0 |         2 |    1 |
| Error cases     |        0 |         2 |    3 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    3 |

#### Findings

This pass had two judgments: the internal review, and a full re-review because the batch answers
changed security and data-protection sections. The Phase 4 gap analysis was incorporated before
this review. Its two decision points were answered in the batch round (hidden mode: origin
protection only; private → public: show both visibilities).

- Error cases, Important: the probe did not check existence, archive state or enabled issues
  before the question, and step 4 was ordered inconsistently. Incorporated (metadata check fails
  closed; strict order).
- Security, Important: `apply` claimed a target recheck that does not exist. Incorporated (the
  write target is the sealed context's repository; test on a changed or foreign context hash).
- Security, Important: providers for non-`github.com` hosts and the gh/tea detection were
  undefined, and the origin's provider override could leak into a foreign context. Incorporated
  (local-only derivation, explicit `provider`, `teaLogins` and `login`; override never copied).
- Security, Important: owner, repository and paths were not validated tightly enough for API path
  construction. Incorporated (charset, rejected characters, per-segment encoding, tests).
- Data protection, Important: the split of the single hidden predicate was unspecified.
  Incorporated (per-check list for current and foreign targets).
- Data protection, Important: the source of origin visibility was undefined. Incorporated (probe
  reads both; sealed in context and previews; `unknown` origin shown like private).
- Error cases, Important: the one-time revision relied on the local reference-check leaf.
  Incorporated (foreign Revise uses the helper path check, same context, no retargeting).
- Notes incorporated: provider never forwarded from the leaf; `verified` and sealed path results
  for foreign builds; context reuse per repository; corrected run-file citations;
  `language-rules.md` sentence; tree size cap; base read before the language read; narrow ADR path
  with value decoding; language bound to the context; line ranges rejected; qualified references
  allowed; validation moved to `capture-core.mjs`.
- Notes deliberately not incorporated, recorded under Open points: blocking bare origin names
  (false-positive risk), and the missing skill-to-repository mapping for the motivating example.
  Both need a decision but do not block the plan.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-08
**Workflow:** `effective-flow build` (Quality profile), continued on the plan pull request

### Requirement

`capture` proposes the repository that owns the remedy for each draft, asks the user (Create
there / Other target / Do not create), and files a confirmed draft there with the same label,
duplicate, reference, preview and disclosure safeguards as for the current target (#942).

### Architecture decisions

Implemented as planned, with these refinements from implementation and review:

- `repository-base-read` also returns the forge's canonical `owner` and `repository`, so a renamed
  origin's old slug still counts as the current target and the origin-identity block covers both
  the remote slug and the canonical name (`originCanonical`, persisted and hashed in the context).
- `target-probe` returns `offered: false` with a reason (`current-target`, `unsupported-host`,
  `archived`, `issues-disabled`) and a notice `origin-canonical-unverified` when the origin's
  canonical read fails; forge failures still fail closed.
- `resolveForeignProvider` classifies a host as GitHub only from gh's own configured hosts: the
  token environment variables are removed for the `gh auth token` probe, which runs with a 10 s
  timeout, so an environment-only enterprise token never sends credentials to an unconfirmed host.
- After the three-repository cap, already-confirmed repositories (under any spelling) stay usable;
  base and language are fixed per repository for the run.
- The short-reference block skips only certain code (fences and same-line spans) and checks
  anything uncertain, inline HTML and HTML blocks included.
- The skill-to-repository map is built only when the input names or implicates a skill, from
  `metadata.source-repository` in the router `SKILL.md` frontmatter of this harness's skill roots.
- The GitHub issue-title language source uses issue search (30 most recent issues, no pull
  requests); the per-path fallback of `repository-paths-check` has a 120 s total bound.

### Affected files

- Runtime: `src/scripts/capture-core.mjs`, `src/scripts/capture.mjs`,
  `src/scripts/remote-tracker-core.mjs`, `src/scripts/remote-tracker-github-core.mjs`,
  `src/scripts/remote-tracker-forgejo-core.mjs`, `src/scripts/remote-tracker-shared-core.mjs`,
  `src/scripts/claude-settings-core.mjs` (three new read-only operations in the allow rules).
- Prompt sources: `src/tools/capture.md`, new lazy fragment `src/shared/capture-foreign-target.md`,
  `src/shared/language-rules.md`, `src/shared/remote-tracker-operations.md`,
  `src/shared/setup-allowlist.md` (rule count 102).
- Build: `package.json` (`repository`), `build.mjs` (`metadata.source-repository` in all three
  targets plus guard).
- Documentation: `docs/user-guide/tools-record.md`, `docs/user-guide/remote-tracker.md`,
  `docs/user-guide/tools-setup.md`, `docs/developer-guide/architecture.md`,
  `docs/developer-guide/build-system.md`, `docs/developer-guide/configuration.md`.
- Tests: new `test/remote-tracker-foreign-reads.test.mjs` and
  `test/build-source-repository.test.mjs`; extended `test/capture-core.test.mjs`,
  `test/capture-contract.test.mjs`, `test/remote-tracker-operations-reference.test.mjs`.

### Implementation details

Three implementation packets (remote-tracker helper reads, capture runtime and prose, build
metadata) with a shared interface contract, followed by the documentation sync gate (four guides
updated; README and AGENTS.md no impact), a test phase, validation and review. `capture`'s
`contextBudget` moved from 324 to 340 (built core 337).

### Test results

- Full CI order after implementation and tests: `pnpm agent:check` passed; `pnpm test` had one
  failure caused by this change (the setup allow-rule count in prose, 99 → 102), repaired and
  re-verified by identity; `node build.mjs` and `pnpm test:distribution` passed.
- Review corrections were verified with the affected test files.
- Second full CI order at the final state (`build.mjs` changed after the first run): all four steps
  passed (8067 tests, 0 failures, 96 skipped).

### Pending post-merge criteria

None.

### Review result

Two Node.js review slices, all severities, one incorporation pass, scoped re-checks with floor full
passes, and bounded current-scope correction rounds. All findings are fixed except one closed Note
(test shard weights for the new test files, covered by the existing plan
`docs/plan/2026-11-30-balance-the-unit-test-shards-with-weights-measured-under-ci-load.md`). No
external review report.

## Review findings

**Date:** 2026-12-08
**Reviewer:** effective-flow-nodejs-reviewer (two slices, re-checks)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    36 |
| Open / Not implemented |     0 |

One further Note was closed as covered by an existing plan (shard weights).
