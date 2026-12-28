// Contract of `shared/concept-run-rules.md`, the owning fragment of an unattended concept run: one
// named check per run rule, the tie between the helper's concept-run sites and the site table, the
// lazy loading of the rules, and the consumers that must stay readers of a person's approval only.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { CONCEPT_RUN_SITES } from '../src/scripts/autopilot-core.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');
const flat = (value) => value.replace(/\s+/g, ' ');
const read = (path) => readFileSync(join(SRC, path), 'utf8');
const RULES = read('shared/concept-run-rules.md');

// The flattened body of one `###` section of the rules.
function section(title) {
  const start = RULES.indexOf(`### ${title}\n`);
  assert.notEqual(start, -1, `the rules have the section "${title}"`);
  const end = RULES.indexOf('\n### ', start + 4);
  return flat(RULES.slice(start, end === -1 ? undefined : end));
}

function states(title, ...parts) {
  const body = section(title);
  for (const part of parts) assert.ok(body.includes(part), `${title}: ${part}`);
}

// Invariant: the concept is read only from the run's fixed copy, so an edit of the working file
// during a run changes nothing, and a failed read stops before any scoring.
test('rule: the fixed concept copy is the only source', () => {
  states(
    'Concept source',
    'concept-run-approval.mjs concept-read',
    'Read the concept text only from the absolute path the call returned, never from the working concept file',
    'stops the package before any scoring with a `concept-boundary` blocker',
  );
});

// Invariant: a planning run writes no runtime state; its block is a blocking open point.
test('rule: a block while planning is a blocking open point', () => {
  states(
    'Blocked package',
    'A planning run writes no runtime state',
    'blocking open point that names `concept-boundary`',
    '`Revision required`',
    'the Automation caller then records the blocker',
  );
});

test('rule: a non-goal of the concept is never contradicted', () => {
  states(
    'Boundary and extension',
    'never contradict a non-goal of the concept',
    'A package that cannot be done without that is blocked with `concept-boundary`',
  );
});

// Invariant: a plan beyond the concept is reduced once; only the separate reviewer accepts it, and
// the observer approval records it, never a scored decision.
test('rule: an extension is reduced once and confirmed by the separate reviewer', () => {
  states(
    'Boundary and extension',
    'reduced once and checked again',
    'only when the separate reviewer confirms that no option inside the concept works',
    '`extension-unavoidable`',
    'It is no scored decision',
  );
});

// Invariant: the check itself has one owner, and the deep review, whose payload names no concept,
// gets its limit from the rules that a concept run loads.
test('rule: the check has its own owner and the deep review never widens the plan', () => {
  states(
    'Boundary and extension',
    "`concept-plan-check` owns the reviewer's brief, its verdicts and what each one causes",
    'the deep plan review never widens a checked plan again',
    'becomes a blocking open point that names `concept-boundary`',
  );
});

// Invariant: effects outside the repository are never started without the concept naming them.
test('rule: effects are never started, tests and CI included', () => {
  states(
    'Effects outside the repository',
    'Check these limits before any scoring',
    'transfer data, cause costs or delete data',
    'never started unless the concept names the effect',
    'Tests and CI count as starting it',
  );
});

test('rule: CI, deployment and release configuration change only when named', () => {
  states(
    'Effects outside the repository',
    'CI, deployment and release configuration changes only when the concept names that change',
  );
});

test('rule: an unnamed package stays within the registry, version and script limits', () => {
  states(
    'Effects outside the repository',
    "only from the project's existing registry, with a fixed version and without install scripts",
    'also one that is no new required dependency',
    'When no way within these limits remains, the package is blocked with `concept-boundary`',
  );
});

