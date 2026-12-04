## Post-merge criteria

A declared post-merge criterion is an open acceptance criterion whose text, directly after the
checkbox (`- [ ] `), starts with the case-sensitive literal `Post-merge (` (German
`Nach dem Merge (`), followed by a non-blank verifier and `):` – the full forms are
`Post-merge (<verifier>):` and `Nach dem Merge (<Prüfer>):`. Nothing else counts: another case, a
verifier that is empty or only whitespace, or the prefix anywhere but at the start leaves an
ordinary open criterion.

An executing workflow excludes every declared post-merge criterion from its completion condition
– for these criteria this overrides goal control 1 of "Goal-driven completion control" – and from
a `effective-flow refactor` baseline. It lists each one verbatim with its verifier as pending in its
completion record or summary, never as met or failed. When all criteria are post-merge, the
completion condition comes from the validation plan and remaining scope alone. After a merge,
`effective-flow merge-gate` lists them in its report.
