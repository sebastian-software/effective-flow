import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { PILOT_MEASUREMENT_OPERATIONS } from '../src/scripts/pilot-measurement-core.mjs';

// Wiring of the orphaned pilot reservation class into `cleanup`: the tool's eager core only points
// at the lazy fragment `cleanup-pilot-reservations`, which owns the helper calls, the per-item
// confirmation and the refusal outcomes.

const flat = (relative) =>
  readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const cleanup = flat('../src/tools/cleanup.md');
const fragment = flat('../src/shared/cleanup-pilot-reservations.md');

// Invariant: the class is loaded only when the pilot namespace exists, and every phase that
// handles the other classes hands this one to its fragment.
test('cleanup points every phase of the pilot reservation class at its lazy fragment', () => {
  assert.match(
    cleanup,
    /```lazy-include cleanup-pilot-reservations when: Phase 1 step 4 finds the directory `<RUNTIME_STATE_ROOT>\/\.effective-flow\/model-tiering-pilot\/` ```/,
  );
  assert.match(
    cleanup,
    /\*\*Pilot reservations:\*\* when `\.effective-flow\/model-tiering-pilot\/` exists, inventory them as `cleanup-pilot-reservations` defines/,
  );
  assert.match(cleanup, /List pilot reservations as `cleanup-pilot-reservations` defines/);
  assert.match(
    cleanup,
    /\*\*Pilot reservations:\*\* ask and abandon as `cleanup-pilot-reservations` defines/,
  );
  assert.match(cleanup, /pilot reservations by workflow, age, `liveness` and `stale`/);
  assert.match(cleanup, /abandoned pilot reservations/);
  assert.match(cleanup, /pilot-reservation, gate-observation or worktree removal candidates/);
  assert.match(cleanup, /pilot gate observations by mode, age, referenced state and eligibility/);
  assert.match(cleanup, /removed pilot gate observations/);
});

// Invariant: the scope boundary, the rules and the catalog text name the one runtime rewrite the
// class allows, and only through the helper.
test('cleanup names the abandonment in its scope boundary, rules and catalog text', () => {
  assert.match(
    cleanup,
    /no other active runtime file is a cleanup target\. The one current runtime-state rewrite is a confirmed open pilot reservation, which `abandon-reservation` finalizes as `abandoned` instead of deleting it/,
  );
  assert.match(
    cleanup,
    /Close a pilot reservation only through `abandon-reservation`, never by editing its record/,
  );
  assert.match(
    cleanup,
    /or a confirmed `abandon-reservation` or `abandon-observation`, which guard themselves/,
  );
  assert.match(
    cleanup,
    /a confirmed orphaned pilot gate observation removed by `abandon-observation`; no other active runtime file is a cleanup target/,
  );
  assert.match(cleanup, /remove a pilot gate observation only through `abandon-observation`/);
  assert.match(
    cleanup,
    /description: "[^"]*open pilot measurement reservations it abandons through the pilot helper once their session is proven gone or their staleness is confirmed/,
  );
  assert.match(
    cleanup,
    /description: "[^"]*orphaned pilot gate observations it removes through the pilot helper once stale and named by no wisdom file/,
  );
  assert.match(
    cleanup,
    /catalogHint: "[^"]*orphaned planning claims, pilot reservations and pilot gate observations\."/,
  );
});

