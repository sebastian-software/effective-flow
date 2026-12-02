## Review depth

This rule sets how much review a correction receives after the first review. The loading workflow
names its first review, its further corrections, who performs the re-check and a full pass, and
where its review results go.

### Default coverage

The routed reviewers review the change, then exactly one incorporation pass corrects their
findings. The affected review checks then run once, in this order: the cumulative and delta
render, the floor classification, the orchestrator's evaluation of triggers (a), (b) and (d), the
scoped re-check where no full pass replaces it (defect search only in changed areas no full pass
covers), then one full pass per reviewer on the union of its triggering paths known after the
re-check. A full pass runs only on the paths a trigger or floor hit widens. With no incorporation
pass (no findings), no re-check runs. A user's explicit request for a full re-review is honored as
user-requested depth.

### Delta render

Retain the `currentTree` of the render that fed the first review as `reviewTree`. After the
incorporation pass, render the cumulative diff first, then render again with
`sinceTree: reviewTree`; the delta path list and patch are the **changed areas**. A `reviewTree`
equal to the current tree yields an empty delta, so the re-check only confirms the corrected
findings. A failed render stops the step, as `diff-baseline` requires; a delta render refused
after a successful cumulative render is a failed render too.

Only when no `reviewTree` was retained is the review-input tree unavailable. Then there is no
scoped path: every affected routed reviewer runs a full pass on the cumulative path list, and the
review results record the reason.

### Triggers

A correction triggers a full pass when:

- (a) it changed a file that no corrected finding named — triggering paths: those unnamed files;
- (b) it touched a floor boundary (see "Fixed floor") — triggering paths: the floor-hit files;
- (c) the scoped re-check cannot confirm a corrected finding as resolved — triggering paths: that
  finding's files;
- (d) it changed a recorded assumption, an acceptance criterion, an architecture decision, or public
  behavior — triggering paths: the files that carry the changed contract or behavior.

A triggered full pass runs the routed reviewers of the triggering paths on those paths only, with
the cumulative diff as context. It never repeats the whole review.

Before the re-check starts, the orchestrator decides replacement per reviewer bucket: when the
triggering paths of (a), (b) and (d) cover every path of a reviewer's non-empty delta slice and that
same reviewer runs the full pass on them, the full pass replaces that reviewer's scoped re-check
and delivers its three-part report. An empty delta slice keeps its re-check. An orchestrator-written
re-check is never replaced.

Under partial coverage, the scoped re-check still verifies all of the bucket's corrected findings;
only its defect search narrows to the changed areas no full pass covers. With no triggering path,
the scoped re-check runs unchanged. Where a re-check runs, it runs before the full pass; its newly
triggering paths join that reviewer's one full pass. An unconfirmed finding on an up-front covered
path goes to that full pass for verification, with the finding and its available evidence. A trigger the re-check or a replacing full pass raises
for a path outside full-pass coverage still widens that path to a full pass once; paths a full pass
already covered are never reviewed again.

### Scoped re-check

Unless a full pass replaces it, the re-check verifies each corrected finding and reports any
defect the correction introduced inside the uncovered changed areas. A re-checking reviewer receives
`deltaDiffPath`, its bucket's slice of the delta entries, its corrected findings, and `diffPath` as context. A
finding outside the changed areas names the trigger or floor boundary that justifies it. The
report has three parts. A replacing full pass receives the same re-check inputs alongside its
cumulative-diff context, takes over the duty to name the trigger or floor boundary for a finding
outside its coverage, and returns this report for the bucket. A corrected finding not listed as
verified counts as open evidence and follows the unconfirmed route below. When both passes ran for
one bucket, the review results carry one merged three-part report: "Changed areas" lists the whole
bucket's delta slice. Start "Verified findings" and "Open evidence" from the re-check, then
reconcile each handed-over finding by ID before routing residuals. If the full pass verifies the
correction with evidence, move the finding from "Open evidence" to "Verified findings" and include
that evidence. A finding the full pass still cannot verify or does not address stays open. The
full pass's own findings go to the residual batch as new defects.

1. **Changed areas:** the bucket's slice of the delta render's paths.
2. **Verified findings:** each corrected finding confirmed as resolved, with its evidence.
3. **Open evidence:** what could not be confirmed; an unconfirmed corrected finding is trigger (c).
   An unconfirmed or unaddressed corrected finding whose files a full pass already reviewed stays
   open evidence and enters the residual batch with status `Open`, never `Fixed`, as a candidate of
   the active slice; a Critical one blocks completion as `current-scope`. It starts no second full
   pass on those paths. On uncovered paths, trigger (c) still widens the finding's files.

An admission-`uncertain` residual keeps its bounded evidence check and its stop or block; it starts
no extra pass.

### Fixed floor

The floor applies to every correction that no later review covers: the incorporation pass, plus
each further correction or containment the loading workflow names. Before such a correction is
accepted, classify each changed path from its path **and** its hunks in the delta patch (`sinceTree`
is the `currentTree` of the last render before the correction) and record per path the boundary
hit, `none`, or `uncertain`. A floor classification of `uncertain` counts as a hit (fail closed).
A generic path decides nothing: an edited authorization check in `utils/` is a hit or `uncertain`,
never `none`. The classification record goes into the loading workflow's review results.

The boundaries:

- security, authentication and authorization;
- secrets and credentials;
- data protection and personal data;
- persistence, schema and migrations;
- destructive or irreversible data operations;
- money and billing;
- public API and cross-module contracts;
- dependency manifests and lockfiles;
- CI, release and delivery configuration.

The list is fixed: changing it is a deliberate rule change, never a per-run reviewer judgment. A
hit is trigger (b), and its full pass covers the hit paths with the reviewer the loading workflow
names for a floor hit.
