## Assigned change

When the assignment supplies a diff path, assess its hunks for the assigned paths, read other hunks
and full files only for context, and do not rely on the implementer's report for what changed.
Without a diff path, review the assigned files as before.

Existing code that the change calls with untrusted input is part of the assessment. A plan or
document that leaves the check to the caller settles no security finding: report it unless the
repository shows that check.
