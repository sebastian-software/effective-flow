# Stop the plan-publication scan from reporting a punctuated placeholder as an authorization secret

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #877

## Requirement

The plan-publication content scan (`scanText` in `src/scripts/plan-publication-core.mjs`) reports a
high-confidence `authorization-value` finding for an example Authorization header whose value is a
placeholder followed by punctuation, for example the placeholder `<your-access-token>` written
inside backticks and followed by a comma in a list of headers. The finding blocks plan publication
although the value is not a secret. The scan must stay silent for such punctuated placeholders and
must keep reporting every real-looking value that still has at least 8 characters after its
trailing quotes and `,`, `;`, `.`, `)`, `]` are removed, with or without trailing punctuation (the
accepted trade-off at the floor is described under Edge cases).

The recommendation is **Bugfix**: the change corrects unexpected behaviour of one existing check
(a false positive) without new functionality, and it needs a regression guard in the existing
unit test. `effective-flow fix` fits that minimal, regression-guarded intervention.

## Outcome checkpoint

**Primary source:** GitHub issue #877 in `sebastian-software/effective-flow`, the
`authorization-value` scan class of `src/scripts/plan-publication-core.mjs`.
**Original outcome:** A punctuated placeholder in an example Authorization header no longer blocks
plan publication, while every real-looking value that still has at least 8 characters after its
trailing quotes and `,`, `;`, `.`, `)`, `]` are removed keeps blocking, with or without trailing
punctuation (trade-off at the floor: see Edge cases); the existing `authorization-value` tests, including the 8-character
boundary, keep passing.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** A trailing-edge trim applied only inside `hasAuthorizationValue`, with unit
tests for both directions in `test/plan-publication.test.mjs`.
**Continuation decision:** None.

## Architecture decisions

- **Trim the captured value, do not change the capture.** `AUTHORIZATION_VALUE`
  (`src/scripts/plan-publication-core.mjs:542`) keeps `(\S+)`. Making the capture stop at
  punctuation would cut a value at an inner `.` (a dotted token), which could drop a real secret
  below the 8-character floor and hide it. Trimming only the trailing edge of the captured value
  cannot shorten a value except at its end.
- **A local helper, not a change to the shared helpers.** `stripQuotes` (`:507-514`) and
  `isPlaceholder` (`:519-522`) stay unchanged. `isPlaceholder` is also used by `hasUrlCredential`
  (`:582-584`) and `assignedLiteral` (`:596-615`), which already trims its own trailing backtick,
  comma and semicolon; widening the shared helpers would change those classes, which is outside the
  scope of this issue.
- **Trailing trim set.** The helper removes, from the end of the value and repeatedly, quote
  characters (backtick, double quote, single quote) and the sentence punctuation `,`, `;`, `.`, `)`
  and `]`. It also removes quote characters at the start, as `stripQuotes` does today. It never
  removes `=`, so the padding of a Basic credential stays part of the value, and it never removes
  `>`, `}` or `*`, which close placeholders. This answers the issue's open question: base64 and the
  token68 alphabet contain none of `,`, `;`, `)` and `]`, so trimming them can never hide the tail
  of such a credential; a trailing `.` can only shorten a value by its last characters, which
  matters only at the 8-character floor (see Edge cases).
- **Two bounded placeholder candidates (decided by score, see "Decided by score").** Of the trim
  set, only `]` can close a `PLACEHOLDER` alternative (`[REDACTED…]`); every other alternative ends
  in `>`, `*`, `}` or an identifier character, and `PLACEHOLDER_WORD` ends in a letter
  (`:498-499`, `:517`). Trimming straight to the end would turn `[REDACTED]` into `[REDACTED`,
  which is no placeholder and has 9 characters. The placeholder decision therefore tests exactly
  two forms: the fully trimmed value, and, when the trimmed trailing run contains a `]`, the value
  up to and including the first `]` of that run (with leading quotes removed). The first `]` is the
  right cut because `\[REDACTED[^\]]*\]` admits exactly one `]`, at its end. The value counts as a
  placeholder when either form is one. This keeps `[REDACTED].`, `[REDACTED..]` followed by a comma,
  `[REDACTED]]` followed by a comma and similar forms silent. Testing every intermediate trim step instead would run the anchored
  `PLACEHOLDER` regex once per removed character and make the scan quadratic on untrusted text
  (for example a `<` followed by a long comma run); two candidates keep it linear. The length floor
  applies to the fully trimmed value.
