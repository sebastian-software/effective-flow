# Planning gateway for non-empty arguments

Run this gateway before plan inventory, legacy migration, follow-up questions, skill discovery, or
local artifact creation. An issue reference is always planned as one local plan file; there is no
choice of planning target.

## Apply source detection

`<plan.dir>` is the plan directory from the Effective Flow configuration (project-setup ADR) `plan.dir` (default
`docs/plan`).

This shared building block is the single source of truth for **which
apply source type** a given argument is. It is used by `effective-flow apply`
(router) as well as by `tools/apply-plan.md`, `tools/apply-review.md`, and
`tools/apply-issues.md` for the upstream argument classification. `effective-flow plan` uses only
Stage A as a planning gateway: the gateway decides how to plan an `issue-reference`; it never
performs Stage B.

The building block only classifies and resolves the reference to a handle (file path or
issue number(s)). It makes **no** implementation decision, changes nothing, and
does not read findings/container contents deeper than necessary for classification. The
type-specific depth logic (plan status, finding parsing, container expansion) stays
in the respective skill.

Before report-source resolution, establish and verify the execution-location receipt's
`RUNTIME_STATE_ROOT` from the first porcelain worktree record. This is required even when
classification starts in a linked or native worktree and even when Stage A remains otherwise
read-only. If the main record is bare, missing, moved, unusable, or belongs to another Git common
directory, abort classification without falling back to `EXECUTION_ROOT`.

### Canonical source types

| Type              | Meaning                                                                                                       | Responsible skill                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `plan`            | plan file under `<plan.dir>/`                                                                                 | `tools/apply-plan.md`                        |
| `review-report`   | review report file under `.effective-flow/review/`                                                            | `tools/apply-review.md` (local)              |
| `review-epic`     | tracking/epic issue of a `effective-flow review` run                                                               | `tools/apply-review.md` (remote, epic)       |
| `review-finding`  | single finding issue of a `effective-flow review` run                                                              | `tools/apply-review.md` (remote, issue list) |
| `container-issue` | generic issue with a sub-issue checklist, without a review label (`effective-flow-review-*`/`firmo-review-*`) | `tools/apply-issues.md`                      |
| `plain-issue`     | freely written human issue                                                                                    | `tools/apply-issues.md`                      |

Special results: `none` (empty/no argument) and `ambiguous` (not uniquely
resolvable). `issue-reference` is an **intermediate result** from stage A for an issue reference
not yet resolved into its subtype; stage B refines it.

### Stage A: syntactic classification (file system only)

Stage A needs no tracker I/O and is available to every skill. Determine the
type in this order (first matching rule wins):

1. **Empty/no argument** → `none`.
2. **Plan reference** → `plan`, if `node <skill-root>/scripts/effective-flow-mechanics.mjs
plan-reference-resolve` (stdin JSON: `cwd` the root holding `<plan.dir>`, `planDir`, `reference`
   the argument) returns `resolved`; `outside-plan-dir`, `not-found` or `ambiguous` → next rule. A
   nonzero exit, unparsable envelope or `ok: false` (`UNSAFE_PATH` included) stops (fail closed).
3. **Review report** → `review-report`, if the argument resolves to exactly one `*.md` file
   below absolute `<RUNTIME_STATE_ROOT>/.effective-flow/review/`. Resolve a filename-only
   argument directly below that directory; resolve a project-relative
   `.effective-flow/review/...` argument against `RUNTIME_STATE_ROOT`; accept an absolute path
   only when it is contained there. Physically canonicalize existing paths. For a prospective
   path, canonicalize the nearest existing ancestor before appending validated missing segments.
   Reject `..`, aliases, a symlink escape, and every path outside the directory. Retain the
   resulting absolute report handle and pass it unchanged to the responsible skill.
4. **Issue reference** → `issue-reference` (continue with stage B), when the argument is an issue
   reference of the resolved tracker target. On the forge target that is what the remote helper's
   reference parser accepts: a bare issue number (`123`), `#123`, or a host-neutral issue URL for
   the current repository. On an external target it is a tool-native identifier (e.g. `ABC-123`)
   or a URL of the configured tool; a bare non-four-digit number is genuinely ambiguous there
   (leftover forge issue or tool shorthand) and is asked about instead of guessed. Multiple
   references are parsed as one list and classified individually in stage B; malformed or
   cross-repository references remain structured errors instead of heuristic matches.
