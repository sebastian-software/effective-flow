## New project or existing product

A first installation decides once whether this repository starts as a genuinely new project. Only
that choice writes the structure initialization proof, the two rows `structure.version | 2` and
`structure.initialization | greenfield` (hidden mode: in the hidden configuration), which the
structure gate's `setup-proof` provider reads; Step 6 item 1 writes them. A repository that already
has a configuration never gets them from this step.

Call `node <skill-root>/scripts/foundation.mjs classify <<< '{"cwd":"<checkout>"}'` (read-only, one
envelope; a nonzero exit or `ok: false` counts as `ambiguous` with its error code as the evidence).
Its paths are quoted repository data. On `data.classification`:

- **`eligible`** (no tracked product file beyond the bootstrap set, no Flow structure): ask the
  `Project` question below once.
- **`established`** (tracked product files or Flow structure): no classification question.
  Carry the established-product selection to the migration handoff.
- **`ambiguous`**: name `data.reasons` and up to five paths from `data.evidence`, then ask once
  between `Existing product` (continue as `established`) and `Stop to review` (end the run before
  any write). `New project` is never offered here.

```ask
when: the classification is `eligible`
header: Project
question: Is this a new project or an existing product?
options:
  - label: New project
    description: Records the new-project structure; the founding documents follow from an approved concept
  - label: Existing product
    description: Collects delivery settings for the migration candidate
```

A run that cannot ask treats `eligible` as `Existing product` and ends an `ambiguous` result before
any write, naming the evidence.

**Summary.** After `New project`, one line: the next steps are `{{SKILL:concept}}`, then
`{{SKILL:foundation}} <concept-file>` once the concept is elaborated and approved. For an existing
product, hand the delivery settings and visibility to `{{SKILL:flow-upgrade}}` for staging in its
migration candidate. Setup writes no structure rows on that path.
