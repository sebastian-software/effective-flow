## Capability specs check and canonical form

The mechanical half of the capability specs contract in `system-state`: the helper calls, budgets,
diagnostic codes and the canonical record. The location, file form and trust rule stay there.

**Budgets** (provisional; a raised value needs a stated reason): 200 lines and the layer files' byte
cap per spec file, at most 64 spec files. An over-budget file is still parsed fully. At most four
times the file budget is read; the rest is counted in the `spec-over-budget` failure, unread.

`node <skill-root>/scripts/capability-specs.mjs check <<< '{"cwd":"<checkout>","tool":"<tool>","oid":"<oid>"}'`
returns per file `path`, `status`, `lineCount`, `requirements`, `retired` and `diagnostics[]`, the
repository-wide `diagnostics[]`, `valid`, and `failures[]` keyed by file, code and subject. `oid`
(optional) reads the configuration row and the spec set at that commit; in hidden mode, whose specs
are in no commit, it changes nothing about the spec read. A missing `specs/` directory, or one
without `.md` files, is the valid empty set. A misconfigured `system.dir` returns the system-state
call statuses and reads nothing. The closed codes:

- `spec-unsafe-path`: a symbolic link, a non-regular file, a path escaping the spec directory, or a
  spec directory that is a symbolic link or fails the hidden directory chain;
- `spec-unreadable`: over the byte cap, or a read the guard refuses;
- `spec-over-budget` (subject `lines` or `files`, with the count);
- `spec-invalid-header`: a missing capability title, or a heading outside the form;
- `spec-invalid-id`, `spec-duplicate-id` (in every file defining it), `spec-retired-id-reused`;
- `spec-missing-scenario`, `spec-missing-when` (also a scenario line that is no step, named in the
  subject), `spec-missing-then` (also a WHEN after a THEN);
- `spec-mixed-markers`, `spec-unterminated-fence` (it hides nothing after it).

`canonical` takes the same input and returns every requirement of the effective spec set: one
without a requirement-scoped code as `{serialization: "capability-requirement/v1", id, name, text,
scenarios: [{name, when, then}]}` with its SHA-256 `hash` over the canonical JSON, the rest as
`withheld[]`. Line endings, trailing whitespace and whitespace runs outside code spans are
normalized; the file path, the marker language, the capability title, fenced blocks and `Tests:`
lines are outside the record. So that a formatter's marker swaps, padding, wrapping and list
spacing keep the hash:

- emphasis is stored in one marker style (`*x*`, `**x**`);
- every list item is its own block marked `-` or `1.`; an ordered line not starting at 1 continues
  an open paragraph, or an open item when indented to its content, verbatim;
- every table row is its trimmed cells joined with `|`, the delimiter row's cells reduced to `---`,
  `:--`, `--:` or `:-:`; a list item ends a table;
- a bullet step continues on every unbulleted line indented to its content.

Code spans, escapes and unpaired delimiters stay verbatim. A changed record is a new serialization
version.
