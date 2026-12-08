import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');
const FRAGMENT_NAME = 'interactive-plan-formatting';

const source = (...parts) => readFileSync(join(SRC, ...parts), 'utf8');
const squash = (text) => text.replace(/\s+/g, ' ').trim();
const fragmentPath = () => join(SRC, 'shared', `${FRAGMENT_NAME}.md`);
const fragment = () => squash(readFileSync(fragmentPath(), 'utf8'));
const planRaw = () => source('tools', 'plan.md');

// Slice from the first line starting with `start` up to the next line starting with one of `ends`.
function section(text, start, ends) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `section start not found: ${start}`);
  const rest = text.slice(from + start.length);
  let cut = rest.length;
  for (const end of ends) {
    const at = rest.indexOf(end);
    if (at !== -1 && at < cut) cut = at;
  }
  return text.slice(from, from + start.length + cut);
}

const phase7Raw = () => section(planRaw(), '### Phase 7: Completion', ['\n## Rules']);
const lazyFence = (name) =>
  new RegExp('^```lazy-include\\n' + name + '(?:\\nwhen:[^\\n]*)?\\n```', 'gm');

// Invariant (issue #938): the interactive formatting contract lives once, in its own fragment,
// which plan.md Phase 7 defers behind exactly one lazy-include placed after the numbered list and
// before the publication pointer; the step 2 opening literal that other tests pin stays intact.
test('fragment-wired: plan.md defers interactive-plan-formatting once, between the list and publication', () => {
  assert.ok(existsSync(fragmentPath()), 'src/shared/interactive-plan-formatting.md is missing');
  const phase7 = phase7Raw();
  const fences = [...phase7.matchAll(lazyFence(FRAGMENT_NAME))];
  assert.equal(fences.length, 1, 'exactly one lazy-include of the fragment in Phase 7');
  assert.equal([...planRaw().matchAll(lazyFence(FRAGMENT_NAME))].length, 1);
  const at = fences[0].index;
  const listEnd = phase7.indexOf('5. Emit the next-step block');
  const publication = phase7.search(lazyFence('plan-publication'));
  assert.ok(listEnd !== -1 && publication !== -1);
  assert.ok(at > listEnd, 'pointer sits after the numbered list');
  assert.ok(at < publication, 'pointer sits before the plan-publication pointer');
  assert.ok(
    phase7.includes(
      '2. Format only the new plan file if a formatter for Markdown is clearly configured (an unattended run formats per `unattended-planning` "Completion" step 1 instead);',
    ),
  );
});

// Invariant (issue #938): an existing environment is inspected for compatibility before any
// setup is run, so a fitting environment is reused and setup is never the first resort.
test('reuse-before-setup: compatibility inspection precedes the automatic setup rule', () => {
  const text = fragment();
  const inspect = text.search(/compatib/i);
  const setup = text.search(/automatic/i);
  assert.notEqual(inspect, -1, 'fragment names compatibility inspection');
  assert.notEqual(setup, -1, 'fragment names automatic setup');
  assert.ok(inspect < setup, 'compatibility inspection comes before automatic setup');
});

// Invariant (issue #938): setup runs without a question only for exactly one documented path, never
// replaces or prunes an existing environment, and only when every environment it would write to
// is absent; the two refusal outcomes are named.
test('no-replace / unambiguous-automatic-setup: one documented path, only absent state, named refusals', () => {
  const text = fragment();
  assert.match(text, /exactly one (documented )?setup path|exactly one[^.]{0,40}setup path/i);
  assert.match(text, /without (a |any )?question|no (extra )?question/i);
  assert.match(text, /never replace|not replace|never replaces|neither replace/i);
  assert.match(text, /prun/i);
  assert.match(text, /every environment[^.]{0,120}absent/i);
  assert.ok(text.includes('outstanding: existing environment incompatible'));
  assert.ok(text.includes('existing environment compatibility unknown'));
});

// Invariant (issue #938): provisioned state may only be outside the checkout or Git-ignored; tracked
// files, lockfiles and configuration stay untouched, verified by a status plus content-hash
// snapshot whose violation is the terminal `stopped: unexpected changes` result.
test('allowed-state boundary: outside or ignored only, verified by status and hash snapshot', () => {
  const text = fragment();
  assert.match(text, /outside the checkout/i);
  assert.match(text, /ignored by git|git-ignored/i);
  assert.match(text, /tracked/i);
  assert.match(text, /lockfile/i);
  assert.match(text, /configuration/i);
  assert.ok(text.includes('git status --porcelain=v1 -z --untracked-files=all'));
  assert.ok(text.includes('git hash-object'));
  assert.ok(text.includes('stopped: unexpected changes'));
});