// Invariant: cleanup never judges orphanhood itself; it offers only a proven-dead or stale item,
// asks per item, warns that a stale run may be live, and keeps every refused item.
test('the fragment offers only proven-dead or confirmed-stale reservations, one at a time', () => {
  for (const operation of ['list-reservations', 'abandon-reservation']) {
    assert.ok(PILOT_MEASUREMENT_OPERATIONS.includes(operation), operation);
  }
  assert.match(fragment, /Cleanup never judges orphanhood itself/);
  assert.match(
    fragment,
    /call `list-reservations` with exactly `runtimeStateRoot` and `repositoryIdentity`/,
  );
  assert.match(
    fragment,
    /An item with `proof: "process-dead"` is a candidate with that proof, one with `stale: true` and no proof a candidate only for explicit stale confirmation; every other item is kept with its `liveness`/,
  );
  // An abandonment interrupted before its receipt drain is offered again to finish it.
  assert.match(
    fragment,
    /A `state: "pending-drain"` item \(`proof: "already-abandoned"`\) is an abandonment interrupted before it drained the run's timing receipts, which close admission for every later run; it is a candidate with that proof/,
  );
  assert.match(
    fragment,
    /provably gone on this host, which needs Linux `\/proc` and the same host binding/,
  );
  // A live recorded parent of a gone session proves nothing: unknown, so the 24-hour path applies.
  assert.match(
    fragment,
    /Only the session itself reads `alive`; with it gone and a recorded parent still running, .* liveness is `unknown`, so after a crash the record usually shows `unknown` and the 24-hour path applies/,
  );
  assert.match(
    fragment,
    /A wrapped call \(contrary to the direct-invocation rule\) can still read `dead` while the session runs when the ancestor chain ends at a pid-namespace boundary or at init, or when more wrapper levels than the two recorded parents lie between the helper and the session/,
  );
  assert.match(fragment, /A stale reservation may still belong to a live long run/);
  // An open gate observation is no longer left to discarding the generation.
  assert.doesNotMatch(fragment, /never offered|clears only by/);
  assert.match(fragment, /ask once per candidate, never for all at once/);
  const asks = [...fragment.matchAll(/```ask (.*?)```/g)].map(([, body]) => body);
  assert.equal(asks.length, 2);
  assert.match(asks[0], /when: a pilot reservation is listed as a candidate; ask once per item/);
  assert.match(asks[0], /the run may still be live/);
  assert.match(asks[0], /label: Abandon .* label: Keep/);
  assert.match(
    fragment,
    /call `abandon-reservation` with exactly `runtimeStateRoot`, `repositoryIdentity`, `generationId` \(from the listing\), `itemId`, `recordDigest`, `confirmation: true` and either the item's `"proof"` \(`"process-dead"` or `"already-abandoned"`\) or `"confirmStale": true`/,
  );
  assert.match(
    fragment,
    /`INVALID_STATE` \(the proof or staleness no longer holds\), `STALE_REVIEW` \(the record changed\), `NOT_FOUND` \(already closed\) and every other error keep it/,
  );
  assert.match(fragment, /never `itemId`, `recordDigest` or another payload value/);
  assert.match(fragment, /the next cleanup run lists it as `pending-drain`/);
});

// Invariant: cleanup offers an open gate observation only when the helper lists it eligible (stale,
// named by no wisdom file, outside a generation under review), keeps a referenced one for its merge-gate session, asks per item
// with the liveness and survivorship warning, and never shows its identity or a wisdom file name.
test('the fragment offers only eligible gate observations, one at a time, and points referenced ones to their session', () => {
  for (const operation of ['list-observations', 'abandon-observation']) {
    assert.ok(PILOT_MEASUREMENT_OPERATIONS.includes(operation), operation);
  }
  assert.ok(fragment.includes('### Open gate observations'));
  const section = fragment.slice(fragment.indexOf('### Open gate observations'));
  assert.match(
    section,
    /call `list-observations` with exactly `runtimeStateRoot` and `repositoryIdentity`/,
  );
  assert.match(section, /Only an `eligible: true` item is a candidate/);
  assert.match(
    section,
    /`eligible` \(older than 24 hours, named by no wisdom file, a valid or missing capability file, a generation not under review\)/,
  );
  assert.match(section, /"capability file invalid" or "generation under review"/);
  assert.match(
    section,
    /A `referenced: true` item is kept: it is still named by a merge-gate wisdom file, so stopping or resuming the possibly suspended merge-gate sessions the presence-marker class lists finalizes it; never link a session to an observation/,
  );
  assert.match(section, /one unreadable wisdom file blocks every observation removal/);
  assert.match(
    section,
    /Never show `itemId`, `recordDigest`, an observation id or a wisdom file name/,
  );
  // Survivorship: aggregates count only observed endings once an orphan is removed.
  assert.match(
    section,
    /A removed observation is missing from the aggregates, which then count only observed endings, while orphans skew toward failed, blocked or manually merged gate runs/,
  );
  assert.match(section, /Discarding the generation stays the last resort/);
  const asks = [...section.matchAll(/```ask (.*?)```/g)].map(([, body]) => body);
  assert.equal(asks.length, 1);
  assert.match(asks[0], /when: an open gate observation is listed as eligible; ask once per item/);
  assert.match(asks[0], /A merge-gate run still working without a suspension cannot be ruled out/);
  assert.match(
    asks[0],
    /missing from the pilot aggregates, which then count only observed endings/,
  );
  assert.match(asks[0], /label: Abandon .* label: Keep/);
  assert.match(
    section,
    /call `abandon-observation` with exactly `runtimeStateRoot`, `repositoryIdentity`, `generationId` \(from the listing\), `itemId`, `recordDigest` and `confirmation: true`/,
  );
  assert.match(
    section,
    /`INVALID_STATE` \(a proof no longer holds, or the generation is under review\), `STALE_REVIEW` \(the record changed\), `NOT_FOUND` \(already finalized or removed\) and every other error keep it/,
  );
  assert.match(
    section,
    /count removed observations, referenced ones kept for their session, and other kept ones/,
  );
});
