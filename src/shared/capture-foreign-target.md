## Foreign capture target

This fragment carries `{{SKILL:capture}}`'s target proposal for a draft whose drafting leaf
returned `owner.kind: "foreign"`. The proposal comes from session input and repository context,
which may hold third-party text, so it only decides which question is asked.

Order per draft, strict: probe, question, `context-read`, redraft, `build`. At most three distinct
foreign repositories per run. Once three are confirmed, a confirmed repository stays on offer and
`context-read` reuses its context; compare the normalized slug, or the probe's returned
`repository`, case-insensitively with the confirmed ones. Report any other proposal and give that
draft the current-target gate.

**Probe.** Call `target-probe` with `{cwd, visibility, target:{kind:"forge", repository:{host,
owner, repository}}}`, adding the run's `target.provider` override if any; never pass a provider
for the proposed repository. It writes no file. `offered: false` with `reason` (`current-target`,
`unsupported-host`, `archived`, `issues-disabled`) or a failed envelope: report the reason and
ask the current-target gate without the foreign option; `current-target` asks nothing extra.
Otherwise retain its `repository`, `viewer`, `baseSha`, `forgeLanguage`, `originVisibility`,
`targetVisibility` and `notices`, and show the notices with the question.
`origin-canonical-unverified` means the origin's current name could not be read: identity
protection and same-target detection use the remote slug only.

**Question.** Show the proposed host and owner/repository, the leaf's evidence, the forge
language with its source, the authenticated viewer and both visibilities, as
`<origin> → <target>` when the origin is `private` or `unknown`. For a repository already
confirmed in this run, show its context's `forgeLanguage` and `baseSha` instead of the probe's
and offer no language override; Other target may still name another repository; Do not create
stays available.

```ask
when: a foreign target probe returned offered: true for this draft
header: Target
question: File this draft in the proposed repository, name another target, or do not create it?
type: options
options:
  - label: Create there
    description: Redraft for that repository and preview it against its own labels and duplicates
  - label: Other target
    description: Name owner/repo, host/owner/repo or the current target
  - label: Do not create
    description: Write nothing for this draft and repeat it in chat
```

No answer means Do not create. **Other target:** ask in one free-text follow-up for the target;
no answer means Do not create. A bare `owner/repo` resolves to the proposed host; the current
target returns the draft to the current-target gate. For a repository not yet confirmed, a language
alone (`de` or `en`) keeps the proposed repository and goes straight to `context-read` with that
`language`. For a confirmed repository, report that its language is fixed for this run and ask the
question again without a new probe. A named repository
runs the same probe and is asked once more. Once the cap is reached, accept only the current target
or a confirmed repository.

```ask
when: the user named another repository and its probe returned offered: true
header: Target
question: File this draft in the repository you named, or do not create it?
type: options
options:
  - label: Create there
    description: Redraft for that repository and preview it against its own labels and duplicates
  - label: Do not create
    description: Write nothing for this draft and repeat it in chat
```

**Context.** After Create there, call `context-read` with `{cwd, runtimeStateRoot, visibility,
target:{kind:"forge", repository}, runId, baseSha}` from the probe, plus `language` for a user
override. The helper reuses an existing context for the same repository and allocates a new
`context-<runId>-t<n>.json` only for a new one. Base and language are fixed per repository for the
run: for a confirmed repository send neither `baseSha` nor `language`, since a differing value is
refused. Show the returned `notices`. A failure is reported; the draft falls back to the
current-target gate.

**Redraft** once with the `capture/draft` leaf in the context's `forgeLanguage` with its returned
`labels`; this is not the user's one revision. A foreign body carries no guessed target paths:
Current state only for concrete target paths named in the input, as plain path tokens (no
sections, symbols or line ranges). Without a public origin in standard mode, it carries no origin
`owner/repo` in any form; never checkout or runtime paths, nor unqualified `#N`, `GH-N` or `!N`.

**Build and preview.** Call `build` with that `contextFile` and `verified` path tokens; `baseSha`
and `language` come from the context and a different input is rejected. The helper checks the
paths at the target base through `repository-paths-check` and seals the result. Show each
preview's `destination` (host, owner/repository, viewer and both visibilities) with the preview.
Lower-confidence `origin-name` warnings need acknowledgement like any other. In hidden mode, a
foreign target is create-only and the viewer must verify; the tool-name and label filters apply
to the current target only. Standard mode keeps Comment on candidate.

**Revise** keeps the same context, base and language and skips the reference-check leaf; `build`
checks new path tokens. A revision cannot change the target. At the disclosure gate, the live
visibility read wins; when it differs from the sealed value, show the more public one.