// Invariant: both scoring leaves get the sentence; the scored contract only points to it.
test('rule: the smaller change scores higher in both scoring rounds', () => {
  states(
    'Smallest change',
    'to the scoring leaf and to the re-score leaf',
    'An option that meets the concept with a smaller change scores higher, and in a tie round the smaller option ranks higher.',
  );
  const scored = flat(read('shared/scored-decisions.md'));
  assert.ok(
    scored.includes(
      'In a concept run both briefs also carry the sentence of `concept-run-rules` "Smallest change"',
    ),
  );
  assert.doesNotMatch(scored, /meets the concept with a smaller change/);
});

test('rule: a material change is never scored past', () => {
  states(
    'Material change',
    "is never scored past; it stops the package's run",
    'the plan is then revised and approved anew',
    'outside it, "Extension" above applies first',
    'never a second entry gate in the stopped one',
  );
});

test('rule: starting a concept run is the consent to threads and publication', () => {
  states(
    'Consent by starting',
    "the user's consent to the run's threads and to the publication of its concept, plans and report",
    'Each text still passes the existing content check',
  );
});

test('rule: a launched thread acts only through its one-time dispatch', () => {
  states(
    'Consent by starting',
    'only through its one-time dispatch, the `Concept run package:` line of its own invocation',
    'without a match it does nothing',
  );
});

test('rule: the three outcomes of a content finding', () => {
  states(
    'Consent by starting',
    'a finding in the concept stops the run',
    'a finding in a plan blocks that package',
    'a finding in the report omits the text and names the omission',
  );
});

// The flattened bullet of one site under "Unclear consent".
function siteBullet(site) {
  const lines = RULES.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`- **${site}:**`));
  assert.notEqual(start, -1, `the rules define ${site}`);
  let end = start + 1;
  while (end < lines.length && lines[end].startsWith('  ')) end += 1;
  return flat(lines.slice(start, end).join('\n'));
}

// Invariant: code with an outside effect is always a marked decision: the effects rule sends
// it to its own site or else S-CRC, and the definition of S-CRC covers exactly that case besides an
// unlisted consent question.
test('rule: outside-effect code without a site of its own is decided at S-CRC', () => {
  states(
    'Effects outside the repository',
    'the decision that adds it is marked, at its own site or else at S-CRC',
  );
  const crc = siteBullet('S-CRC');
  for (const part of [
    /asks for the user's agreement and has no row in the site table/,
    /\bor\b[^.]*add(s|ing)? code/,
    /effect outside the repository/,
    /no site of its own, also when the concept names the effect/,
  ]) {
    assert.match(crc, part);
  }
  states('Unclear consent', 'Two sites cover this:');
  assert.doesNotMatch(section('Unclear consent'), /exactly two cases/);
  // The scored contract routes the same decision there, in its procedure and in the site row.
  const scored = read('shared/scored-decisions.md');
  assert.ok(
    flat(scored).includes('S-CRD and S-CRC take the questions and the decisions to add code'),
  );
  const row = scored.split('\n').find((line) => line.startsWith('| S-CRC'));
  assert.match(row, /without its own site to add code with an outside effect/);
});

// Invariant: a dependency that a binding constraint forbids never becomes the only, marked option of
// a concept run; without another way the package is blocked.
test('rule: a forbidden dependency is never an option in a concept run', () => {
  states(
    'Effects outside the repository',
    'a dependency that a binding constraint forbids is never an option',
    'When no way within these limits remains, the package is blocked with `concept-boundary`',
  );
  assert.ok(
    flat(read('shared/new-required-dependency.md')).includes(
      '"Binding constraints" keeps applying: a forbidden dependency is never offered.',
    ),
  );
});