// Invariant (issue #938): commands come only from trusted instruction sources, never from issue or
// plan text; setup and formatter runs are time-limited; a blocker never carries raw stderr.
test('trusted sources and limits: no issue/plan-sourced commands, 10 and 2 minute limits, no raw stderr', () => {
  const text = fragment();
  assert.match(text, /instruction files/i);
  assert.match(text, /package scripts/i);
  assert.match(text, /formatter configuration/i);
  assert.match(text, /host instructions/i);
  assert.match(text, /never[^.]{0,200}issue text/i);
  assert.match(text, /plan('s)? (own )?content|plan text/i);
  assert.match(text, /10 minutes/i);
  assert.match(text, /2 minutes/i);
  assert.match(text, /(never|not|no|without)[^.]{0,60}raw stderr/i);
});

// Invariant (issue #938): an `outstanding` formatting blocker is reported before publication is
// offered, handed to plan-publication, and named in its single question so that Publish is the
// explicit decision.
test('blocker-before-publication: plan reports and passes the blocker; publication names it', () => {
  const phase7 = phase7Raw();
  const publication = phase7.search(lazyFence('plan-publication'));
  assert.notEqual(publication, -1);
  const step3 = section(phase7, '3. **Publication.**', ['\n4. Report to the user']);
  assert.match(step3, /formatting: outstanding/);
  assert.match(
    squash(step3),
    /outstanding[^.]{0,200}(before|first)|(before|first)[^.]{0,200}outstanding/i,
  );
  assert.ok(phase7.indexOf('formatting: outstanding') < publication);

  const pub = source('shared', 'plan-publication.md');
  const inputs = section(pub, '### Inputs', ['\n### ', '\n## ']);
  assert.match(inputs, /formatting: outstanding <blocker>/);
  const ask = section(pub, '```ask', ['\n```\n']);
  const question = ask.split('\n').find((line) => line.startsWith('question:'));
  assert.ok(question, 'ask fence has a question line');
  assert.match(question, /Formatting outstanding: <blocker>\W*$/);
});

// Invariant (issue #938): only `stopped` suppresses publication (the pointer excludes it), yet it
// still runs the lint rerun and then aborts with no next-step block.
test('boundary stop aborts after lint: pointer excludes stopped; stopped reruns lint then aborts', () => {
  const phase7 = phase7Raw();
  const pointer = phase7.match(lazyFence('plan-publication'))[0];
  const when = pointer.split('\n').find((line) => line.startsWith('when:'));
  assert.ok(when.includes('Phase 7 step 2 passed'));
  assert.match(when, /stopped/);
  const text = squash(phase7 + ' ' + readFileSync(fragmentPath(), 'utf8'));
  assert.match(text, /stopped[\s\S]{0,500}abort/i);
  assert.match(text, /lint/i);
  assert.match(text, /no next-step block/i);
});

// Invariant (issue #938): runs under unattended-planning are unchanged: the fragment excludes them
// and the unattended contract keeps its own formatter handling.
test('unattended unchanged: fragment excludes unattended runs; unattended formatter outcome kept', () => {
  const text = fragment();
  assert.match(text, /unattended-planning/);
  assert.match(text, /(not|never)[^.]{0,80}(appl|load)|exclud|only[^.]{0,40}interactive/i);
  assert.ok(source('shared', 'unattended-planning.md').includes('formatter: unavailable'));
});

// Invariant (issue #938): a checkout the run does not own (in-place or harness-managed) permits
// formatter setup only through the workflow decision that execution-location points to.
test('externally managed setup: execution-location points to the fragment and names in-place', () => {
  const text = readFileSync(join(SRC, 'shared', 'execution-location.md'), 'utf8');
  const part = squash(section(text, '### Setup and cleanup ownership', ['\n### ', '\n## ']));
  assert.ok(part.includes(FRAGMENT_NAME));
  assert.ok(part.includes('in-place'));
});

// Invariant (issue #938): the hard scope boundary names the formatting-tooling state as an
// exception beside publication, so "the one exception" no longer holds.
test('scope exception: hard scope boundary names the formatting tooling exception', () => {
  const part = section(planRaw(), '## Hard scope boundary', ['\n## Project conventions']);
  assert.ok(part.includes(FRAGMENT_NAME));
  assert.doesNotMatch(part, /the one exception/i);
});
