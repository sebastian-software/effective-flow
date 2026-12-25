# Supported forges

## Status

Active

## Context

Effective Flow was developed mainly against GitHub and Forgejo. The maintainer has since moved from
Forgejo to Gitea. Gitea and Forgejo share one adapter: the provider named `forgejo`, driven through
the Gitea CLI `gt`, which was verified against a Gitea instance and not against a Forgejo one. The
two forges also differ in places, for example in the review-thread write routes that Gitea declares
and Forgejo does not. Without a stated priority, each forge change has to weigh a forge nobody here
runs any more.

## Decision

GitHub and Gitea are the first-class forges. Forgejo is no longer considered.

- **First-class** means that a forge-facing change is designed, tested and documented for both
  GitHub and Gitea. A capability one of them lacks is an explicit, documented limitation with a
  defined fallback, never an unstated gap.
- **Forgejo gets no consideration.** No design is adapted to it, no new test or evaluation covers
  behavior specific to it, and a defect that occurs only on Forgejo is not fixed. A Forgejo instance
  may keep working through the shared adapter, without any promise.
- **The identifier `forgejo` stays.** It is the technical name of the Gitea adapter: in
  `tracker.remoteToolOverride`, in the helpers' `provider` value and in file names such as
  `remote-tracker-forgejo-core.mjs`. There is no `gitea` value. Renaming it would change the
  configuration and helper contract and needs its own decision.
- **Reading existing sources.** Prompt text, code comments and older decisions that say "Forgejo"
  describe the shared adapter. Read them as Gitea unless they contrast the two. Such a passage is
  aligned when it is next edited, not in a sweep.

## Consequences

- Existing Forgejo-specific code paths and tests may stay until a change touches them. Removing one
  needs no replacement, as long as the Gitea behavior stays covered.
- Fallbacks chosen by probed capability, such as the one for instances without review-thread write
  routes, stay valid: they depend on what an instance declares, not on its name.
- Users on Forgejo lose a supported target without a migration path inside Effective Flow.

## Review triggers

Review this living decision when the provider identifier is to be renamed or a separate `gitea`
value is added, when Gitea and Forgejo diverge so far that the shared adapter no longer fits, or
when another forge should become first-class.

## References

- [Remote tracker](../user-guide/remote-tracker.md)
- [Forge adapter for Gitea](../../src/scripts/remote-tracker-forgejo-core.mjs)

This is a living decision. Update this file in place when the current policy changes; repository
history preserves earlier states.