// Invariant: an unnamed dependency without an alternative is a marked decision inside the effect
// limits and `concept-boundary` outside them, with no blocking open point; the rules own these
// outcomes, and every other unattended run keeps the open point.
test('rule: an unnamed dependency without an alternative is marked or blocked', () => {
  states(
    'Unclear consent',
    '**S-CRD:** an unnamed new required dependency without a workable alternative',
    'take the best-scored option, mark it and continue',
    'never "block the package"',
    'a single option is allowed and is still scored',
    'stay blockers',
  );
  assert.match(siteBullet('S-CRD'), /dependency-free alternative takes the alternative/);
  assert.match(siteBullet('S-CRD'), /no blocking open point/);
  states(
    'Effects outside the repository',
    'When no way within these limits remains, the package is blocked with `concept-boundary`',
  );
  const dependency = flat(read('shared/new-required-dependency.md'));
  for (const part of [
    "Only when the run's `run-check` returned `data.conceptRun` (`concept-run-rules`)",
    '`Named in the approved concept (<concept>, <section>)`',
    '`concept-run-rules` "Effects outside the repository" and "Unclear consent" replace',
    'Unscored unattended runs record a blocking open point',
  ]) {
    assert.ok(dependency.includes(part), part);
  }
  // The second value is the marked decision's, and names its site.
  assert.match(dependency, /`Continued, needs the user's decision \(<site>\)`[^;.]*S-CRD/);
  const unattended = flat(read('shared/unattended-planning.md'));
  assert.match(
    unattended,
    /with none, no scoring leaf starts and the item becomes a blocking open point/,
  );
  assert.match(unattended, /Exception: in a concept run, "Concept runs" of that file decides/);
});

// Invariant: after a stop the plan needs a new observer approval and a fresh package ledger; the
// rules own that, the gate fragment points to them.
test('rule: a stopped package restarts with a new observer approval and a fresh ledger', () => {
  states(
    'Material change',
    'a new observer approval and a fresh package ledger, never a second entry gate in the stopped one',
  );
  const gates = read('shared/autopilot-intent-gates.md');
  const start = gates.indexOf('### Concept run\n');
  assert.notEqual(start, -1);
  const concept = flat(gates.slice(start, gates.indexOf('\n### ', start + 4)));
  assert.ok(
    concept.includes('`concept-run-rules` "Material change"'),
    'the gates point to the rules for how the package goes on',
  );
});

// Invariant: the helper's concept-run sites are exactly the rows of the site table that belong to
// concept runs, each anchored in the rules.
test('the concept-run sites of the helper are the site rows of the rules', () => {
  const rows = read('shared/scored-decisions.md')
    .split('\n')
    .filter((line) => line.startsWith('| S-'))
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter(([, , file]) => file === 'src/shared/concept-run-rules.md');
  assert.deepEqual(rows.map(([, site]) => site).sort(), [...CONCEPT_RUN_SITES].sort());
  for (const [, site, , anchor, kind] of rows) {
    assert.ok(flat(RULES).includes(anchor), `${site}: anchor is literal in the rules`);
    assert.equal(kind, '`scored`', site);
    assert.ok(section('Unclear consent').includes(`**${site}:**`), site);
  }
});

const markdownSources = () =>
  readdirSync(SRC, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith('.md'));