- **Linear, regex-free trim.** The helper walks the string from its ends like `stripQuotes` does,
  without a trailing character-class regex, matching the existing comment at `:505-506` about
  avoiding a quadratic rescan of long runs, and it runs at most two `isPlaceholder` calls per
  captured value.
- **Scope of effect.** `scanText` and `scanEntries` are called by the `plan-publication.mjs` CLI,
  `src/scripts/capture-core.mjs` and `src/scripts/autopilot-core.mjs` (unattended scan). They all
  benefit from the same correction; none of them needs a change.

## Affected files

| File                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/plan-publication-core.mjs` | Add a small local trim helper for the captured authorization value and use it in `hasAuthorizationValue` for the length floor and the two-candidate placeholder test; leave `AUTHORIZATION_VALUE`, `BEARER_VALUE`, `stripQuotes`, `isPlaceholder` and `SCAN_CLASSES` unchanged.                                                                                                                                                         |
| `test/plan-publication.test.mjs`        | Extend the test `authorization-value: a value of at least 8 characters after Bearer, token or Basic` (around lines 505-531) with negative cases for punctuated placeholders and positive cases for punctuated real values, using the existing `classesOf` and `chars` helpers; add long punctuation-run cases to the test `scan and keyword checks stay linear on pathological inputs within the size limits` (around lines 1814-1845). |

## Implementation details

### Approach

1. In `src/scripts/plan-publication-core.mjs`, next to `stripQuotes`, add a local, unexported helper
   that, in one linear, regex-free pass, removes leading quote characters and then removes trailing
   characters from the set backtick, double quote, single quote, `,`, `;`, `.`, `)`, `]` until the
   last character is outside that set. It returns the fully trimmed value and, when the removed
   trailing run contained a `]`, the value up to and including the first such `]` (leading quotes
   removed). Give it a one-line comment that names why `=` stays and why only `]` needs the second
   form.
2. Change the `AUTHORIZATION_VALUE` callback in `hasAuthorizationValue` (`:570-580`): the value is
   a finding only when neither returned form satisfies `isPlaceholder` and the fully trimmed value
   has at least 8 characters. The `BEARER_VALUE` fallback stays as it is.
3. In `test/plan-publication.test.mjs`, extend the existing `authorization-value` test:
   - a line with a Bearer header whose placeholder value `<your-access-token>` sits inside
     backticks and is followed by a comma and a neutral further header (an `Accept` header with
     the value `application/json` in its own backticks, never a header whose name is a sensitive key
     such as an API key, token or secret, which `credential-assignment` would flag) yields exactly
     `[]` (the issue's reproduction);
   - each of `${GITHUB_TOKEN}`, `<your-access-token>` and `[REDACTED]`, followed directly by `,`,
     `.` or `;`, yields no finding, both with and without a closing backtick before the punctuation;
     the existing bare `[REDACTED]` case (around line 525) keeps guarding the unpunctuated form;
   - `[REDACTED]` followed by a second `]` and a comma yields no finding (guards the first-`]` cut);
   - a real-looking value built with `chars(8)` and with `chars(12)`, followed by `,` or `.`, and
     the same value inside backticks followed by a comma, still yields `['authorization-value']`;
   - a value built with `chars(7)` followed by a comma yields `[]`, pinning the 8-character floor
     to the trimmed value;
   - a Basic value built with `chars(6)` followed by `==` and a comma, which reaches 8 characters
     only with its padding, still yields `['authorization-value']`, and `chars(5)` followed by `==`
     and a comma yields `[]`, pinning that `=` survives the trim and counts toward the floor;
   - the whole header written as inline code inside parentheses, so that a backtick and `)` follow
     the value, yields `[]` with the placeholder `<your-access-token>` and
     `['authorization-value']` with a `chars(8)` value (exercises `)` as trailing punctuation);
   - the existing cases, including the `chars(8)` / `chars(7)` boundary loop over the schemes, stay
     unchanged.
4. In the linear-scan test (around lines 1814-1845), next to the existing quote-run Authorization
   case, add `assertFast` cases for an Authorization header whose value is `<` followed by a comma
   run of about `MAX_BODY_CHARS - 40` characters, and the same with a `${` start and with a
   `[REDACTED` start followed by alternating `]` and `,` characters. Each case wraps
   `assert.deepEqual(classesOf(...), [])` inside `assertFast`, as the neighbouring
   credential-assignment case does, so it checks the result as well as the time.
5. Run the focused test file, then the CI order from `AGENTS.md`.

### Component structure

Not relevant: one module-local helper and one callback change, no new module.

### State management

Not relevant: the scan is a pure line check.

### API integration

Not relevant: no exported signature changes; `scanText`, `isPlaceholder` and `SCAN_CLASSES` keep
their contracts.

### Styling approach

Not relevant: no user interface.

### Accessibility

Not relevant: no user interface.

### Edge cases

- A value of 7 characters followed by one punctuation character (8 raw characters) is no longer a
  finding, because the floor applies to the trimmed value; this matches the existing boundary that
  7 characters stay silent.
- A real token whose own last character is `.` loses that character before the floor test; it
  stays a finding as long as at least 8 characters remain, which a real token practically always
  has. Accepted as a deliberate trade-off.
- A value that is only punctuation or quotes trims to an empty string and stays silent, as a short
  value does today.
- A placeholder value that itself starts with `(` is not handled by this change: only quote
  characters are removed from the start, so the `(` stays in the value and the anchored placeholder
  test fails. Out of scope, as no such form is reported in the issue; the capture is deliberately
  not changed (see Architecture decisions).
- Several Authorization headers on one line keep working through `anyTokenRun`, which tests every
  match; one real value among punctuated placeholders still reports the line.

## Acceptance criteria

- [x] A line that shows a Bearer header whose placeholder value `<your-access-token>` sits inside
      backticks, followed by a comma and a neutral `Accept` header, produces no finding at all
      (`classesOf` returns `[]`).
- [x] `${GITHUB_TOKEN}`, `<your-access-token>` and `[REDACTED]` each stay silent when followed by
      `,`, `.` or `;`, with and without a closing backtick before the punctuation, and `[REDACTED]`
      followed by a second `]` and a comma stays silent.
- [x] A Bearer header with a real-looking value of at least 8 characters still produces an
      `authorization-value` finding when the value is followed by `,` or `.`, and a Basic value that
      reaches 8 characters only with its `==` padding, followed by a comma, is still reported.
- [x] A header written as inline code inside parentheses stays silent with the placeholder
      `<your-access-token>` and is reported with a `chars(8)` value.
- [x] A value of 7 characters followed by a comma produces no finding, while 8 characters followed
      by a comma produce one.
- [x] The three new long punctuation-run cases in the linear-scan test each return `[]` and finish
      below `LINEAR_BUDGET_MS`.
- [x] The existing `authorization-value` tests pass unchanged, including the 8-character boundary
      for every scheme, and `stripQuotes`, `isPlaceholder`, `AUTHORIZATION_VALUE` and `BEARER_VALUE`
      are unchanged.
- [x] `node --test test/plan-publication.test.mjs` passes, followed by the CI order
      `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, all green.

## Validation plan

- Write the new test cases first and confirm the punctuated-placeholder cases fail against the
  current code (red), then apply the helper and confirm they pass (green).
- Run `node --test test/plan-publication.test.mjs` for fast iteration.
- Run the CI order from `AGENTS.md`: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
  `pnpm test:distribution`. The full suite is slow under load; timing-sensitive tests in other files
  may flake and are unrelated to this change.
- Behavioural evals: no `evals/*/suite.config.mjs` hashes `plan-publication-core.mjs`, so the change
  creates no eval evidence debt.

## Assumptions and open points

- Verified: the cited code at `src/scripts/plan-publication-core.mjs` lines 495-615 and the test at
  `test/plan-publication.test.mjs` lines 505-531, both read in this planning run.
- Verified: no prose under `src/shared/` or the non-archived `docs/` documents the
  `authorization-value` rule, so no documentation update is needed.
- Assumption: the trim set `,`, `;`, `.`, `)`, `]` plus quote characters covers the punctuation that
  realistic plan prose attaches to an example header value; further characters such as `:` or `!`
  are left out until a concrete case appears.

### Decided by score

<!-- effective-flow-scored-decisions:begin v1 -->

```json
[{"site":"S-BAT","question":"How should the plan keep the placeholder decision of the trimmed authorization value linear on untrusted input?","options":["Bounded candidates","Drop ] from the trim set","Cap the trailing run"],"escape":[],"stop":null,"scores":[{"label":"Bounded candidates","score":8,"reason":"Only ] in the trim set can close a placeholder alternative, so testing the fully trimmed value plus the value through the first ] of the trimmed run keeps the full trim set at a constant number of linear regex runs."},{"label":"Drop ] from the trim set","score":5,"reason":"Linear and simple, but it falls short of the trim set the issue asks for and keeps the false positive for a placeholder followed by a closing bracket."},{"label":"Cap the trailing run","score":3,"reason":"An arbitrary cap only bounds the quadratic factor, still runs the regex once per step, and silently stops trimming a longer run."}]}]
```

<!-- effective-flow-scored-decisions:end -->

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Error cases, Important: the Requirement and the Outcome checkpoint promised that every value of
  at least 8 characters keeps blocking, while the design measures the floor on the trimmed value.
  Incorporated: both now state the floor on the trimmed value and point to the accepted trade-off
  under Edge cases.
- Testability, Note: `)` was in the trim set but no test used it as trailing punctuation.
  Incorporated: a parenthesized inline-code header case in both directions, with an acceptance
  criterion.
- Testability, Note: the new long-run cases checked only timing. Incorporated: each now asserts
  `[]` inside `assertFast`.
- Maintainability, Note: the leading-`(` edge case gave the wrong reason. Incorporated: it now names
  the start-only quote trim as the cause and keeps the capture unchanged.

### Review history (2026-11-29, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- Error cases, Important: the second placeholder candidate was cut at the last `]` of the trimmed
  run, which left `[REDACTED]]` followed by a comma as a false positive. Incorporated: the cut is
  now the first `]`, with a matching test case and acceptance criterion.
- Testability, Important: the Basic padding case could not show that `=` survives the trim, since
  10 characters stay above the floor either way. Incorporated: the case now reaches 8 characters
  only with its `==` padding, plus a 7-character counterpart that stays silent.
- Testability, Note: the reproduction test left the further header open, and a sensitive header
  name would add an unrelated `credential-assignment` finding. Incorporated: the test names a
  neutral `Accept` header and asserts exactly `[]`.

## Open points

- No open points.

## Fix completion

**Date:** 2026-11-29
**Workflow:** `effective-flow fix` (autopilot run `ap-20261129T121345Z-fc165f79`)

- Root cause confirmed: `AUTHORIZATION_VALUE` captures `(\S+)`, so trailing backticks and
  punctuation stayed in the value, `stripQuotes` removed only the quotes, and the anchored
  `isPlaceholder` test failed.
- Change: `trimAuthorizationValue` in `src/scripts/plan-publication-core.mjs` trims leading quotes
  and the trailing set (quotes, `,`, `;`, `.`, `)`, `]`) in one linear pass and returns the value up
  to the first trailing `]` as a second placeholder candidate; `hasAuthorizationValue` applies the
  8-character floor to the trimmed value. `AUTHORIZATION_VALUE`, `BEARER_VALUE`, `stripQuotes`,
  `isPlaceholder` and `SCAN_CLASSES` are unchanged.
- Tests: the `authorization-value` test in `test/plan-publication.test.mjs` gained the negative
  and positive cases of the acceptance criteria, and the linear-scan test gained three long
  punctuation-run cases. They failed before the change and pass after it.
- Verification: `node --test test/plan-publication.test.mjs` (149 of 149), `pnpm agent:check`,
  `node build.mjs` and `pnpm test:distribution` passed. `pnpm test` ran 7360 tests: 7272 passed, two
  failed and one was cancelled, all timeouts or deadline fixtures in
  `test/host-driver.test.mjs`, `test/merge-gate-eval-round-lifecycle.test.mjs` and
  `test/protected-validation-operator.test.mjs`. A rerun of those three files alone passed 279 of
  279, so they are load flakes unrelated to this change.
- Documentation sync: in-code comment updated; README, developer guide and `AGENTS.md` no impact,
  since no documented rule, command or interface changed.