5. **Otherwise** → `ambiguous`: the argument resolves to no category or matches
   both a plan **and** a review file at the same time. Do not guess — the caller
   asks (see "Ambiguity and fallbacks").

Distinguishing plan vs. report: primarily via the directory (`<plan.dir>/` or
`<plan.dir>/archive/` vs. `.effective-flow/review/`), secondarily via the header content
(plan status marker `**Planungsstatus:**` / `**Plan status:**` vs.
`### [R-XXXXXXX]` finding blocks). A four-digit number without a path is always a
(legacy) plan reference, never an issue reference.

### Stage B: issue subtype (tracker)

Stage B refines an `issue-reference` from stage A into the concrete subtype. It requires the
resolved tracker target from "Tracker target" in `issue-tracker.md` together with its established
access — the host/CLI detection and availability check of the "Remote helper contract" in
`issue-tracker-forge.md` on the forge target, or the single established connection of the
`tracker-target` contract on an external target; a skill that uses stage B therefore also embeds
`issue-tracker.md` and reaches `issue-tracker-forge.md` on the forge target.
`tools/apply-plan.md` does not need stage B — for a plan skill, stage A is enough
to recognize an issue reference as a foreign type and forward it.

Per issue, read the tracker facts fresh. Run the "Finding records" contract in
`remote-tracker-operations.md` before evaluating generic containment. An invalid owned finding
record makes the reference ambiguous. Select the
split record in either of its two forms per "Split record" in `shared/runner-comment-records.md`.
Parse its decomposition records through `decomposition-records-parse`, never with ad hoc prose or JSON
matching.

**Load on demand:** Read `shared/runner-comment-records.md`, when Stage B is about to select an issue's split record.

On the forge target, obtain native-child evidence only through the helper operation
`issue-sub-issues-read` with the candidate issue as `parent`. GitHub's normalized result is the
authoritative native-child list. `UNSUPPORTED_CAPABILITY` on Forgejo means that this provider has no
usable native-containment signal and classification continues from records and body structure; any
other read error stops classification instead of guessing. On an external target, use only the
resolved connection's proven native-child listing capability. For a found active canonical
decomposition, pass that comment and the fresh normalized child list to
`decomposition-container-compare`. Such a parent is a `container-issue` even when the native list
is empty; retain its integrity result for `tools/apply-issues.md`. A malformed canonical
decomposition marker is likewise retained as an integrity-blocked container instead of being
downgraded to a plain issue. An all-`declined` record set is inactive and does not by itself make a
container. Never infer containment from issue prose, a matching title, or an unverified provider
feature.

1. `finding-classify` returns `review-epic` or `review-finding` → use that subtype.
2. An active canonical decomposition, a sub-issue checklist in the body
   (`- [ ] <reference> …` / `- [x] <reference> …`, with a forge or tool-native reference), or
   documented native sub-items → `container-issue`.
3. Otherwise → `plain-issue`.

The checklist is the external target's fallback when native containment is unavailable. Use the
verified review subtype first because a legacy review epic may carry the same checklist.

### Ownership and target

From the final source type follows exactly one responsible skill and — for
`tools/apply-review.md` — the flow:

| Source type       | Responsible skill        | Target / note                                    |
| ----------------- | ------------------------ | ------------------------------------------------ |
| `plan`            | `tools/apply-plan.md`   | –                                                |
| `review-report`   | `tools/apply-review.md` | `local` target, report flow                      |
| `review-epic`     | `tools/apply-review.md` | tracker target of the reference, epic mode       |
| `review-finding`  | `tools/apply-review.md` | tracker target of the reference, issue-list mode |
| `container-issue` | `tools/apply-issues.md` | container expansion in the skill                 |
| `plain-issue`     | `tools/apply-issues.md` | single work item                                 |

"Not `local`" never means "the forge" here: an epic or finding reference of an external tool
selects that tool, and the tracker-bound flow runs against it.

Consistency with `issue-tracker.md`: the rule there, "argument type overrides the
config mode", stays valid — a `review-report` forces `local`, a
`review-epic`/`review-finding` forces the tracker target the reference belongs to (the forge for a
forge reference, `external` for a tool-native one). This building block delivers exactly that
argument type; report which target the argument selected.

### Ambiguity and fallbacks