// Invariant: the rules are paid for only by a concept run: one lazy pointer gated on
// `data.conceptRun`, and no eager include anywhere.
test('the rules load only through the lazy include on data.conceptRun', () => {
  const eager = [];
  const lazy = [];
  for (const path of markdownSources()) {
    const text = read(path);
    if (/^```include\nconcept-run-rules\n/m.test(text)) eager.push(path);
    for (const match of text.matchAll(
      /^```lazy-include\nconcept-run-rules\nwhen: ([^\n]+)\n```$/gm,
    )) {
      lazy.push([path, match[1]]);
    }
  }
  assert.deepEqual(eager, []);
  assert.deepEqual(lazy, [
    [
      join('shared', 'scored-decisions.md'),
      'that `run-check` call returned `data.conceptRun`; read it before any scoring',
    ],
  ]);
});

// The eager core of a tool: its source and every transitive ```include.
function eagerCore(path, seen = new Set()) {
  if (seen.has(path)) return seen;
  seen.add(path);
  for (const match of read(path).matchAll(/^```include\n([^\n]+)\n```/gm)) {
    eagerCore(join('shared', `${match[1].trim()}.md`), seen);
  }
  return seen;
}

test('no tool eager core includes the rules', () => {
  const tools = markdownSources().filter((path) => path.startsWith('tools'));
  assert.ok(tools.length > 10);
  for (const tool of tools) {
    assert.equal(eagerCore(tool).has(join('shared', 'concept-run-rules.md')), false, tool);
  }
});

// Invariant: the observer approves requirement deltas only after their precheck, and its approval
// outlives the run for exactly one gate, the push to the run's pull request.
test('rule: plans with requirement deltas need their precheck, and only publication accepts a closed run', () => {
  states(
    'Observer approval',
    'must pass their precheck against its Base branch',
    "`APPROVAL_REFUSED` carries the precheck's code",
    "`publication` is `pre-delivery` for a push to the run's pull request",
    'a closed run and a changed concept still count',
  );
  assert.doesNotMatch(RULES, /requirement-deltas-unsupported/);
});

// The helpers that admit something on a person's approval, with the call each one decides by. The
// squash check and the merge check live in `plan-approval-core.mjs` and are used by the merge check
// of the requirement deltas.
const PERSON_ONLY = Object.freeze({
  'plan-approval verify': ['plan-approval.mjs', /verify/],
  'squash check and merge check': [
    'requirement-deltas-merge-core.mjs',
    /verifyMergePlanApproval[\s\S]*verifySquashPlanReceipt|verifySquashPlanReceipt[\s\S]*verifyMergePlanApproval/,
  ],
  'plan gate of an issue': ['issue-plan-core.mjs', /planApprovalOperation\('verify'/],
  'issue mirror': ['issue-state-sync-forge-core.mjs', /planApprovalOperation\('verify'/],
  foundation: ['foundation-core.mjs', /planApprovalOperation\(\s*'verify'/],
});

// The code of a script without its comment lines, so prose naming the observer helper is no hit.
const code = (file) =>
  readFileSync(join(SRC, 'scripts', file), 'utf8').replace(/^\s*\/\/.*$/gm, '');

// Invariant: no person-only consumer can read an observer approval: each decides by
// `plan-approval`, and neither it nor the approval core imports or names the observer helper, the
// autopilot ledger's helper, their store or the ledger field. Only direct imports say something
// here: the core already reaches `autopilot-core.mjs` indirectly through the remote tracker.
test('person-only consumers cannot read an observer approval', () => {
  for (const [consumer, [file, call]] of Object.entries(PERSON_ONLY)) {
    assert.match(code(file), call, `${consumer}: decides by plan-approval`);
    for (const module of [file, 'plan-approval-core.mjs']) {
      assert.doesNotMatch(
        code(module),
        /(?:from\s+|import\(\s*)['"]\.\/(?:concept-run-approval|autopilot-core)|observerApproval|['"/]concept-runs\b/,
        `${consumer}: ${module}`,
      );
    }
    if (file !== 'plan-approval.mjs') {
      assert.match(code(file), /from '\.\/plan-approval-core\.mjs'/, consumer);
    }
  }
});

// Invariant: besides its own pair, only the autopilot helper, the delivery of a concept run and the
// helper that writes its record import the observer approval, so a new consumer has to be judged here.
test('only the autopilot helper and the two concept run helpers import the observer approval', () => {
  const scripts = join(SRC, 'scripts');
  const importers = readdirSync(scripts)
    .filter((file) => file.endsWith('.mjs'))
    .filter((file) =>
      /from '\.\/concept-run-approval(-core)?\.mjs'/.test(
        readFileSync(join(scripts, file), 'utf8'),
      ),
    )
    .sort();
  assert.deepEqual(importers, [
    'autopilot-core.mjs',
    'concept-delivery-core.mjs',
    'concept-run-approval.mjs',
    'concept-run-core.mjs',
  ]);
});
