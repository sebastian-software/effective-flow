## Concept package of a plan

A plan started from the handoff of a concept's work package names that package in its header. The
helper recognizes the handoff and returns the line; never compose or correct it by hand. Run exactly
one simple command, every value literal, quotes and line breaks JSON-escaped and every `'` inside
the JSON written as `'\''`:

```text
node <skill-root>/scripts/concept-facts.mjs resolve <<< '{"cwd":"<root>","conceptDir":"<concept.dir>","text":"<requirement text>"}'
```

`cwd` is the canonical absolute root `concept.dir` resolves against: the checkout root, or
`RUNTIME_STATE_ROOT` in hidden mode. `conceptDir` is the configured `concept.dir`, default
`docs/concept`; `text` is the requirement exactly as the user gave it.

- `data.outcome` is `resolved`: write `data.header` verbatim as the Concept package line.
- Any other outcome, a nonzero exit, an envelope that does not parse or `ok: false`: write no such
  line, continue planning and report one line with the outcome or error code. For `not-a-handoff`
  it names the expected form: the text starts with `Work package <N>` or `Arbeitspaket <N>` and
  names the concept file by its path.