- **`none` (no argument):** do not heuristically pick the "newest". The caller
  lists local candidates (open plans from `<plan.dir>/`, report files under the absolute
  `<RUNTIME_STATE_ROOT>/.effective-flow/review/` directory) and asks for the specific source. If the resolved
  tracker target is the forge or an external tool, it additionally lists open direct
  verified `review-finding` issues and provenance-verified legacy review epics. Discover them
  with the label-free candidate scan in "Finding records". Exclude the
  known children of each listed legacy epic from the direct list. A valid admission-closure receipt
  excludes a direct finding while its gate/signature/evidence/reachability inputs remain current.
  On the forge, build and parse that receipt only through the shipped helper with the verified
  `RUNTIME_STATE_ROOT` supplied as `cwd`.
- **`ambiguous`:** name the competing interpretations and ask, instead of
  guessing.
- **Mixed issue list** (different subtypes in one call, e.g. `review-finding`
  and `plain-issue`): do not guess. Ask the user to split the list by target type,
  or — in the router — route per issue. Conservative: ask. A list that mixes a forge reference
  with an external-target reference is never resolved heuristically either: ask the user to split
  the call by tracker target.
- **Issue reference, but the target is unreachable** (forge CLI missing or not authenticated, or
  no usable external connection): stage B cannot run → clear error message with a remediation hint
  per "Error and edge cases" in `issue-tracker-forge.md`; no silent fallback to a local type and none to
  another target.
- **Unresolvable path:** `ambiguous` → ask or error message; point to `<plan.dir>/` for direct lookup.

### Use by the skills

- **Router (`effective-flow apply`):** runs stage A and — for issue references —
  stage B, reports the detected type, and delegates to the responsible skill with the
  original argument plus the retained runtime root and, for a local report, its absolute report
  handle. On `none`/`ambiguous`/mixed list: ask.
- **Planning gateway (`effective-flow plan`):** after read-only configuration resolution has supplied
  `<plan.dir>`, runs Stage A only when an argument exists. The planning gateway owns the
  `issue-reference` decision before tracker access or artifact creation. Every other result stays
  in the existing local plan workflow. A bare four-digit value therefore keeps the legacy-plan
  precedence and is not routed as an issue.
- **Responsibility skill (each of the three apply skills):** classifies the argument
  early via this building block. If the type matches its own responsibility → continue with its
  own depth logic. If it does not match:
  - **Direct invocation by the user:** clearly point to the responsible skill (or
    `effective-flow apply`) and end.
  - **Delegation from `effective-flow apply`:** should not occur, since the router
    routed correctly; the switch remains as a safeguard.

1. Read the project-setup ADR through the shared configuration resolver and determine the concrete
   `<plan.dir>` without changing configuration or runtime state.
2. Use the included source-detection contract and execute **Stage A only** with the resolved
   `<plan.dir>`. Preserve its precedence exactly: in particular, a bare four-digit value is a legacy
   plan reference, never an issue reference. If issue classification outside hidden mode encounters
   an invalid `tracker.mode`, name the key and stop rather than guessing the reference kind.
3. If Stage A returns `issue-reference` outside hidden mode, take its parsed reference list:
   - Exactly one forge issue reference returns the gateway-only result `issue` with its positive
     number and its parsed repository, if any, to `effective-flow plan`; a forge reference forces
     `remote` for the run regardless of configured tracker mode.
   - Exactly one tool-native identifier or URL of the configured external tool returns the
     gateway-only result `external-issue` with that exact identifier to `effective-flow plan`.
   - More than one reference, or a list mixing forge and external references, stops with the named
     reason `several-issue-references`: name the parsed references and recommend one
     `effective-flow plan <reference>` call per issue.

   In hidden mode, only after Stage A returned `issue-reference` or `ambiguous`, parse the complete
   argument with the local helper operation `reference-parse` (`cwd: RUNTIME_STATE_ROOT`,
   `expectedKind: "issue"`); a bare four-digit value without `#` or URL never enters this arm and
   goes to step 4, as step 2 requires. Exactly one forge issue returns `issue` with its number and
   its parsed repository, if any; several forge references stop with `several-issue-references`;
   a parse failure or a non-issue result goes to step 4. The target stays `local`; only the
   read-only forge read of `issue-tracker` rule 1 is allowed.

   Do not inspect tracker state, check claims, create or migrate a plan file, or perform any other
   write before the gateway returns or stops.

4. For `none`, `plan`, `review-report`, or `ambiguous`, do not infer an issue beyond the hidden-mode
   arm of step 3. Return the complete argument to the existing local planning workflow.
   Natural-language requirement text therefore retains the existing local-plan behavior.
