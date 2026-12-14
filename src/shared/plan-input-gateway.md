# Planning gateway for non-empty arguments

Run this gateway before plan inventory, legacy migration, follow-up questions, skill discovery, or
local artifact creation. An issue reference is always planned as one local plan file; there is no
choice of planning target.

```include
apply-source-detection
```

1. Read the project-setup ADR through the shared configuration resolver and determine the concrete
   `<plan.dir>` without changing configuration or runtime state.
2. Use the included source-detection contract and execute **Stage A only** with the resolved
   `<plan.dir>`. Preserve its precedence exactly: in particular, a bare four-digit value is a legacy
   plan reference, never an issue reference. If issue classification outside hidden mode encounters
   an invalid `tracker.mode`, name the key and stop rather than guessing the reference kind.
3. If Stage A returns `issue-reference` outside hidden mode, take its parsed reference list:
   - Exactly one forge issue reference returns the gateway-only result `issue` with its positive
     number and its parsed repository, if any, to `{{SKILL:plan}}`; a forge reference forces
     `remote` for the run regardless of configured tracker mode.
   - Exactly one tool-native identifier or URL of the configured external tool returns the
     gateway-only result `external-issue` with that exact identifier to `{{SKILL:plan}}`.
   - More than one reference, or a list mixing forge and external references, stops with the named
     reason `several-issue-references`: name the parsed references and recommend one
     `{{SKILL:plan}} <reference>` call per issue.

   In hidden mode, only after Stage A returned `issue-reference` or `ambiguous`, parse the complete
   argument with the local helper operation `reference-parse` (`cwd: RUNTIME_STATE_ROOT`,
   `expectedKind: "issue"`); a bare four-digit value without `#` or URL never enters this arm and
   goes to step 4, as step 2 requires. Exactly one forge issue returns `issue` with its number and
   its parsed repository, if any; several forge references stop with `several-issue-references`;
   a parse failure or a non-issue result goes to step 4. The target stays `local`; only the
   read-only forge read of `issue-tracker` rule 1 is allowed.

   Do not inspect tracker state, check claims, create or migrate a plan file, or perform any other
   write before the gateway returns or stops.

4. For `none`, `plan`, `review-report`, or `ambiguous`, do not infer an issue beyond the hidden-mode
   arm of step 3. Return the complete argument to the existing local planning workflow.
   Natural-language requirement text therefore retains the existing local-plan behavior.
