## Approval view

- **Outcome.** Maintain a short entry file, glossary and architecture overview so people and
  agents can find the current system state. Keep capability specs for selected domain rules,
  legal duties and external interfaces. Code and its approved spec changes land together.
- **Human approval.** Approve the intent in a short view. The evidence binds that view and
  the exact requirement changes, including scenarios. An authenticated confirmation in a
  plan PR also works for a solo maintainer running autopilot on another machine.
- **Unattended implementation.** A verified approval permits a deliberately authorized run to
  carry the plan to a draft PR. Existing checks stay in force. A material change of intent
  requires fresh approval even if discovered during implementation or PR iteration.
- **Parallel work.** Published plans are visible across checkouts. Local drafts stay local.
  The plan review reports visible overlaps. Each affected delivery verifies its deltas
  against the current delivery target even when Git can merge the changes cleanly.
- **Issues.** Plans live in files. Issues link to published plans and mirror their progress.
  Human-facing labels have configurable names without a prefix. A final verdict closes the
  issue with a reason. The standalone `open-plans` tool goes away.
- **First project.** Foundation turns an elaborated, human-approved concept into project
  documents and a first plan. Proposed behavior becomes current when it is delivered.
- **Upgrade.** All changes ship in 2.0. Existing projects migrate forward once using
  `flow-upgrade`. The initial specs contain only evidenced or explicitly confirmed
  commitments. Normal repositories activate on confirmed merge. Hidden repositories
  activate on durable local confirmation and installation.
- **Acceptance.** Effective Flow and either relanto or recensor exercise orientation before and
  after migration, approval from the short view, and unattended delivery to the same draft PR.
- **Scope.** Implementation approval remains with the technical checks and any existing forge
  policy. OpenSpec compatibility, a hosted approval UI and stacked PRs are outside 2.0.
