## PR wake results in cleanup

Background pull-request wake results (`.effective-flow/pr-wake/<wait-id>.json`, digests only) are
a ninth class. The run that started a wake consumes its own file through `pr-wake-result`; a file
stays behind when that run ended or was stopped first. A file is orphaned once no wisdom file names
its wait id (`referenced: false`); a named one (`true`) belongs to a possibly suspended run, and
`unknown` means a wisdom file was unreadable. Age never decides.

```include
helper-call-shape
```

- **Inventory (Phase 1 step 4):** call
  `node <skill-root>/scripts/effective-flow-state.mjs pr-wake list <<< '{"cwd":"<RUNTIME_STATE_ROOT>"}'`.
  A file with `removable: true` is a candidate; every other one, and each `unexpected` entry, is
  kept with its `referenced` state.
- **Dry run (Phase 4 step 7):** list candidates by wait id, size and age; kept files with their
  reason, not offered.
- **Confirmation (Phase 5):** ask once for all listed candidates.

```ask
when: there is at least one orphaned pull-request wake result listed as a removal candidate
header: Wake results
question: Remove the orphaned pull-request wake results listed in the dry run, which no wisdom file names?
options:
  - label: Remove all listed
    description: Remove every listed file that no wisdom file names when it is checked again
  - label: Keep all
    description: Remove no file; each stays for a later cleanup run
```

- **Execution (Phase 5):** send the confirmed wait ids (at most 64) in one call
  `node <skill-root>/scripts/effective-flow-state.mjs pr-wake prune <<< '{"cwd":"<RUNTIME_STATE_ROOT>","waitIds":["<wait-id>"]}'`.
  The helper re-checks each file and removes it only while still no wisdom file names it
  (`removed`); `referenced`, `wisdom-unreadable`, `missing`, `not-regular` and `changed` files
  stay. Remove a wake result only through `pr-wake prune`.
