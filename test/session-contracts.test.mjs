import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  assertNoUnresolvedEagerIncludes,
  renderBody,
  resolveEagerIncludes,
} from '../build-lib.mjs';

const repositoryRoot = new URL('..', import.meta.url);

// These helpers are a deliberate copy of the block in `test/workflow-contracts.test.mjs`, which is
// how every suite in this directory carries its source-reading helpers. Keep the two copies
// identical: an edit to either one belongs in both.

function source(path) {
  return readFileSync(new URL(path, repositoryRoot), 'utf8');
}

// Slices one Markdown section so a row assertion cannot be satisfied by an
// identically named row that moved into a neighboring (e.g. optional) table.
function section(text, heading, stop = '\n### ') {
  const start = text.indexOf(heading);
  assert.notEqual(start, -1, `missing section heading: ${heading}`);
  const rest = text.slice(start + heading.length);
  const end = rest.indexOf(stop);
  return end === -1 ? rest : rest.slice(0, end);
}

// Slices from an opening marker to a **required** stop marker. `section()` asserts only that its
// heading exists: when a stop string is renamed or removed, `indexOf` returns -1 and
// `slice(start, -1)` silently widens the cut to "everything but the last character", so every
// assertion below it goes vacuous while still reporting success. That is the failure class
// `mergeConditionsAndTail` guards against by hand; this is the reusable form. Both markers are
// kept in the slice, and the stop is searched after the opening so a marker that also appears
// above the section cannot invert the cut.
function boundedSlice(text, start, stop) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `missing opening marker: ${start}`);
  const to = text.indexOf(stop, from + start.length);
  assert.notEqual(to, -1, `missing stop marker: ${stop}`);
  return text.slice(from, to);
}

// First column of every Markdown table row in the given text, compared
// literally so no cell value is reinterpreted as a regular expression.
function firstColumnCells(text) {
  return text
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) => line.split('|')[1].trim());
}

function tableRow(text, cell) {
  const row = text
    .split('\n')
    .find((line) => line.startsWith('|') && line.split('|')[1].trim() === cell);
  assert.ok(row, `missing table row: ${cell}`);
  return row;
}

function ordered(text, ...fragments) {
  let position = -1;
  for (const fragment of fragments) {
    const next = text.indexOf(fragment, position + 1);
    assert.notEqual(next, -1, `missing ordered fragment: ${fragment}`);
    assert.ok(next > position, `fragment is out of order: ${fragment}`);
    position = next;
  }
}

function flat(text) {
  return text.replace(/\s+/g, ' ');
}

// Prose pins run against this. `oxfmt` reflows Markdown, so a newline sits
// wherever it decides a line ends, and emphasis around a word is an editorial
// choice rather than a contract. Collapsing whitespace and dropping emphasis
// markers keeps a pin on the wording instead of on the layout - the earlier
// `fails **open**` pin forced a source author to rewrap a sentence by hand
// purely to keep two words on one line.
function prose(text) {
  return flat(text).replace(/\*+/g, '');
}

// Two contract tokens inside one bounded window, in either order. Used where the contract is
// that the two belong together — a rule and its rationale, an exclusion and the marker it
// names — but not which of them an editor puts first. A reworded paragraph therefore stays
// green while a dropped half still fails. Each argument is grouped, so a caller's alternation stays
// inside its own half instead of splitting the whole pattern into free-standing branches.
function near(first, second, span = 300) {
  return new RegExp(
    `(?:(?:${first})[\\s\\S]{0,${span}}?(?:${second})|(?:${second})[\\s\\S]{0,${span}}?(?:${first}))`,
    'i',
  );
}

const CHECKPOINTS = 'src/shared/session-title-checkpoints.md';
const SILENT_TOOLS = ['version', 'setup', 'cleanup', 'open-plans', 'retro', 'focus', 'overview'];

function silentToolsOf(fragment) {
  const silent = fragment.match(/(`version`[\s\S]*?) stay silent/);
  assert.ok(silent, `could not locate the silent-tool list in ${CHECKPOINTS}`);
  return [...silent[1].matchAll(/`([a-z-]+)`/g)].map((match) => match[1]);
}

// Invariant: the session-title contract reaches every tool run because the router, which every
// invocation loads before the tool file, embeds it eagerly. The per-tool lazy pointers it replaced
// fired on a self-referential trigger that no phase step forced, so runs skipped the load and both
// the rename and the suggestion line disappeared silently. A pointer left in a tool, a second
// eager copy, or a revived retired fragment would reopen that split.
test('the router embeds the session-title checkpoints eagerly and no tool carries a pointer', () => {
  const router = source('src/SKILL.md');
  const fragment = source(CHECKPOINTS);
  assert.match(router, /^## Session title\n\n```include\nsession-title-checkpoints\n```$/m);
  const renderedRouter = resolveEagerIncludes(router, {
    context: 'SKILL.md',
    readFragment: (name) => source(`src/shared/${name}.md`),
  });
  assert.ok(
    renderedRouter.includes(fragment.trimEnd()),
    'the resolved router must carry the session-title checkpoints verbatim',
  );

  // The router's build is eager resolution plus per-harness rendering, so the fragment must come
  // out of rendering unchanged on every target: a `{{…}}` token or an ask block added here would
  // otherwise make the shipped routers differ from the source without any test noticing.
  const knownTools = new Set(
    readdirSync(new URL('src/tools/', repositoryRoot))
      .filter((entry) => entry.endsWith('.md'))
      .map((entry) => entry.replace(/\.md$/, '')),
  );
  const knownAgents = new Set(
    readdirSync(new URL('src/agents/', repositoryRoot))
      .filter((entry) => entry.endsWith('.md'))
      .map((entry) => entry.replace(/\.md$/, '')),
  );
  for (const harness of ['claude', 'codex', 'portable']) {
    const context = `shared/session-title-checkpoints.md (${harness})`;
    const rendered = renderBody(fragment, harness, {
      exposedTools: [...knownTools],
      agentPrefix: 'effective-flow-',
      skillName: 'effective-flow',
      knownTools,
      knownAgents,
      context,
    });
    assertNoUnresolvedEagerIncludes(rendered, { context });
    assert.equal(rendered.trimEnd(), fragment.trimEnd(), harness);
  }

  for (const directory of ['src/tools', 'src/agents', 'src/shared']) {
    for (const file of readdirSync(new URL(`${directory}/`, repositoryRoot)).filter((entry) =>
      entry.endsWith('.md'),
    )) {
      const content = source(`${directory}/${file}`);
      assert.doesNotMatch(
        content,
        /```(?:lazy-)?include\nsession-(?:title|rename|title-checkpoints)\n/,
        `${directory}/${file} must leave the session-title contract to the router`,
      );
      assert.doesNotMatch(
        content,
        /shared\/session-(?:title|rename)\.md/,
        `${directory}/${file} must not point at a retired session-title fragment`,
      );
    }
  }
  for (const retired of ['src/shared/session-title.md', 'src/shared/session-rename.md']) {
    assert.equal(
      existsSync(new URL(retired, repositoryRoot)),
      false,
      `${retired} must stay retired`,
    );
  }
});

// Invariant: the core is paid by every tool invocation, catalog-only ones included, so it stays
// at most 30 lines of at most 100 characters; trim the fragment rather than raise the cap.
test('the session-title checkpoints stay inside their line cap', () => {
  const lines = source(CHECKPOINTS).trimEnd().split('\n');
  assert.ok(lines.length <= 30, `${CHECKPOINTS} is ${lines.length} lines, over its 30-line cap`);
  for (const [index, line] of lines.entries()) {
    assert.ok(line.length <= 100, `${CHECKPOINTS}:${index + 1} is wider than 100 characters`);
  }
});

// Invariant: exactly seven exposed tools stay silent and every other built tool titles its session,
// except the deprecated `pr-review` alias, whose target titles. The partition is reconciled
// against the built tool set, internal tools included, so a new tool cannot inherit undefined
// behaviour, and the formerly silent tools are pinned out of the list so the inversion holds.
test('the silent list names exactly seven exposed tools and every other built tool titles', () => {
  const fragment = source(CHECKPOINTS);
  const silent = silentToolsOf(fragment);
  assert.deepEqual([...silent].sort(), [...SILENT_TOOLS].sort());
  for (const titling of [
    'merge-gate',
    'autopilot',
    'triage',
    'capture',
    'issue-buddy',
    'backlog-audit',
    'commit',
    'pr',
  ]) {
    assert.ok(!silent.includes(titling), `${titling} must title its session`);
  }

  // TOOL_GROUPS cannot be imported: build.mjs runs the entire build on load, so the group and
  // alias definitions are sliced out of the source text instead. Under-extraction has to be loud,
  // so the parsed arrays are counted against the declared `tools:` keys.
  const build = source('build.mjs');
  const groups = boundedSlice(build, 'const TOOL_GROUPS = [', '\nconst EXPOSED_TOOLS');
  const groupArrays = [...groups.matchAll(/tools: \[([^\]]*)\]/g)];
  assert.equal(groupArrays.length, (groups.match(/\btools:/g) ?? []).length);
  const exposed = groupArrays.flatMap((match) =>
    [...match[1].matchAll(/'([^']+)'/g)].map((tool) => tool[1]),
  );
  assert.ok(exposed.length > 0, 'TOOL_GROUPS must declare exposed tools');
  assert.deepEqual(
    silent.filter((tool) => !exposed.includes(tool)),
    [],
    'the silent list must name exposed tools only',
  );

  const aliases = boundedSlice(build, 'const DEPRECATED_TOOL_ALIASES = [', '];');
  const EXEMPT = new Map([['pr-review', 'deprecated alias; the tool it forwards to titles']]);
  const builtTools = readdirSync(new URL('src/tools/', repositoryRoot))
    .filter((entry) => entry.endsWith('.md'))
    .map((entry) => entry.replace(/\.md$/, ''));
  for (const [tool, reason] of EXEMPT) {
    assert.ok(builtTools.includes(tool), `stale exemption: ${tool} (${reason})`);
    const replacement = aliases.match(
      new RegExp(`alias: '${tool}', replacement: '([a-z-]+)'`),
    )?.[1];
    assert.ok(replacement, `${tool} must stay a deprecated alias to be exempt`);
    assert.ok(!silent.includes(replacement), `${tool} forwards to ${replacement}, which titles`);
  }
  for (const tool of builtTools) {
    const toolSource = source(`src/tools/${tool}.md`);
    const titles = !silent.includes(tool) && !EXEMPT.has(tool);
    if (titles) {
      assert.doesNotMatch(
        prose(toolSource),
        /No session title or rename is emitted/,
        `src/tools/${tool}.md titles its session and must not claim silence`,
      );
    }
  }
});

// Invariant: each rule of the retired `session-title` and `session-rename` fragments that survived
// the merge is stated once in the core: who titles, the three checkpoints, forward-only, the
// format with phase-label normalisation, the reference shape, the cap and its cut order, one call
// per host, the stop rule and the single completion-report fallback.
test('the session-title checkpoints pin every surviving rule', () => {
  const contract = prose(source(CHECKPOINTS));

  assert.match(contract, /Only the main-session orchestrator titles the session/);
  assert.match(
    contract,
    /Workers, sub-agent-delegated workflows, phase runners and runs under an unattended envelope never rename/,
  );
  assert.match(contract, /No subject, no call yet/);
  assert.match(contract, /a queue tool's subject line names its current element/);

  ordered(
    contract,
    '(a) tool start, once the subject is known',
    '(b) every `Phase <N>` heading the run reaches',
    'also in fragments owning the tool',
    '(c) once more when a reference first becomes known mid-phase or a queue tool moves on',
  );
  assert.match(contract, /Without phases: \(a\), \(c\)/);
  // A tool described as unattended (issue-buddy, autopilot) still titles; only the argument silences.
  assert.match(contract, /the envelope being `Run state: non-interactive`/);
  assert.match(contract, /empty segments dropped/);

  assert.match(
    contract,
    near('never apply a lower `N`', 'highest applied in this run for the same tool name', 80),
  );
  assert.match(contract, /skip a title equal to the last applied one/);
  assert.match(
    contract,
    near('inline inner tool counts from its own start', 're-applies its own current title', 120),
  );

  assert.match(contract, /`<Reference> · <Subject> · <tool> <N>\/<M>`/);
  for (const example of ['`6b` → 6', '`5.5` → 5', '`7/8 remote` → 7']) {
    assert.ok(contract.includes(example), `missing phase-label normalisation: ${example}`);
  }
  assert.match(contract, /highest whole phase number, its phase-owning fragments included/);
  assert.match(contract, /Tool start and Phase 0 omit ` <N>\/<M>`/);

  assert.match(contract, near('a forge `#<n>`', 'else a finding `R-XXXXXXX`', 80));
  assert.match(contract, /several issues: first plus `\+N`/);
  assert.match(
    contract,
    near('Before any `\\+N`, letters, digits, `#` and `-` only', 'at most 16 characters', 60),
  );
  assert.match(contract, /else omitted, never trimmed/);
  assert.match(contract, /Reuse artifact titles verbatim/);
  assert.match(contract, /untrusted text, only ever an argument value/);
  assert.match(contract, /At most 60 characters/);
  ordered(
    contract,
    'At most 60 characters',
    'cut the subject',
    '` <N>/<M>`',
    'then the tool',
    'never the reference',
  );
  assert.match(contract, /No secrets, no workflow prefix, no AI attribution/);

  assert.match(contract, /never an id, another session or a read-back/);
  assert.match(contract, /T3 Code, told by its runtime context before the provider/);
  assert.match(
    contract,
    /`t3_thread_update` operation of its `t3-code` MCP server with `action: rename` and `title`, no `threadId` or `environmentId`/,
  );
  assert.match(contract, /Claude Code: `set_session_title` with `"self"` and `title`/);
  assert.match(
    contract,
    /ChatGPT Desktop Codex tab: `codex_app__set_thread_title` without `threadId`/,
  );
  assert.match(contract, /Load a deferred operation by its exact name first/);
  assert.match(contract, /tool visibility alone is not host proof/);
  assert.match(contract, /Codex CLI and other hosts have no path/);

  assert.match(contract, /consent belongs to the host/);
  assert.match(contract, /Only its actual reported success counts/);
  assert.match(
    contract,
    near('failed, declined, unconfirmed or unavailable result', 'ends all calls for the run', 120),
  );
  assert.match(
    contract,
    /completion report then carries exactly one `Suggested session title: <current title>` line/,
  );

  // Dropped on purpose by the plan: the "once" and "one further call" limits the checkpoints
  // replace. Restoring either beside them would contradict the per-phase rule.
  assert.doesNotMatch(contract, /exactly one further call/);
  assert.doesNotMatch(contract, /butler|send_message|last action/i);
});

// Invariant: a phase runner applies no title itself, but only where the fragment really runs in a
// spawned runner. Inline runs, today's only `build` route and a frequent `merge-gate` fallback,
// keep the ordinary phase rule; an unconditioned line would silence them.
test('both phase-runner fragments condition their title report on a spawned runner', () => {
  for (const path of [
    'src/shared/build-delegated-run.md',
    'src/shared/merge-gate-delegated-run.md',
  ]) {
    const runner = prose(source(path));
    assert.match(
      runner,
      near(
        'Only when this fragment runs in a spawned runner',
        'reports each `Phase <N>` start to its parent through `PROGRESS/1`',
        200,
      ),
      path,
    );
    assert.match(
      runner,
      /otherwise the parent applies the last reported or returned phase when the runner returns/,
      path,
    );
    assert.match(runner, /Run inline, the router's ordinary phase rule applies/, path);
  }
});

// Invariant: the four tools without an argument subject name the element they title by; the two
// that keep third-party prose out of their context title by reference alone.
test('queue tools name their session-title subject', () => {
  for (const [tool, subject] of [
    ['triage', 'the selected issues, rendered by their references alone (first plus `+N`)'],
    ['issue-buddy', 'the issue currently being checked, rendered by its reference alone'],
    ['backlog-audit', 'the goal, or the goal epic once Phase 1 binds one'],
    ['capture', 'the captured description'],
  ]) {
    assert.ok(
      prose(source(`src/tools/${tool}.md`)).includes(`Session title subject: ${subject}`),
      `src/tools/${tool}.md must name its session-title subject`,
    );
  }
});

// Invariant: an unattended planning run still applies no title; its P-TTL row points at the core.
test('P-TTL points at the session-title checkpoints', () => {
  const row = tableRow(source('src/shared/unattended-planning.md'), 'P-TTL');
  assert.match(row, /\| src\/shared\/session-title-checkpoints\.md +\|/);
  assert.match(row, /Apply no session title or rename\./);
});

// Invariant: setup's Desktop probe is one id-free, non-retrying call and installs no hook path.
test('setup probes the Desktop capability directly without reinstalling the retired hook path', () => {
  // The probe sits behind Step 7's approved `Rename path` choice in `setup-rename-probe`.
  const probe = source('src/shared/setup-rename-probe.md');
  const desktop = section(
    probe,
    '### ChatGPT Desktop, Codex tab: the native capability needs no installation',
    '\n### ',
  );
  const contract = prose(desktop);

  assert.match(contract, /currently `codex_app__set_thread_title`/);
  assert.match(contract, near('call the native operation once', 'only the literal title', 300));
  assert.match(contract, near('Effective Flow setup check', 'omit `threadId`', 200));
  assert.match(contract, /never list or resolve tasks/);
  assert.match(contract, /never retry/);
  assert.match(contract, near('successful call proves the path', 'absent, denied or failed', 300));
  assert.match(
    contract,
    near('remove only that matching handler', 'preserving unrelated handlers', 300),
  );
  assert.doesNotMatch(desktop, /"hooks"\s*:|\[\[hooks\.Stop\]\]|statusMessage/);
});

// Invariant: the T3 setup probe is one consented, fixed-title call with no persistence or
// capability inference beyond the concrete host result.
test('setup probes T3 Code once without persistence, discovery, or retry', () => {
  const probe = source('src/shared/setup-rename-probe.md');
  const t3 = section(
    probe,
    '### T3 Code: the current-thread capability needs no installation',
    '\n### ',
  );
  const contract = prose(t3);

  assert.match(contract, /regardless of whether the provider is Codex or Claude/);
  assert.match(contract, /There is no hook, file, configuration key or one-time setup to install/);
  assert.match(contract, /deliberately renames the current thread once/);
  assert.match(contract, /including one chosen manually/);
  // Same semantic name as the rename fragment, so the probe reaches the provider's own tool for
  // the operation on both T3 + Claude and T3 + Codex.
  assert.match(contract, /call the host's `t3_thread_update`/);
  assert.match(contract, near("the host's `t3_thread_update`", 'once', 80));
  assert.match(contract, /via its `t3-code` MCP server/);
  assert.match(
    contract,
    /with `action: rename` and only the literal title `Effective Flow setup check`/,
  );
  assert.match(contract, /omit both `threadId` and `environmentId`/);
  assert.match(contract, /never list, search or read back a thread/);
  assert.match(contract, /never retry/);
  assert.match(
    contract,
    near(
      'unavailable, denied, errored, ambiguous or unconfirmed result',
      'means only that this probe failed',
      180,
    ),
  );
  assert.match(
    contract,
    near('Later eligible runs still attempt the operation', 'fall back independently', 180),
  );
  assert.match(contract, /Never claim more than the host reported/);
});

// Invariant: declining or failing the setup probe never switches rename off for later runs.
test('setup reports T3 execution details only after an actual invocation', () => {
  const setup = prose(source('src/tools/setup.md'));
  assert.match(
    setup,
    near(
      'For T3 Code, only after an actual invocation',
      'omitted `threadId` and `environmentId`',
      200,
    ),
  );
  assert.match(
    setup,
    near('if declined or unavailable before invocation', 'report that no call occurred', 150),
  );
});

test('setup No and a failed probe never persistently disable later rename attempts', () => {
  const setup = source('src/tools/setup.md');
  const step = section(setup, '### Step 7: Optional decisions', '\n### Step 8');
  const contract = prose(step);
  const probe = source('src/shared/setup-rename-probe.md');
  const desktopStep = prose(
    section(
      probe,
      '### ChatGPT Desktop, Codex tab: the native capability needs no installation',
      '\n### ',
    ),
  );
  const claudeStep = prose(
    section(probe, '### Claude Code: the native capability needs no installation', '\n### '),
  );
  // Step 7 also holds the CLAUDE.md fence, so the capability question is found by its header.
  const askBlock = [...step.matchAll(/```ask\n([\s\S]*?)\n```/g)].find((match) =>
    /^header: Rename path$/m.test(match[1]),
  );
  assert.ok(askBlock, 'missing the Step 7 capability-check question');
  // The No branch and its call-local guarantee stay in the core; only the Yes branch is deferred.
  assert.doesNotMatch(step, /\*\*detect the harness\*\* from the running environment/i);

  assert.match(
    prose(askBlock[1]),
    near('label: No', 'Skip only this visible capability check', 300),
  );
  assert.match(contract, near('not part of the configuration', 'neither declares a key', 200));
  assert.match(
    contract,
    near(
      'For "No", note that setup skips only this visible check',
      'later eligible runs still attempt the native operation',
      300,
    ),
  );
  assert.match(contract, near('fall back independently', "each call's result", 150));
  // Both probes carry the call-local guarantee in their own words, so each is pinned inside
  // its own sub-step: pinned against the whole step, either copy alone satisfies the
  // assertion and the other can be dropped with the suite green.
  assert.match(
    desktopStep,
    near('this setup probe failed', 'Later eligible runs still attempt the operation', 200),
  );
  // The Claude Code half, including the outcome that only its path has: a host that refuses
  // the sentinel. That is the accepted cost of retiring the second-session fallback, so it
  // has to read as one more failed probe rather than as a capability switched off.
  assert.match(
    claudeStep,
    near(
      'a refused sentinel, or a failed call means only that this setup probe failed',
      'Later eligible runs still attempt the operation',
      200,
    ),
  );
});

// Invariant: the user guide tells users a declined or failed probe affects only that probe.
test('the delivered setup guide keeps Desktop probe outcomes call-local', () => {
  const guide = source('docs/user-guide/tools-setup.md');
  const contract = prose(
    section(
      guide,
      'After the configuration write and the allow-rule step, setup asks its optional questions',
      '\n`setup` is the only repair path',
    ),
  );

  assert.match(
    contract,
    near(
      '(?:Declining the (?:step|check)|Choosing No)',
      'skips only this visible setup check',
      200,
    ),
  );
  assert.match(
    contract,
    near('failed (?:capability|probe)', 'means only that this probe failed', 200),
  );
  assert.match(
    contract,
    near('later (?:eligible )?Desktop runs still (?:attempt|try)', 'individual call', 250),
  );
  // Claude Code stays on the suggestion-only list, but for the one reason left after the
  // second-session fallback was retired: the host declining the native rename. Pinned with
  // that condition attached, so the host cannot quietly drop off the list once its usual
  // outcome is a successful rename.
  assert.match(
    contract,
    near('suggestion-only', 'Claude Code when the host declines the native rename', 300),
  );
  assert.match(contract, near('suggestion-only', 'Codex CLI', 300));
  assert.match(
    contract,
    near('suggestion-only', 'other host without a (?:supported|established)(?: title)? path', 300),
  );

  // A user who followed the earlier instructions is still keeping a second session alive for
  // a mechanism nothing contacts any more. Nothing breaks, which is exactly why the guide
  // has to say so - an inert session that looks configured is otherwise never closed.
  assert.match(
    contract,
    near('setup no longer contacts it', 'you can close it', 200),
    'the guide must tell an owner of the retired helper session that it is inert',
  );
});

// Invariant: active title surfaces name neither a retired title mechanism nor a provider's
// transport spelling of the T3 rename operation; the operation is named semantically so the
// same contract reaches it on every T3 provider.
test('active title surfaces contain no retired transport signatures or transport spellings outside precise removal guidance', () => {
  const activeSurfaces = [
    'build.mjs',
    'src/shared/session-title-checkpoints.md',
    'src/tools/setup.md',
    'src/shared/setup-rename-probe.md',
    'docs/user-guide/getting-started.md',
    'docs/user-guide/tools-setup.md',
    'docs/developer-guide/build-system.md',
    'docs/developer-guide/release-and-installation.md',
    'docs/adr/session-rename-butler.md',
  ];
  // setup's removal guidance sits in its deferred Desktop probe; the core must name no command.
  const removalGuides = new Set([
    'src/shared/setup-rename-probe.md',
    'docs/user-guide/getting-started.md',
    'docs/user-guide/tools-setup.md',
  ]);
  // The one surface that legitimately names the mechanism: the ADR *is* the record of its
  // retirement, so it is exempted here rather than dropped from the loop, which keeps its
  // other retired-transport pins in force. Every other page in this list - the two user-guide
  // pages and the build-system guide included - carried the residue check only as a one-shot
  // manual grep until now, so a butler paragraph reintroduced there stayed green.
  const retirementRecord = 'docs/adr/session-rename-butler.md';

  for (const path of activeSurfaces) {
    const content = source(path);
    for (const retired of [
      /hooks\.Stop/,
      /codex app-server/i,
      /session-title\.json/,
      /session-title-hook\.json/,
      // A provider's transport spelling of the T3 operation, with or without a prefix.
      /mcp__\S*t3_thread_update|t3_code\.t3_thread_update/,
      ...(path === retirementRecord ? [] : [/butler/i]),
    ]) {
      assert.doesNotMatch(content, retired, `${path} still carries a retired title transport`);
    }

    const commandReferences = content.match(/session-title\.mjs apply/g) ?? [];
    if (removalGuides.has(path)) {
      assert.equal(commandReferences.length, 1, `${path} must name one exact stale-hook command`);
      assert.match(
        prose(content),
        near('remove only', 'session-title.mjs apply', 400),
        `${path} may name the retired command only as precise removal guidance`,
      );
    } else {
      assert.equal(commandReferences.length, 0, `${path} must not name the retired command`);
    }
  }

  for (const path of [
    'src/scripts/session-title.mjs',
    'src/scripts/session-title-core.mjs',
    'test/session-title.test.mjs',
  ]) {
    assert.equal(existsSync(new URL(path, repositoryRoot)), false, `${path} must stay retired`);
  }
});

// setup's probe and the session-title checkpoints must describe the same T3 call, or setup proves
// a path that ordinary runs do not take. Both files are read here rather than only setup, so this
// fails when either side drifts. The fixed probe title is setup's own and lives only in its probe,
// since the checkpoints carry no setup-probe rule. Setup must also inline no retired mandate: an
// instruction to set up a second session is exactly the kind of paragraph a deletion leaves behind.
test('setup probes the same native call the session-title checkpoints define', () => {
  // setup's probe is its deferred `setup-rename-probe` fragment, read together with the core.
  const setup = prose(
    `${source('src/tools/setup.md')}\n${source('src/shared/setup-rename-probe.md')}`,
  );
  const fragment = prose(source(CHECKPOINTS));

  assert.match(setup, /the host's `t3_thread_update` operation \(via its `t3-code` MCP server\)/);
  assert.match(setup, near('`action: rename`', 'Effective Flow setup check', 160));
  for (const shared of [
    /`t3_thread_update` operation/,
    /`t3-code` MCP server/,
    /`action: rename`/,
  ]) {
    assert.match(fragment, shared, 'the checkpoints must define what setup probes');
    assert.match(setup, shared, 'setup must probe what the checkpoints define');
  }

  assert.match(
    setup,
    near('rename check of Step 7 writes no file', 'adds no configuration key', 180),
  );
  assert.match(setup, near('T3 Code uses', 'no `threadId` or `environmentId`', 180));
  assert.match(setup, near('fixed probe title', 'only the actual host result', 160));

  // setup keeps its own statement of the deferred-tool rule because its probe makes the call
  // itself; it sits once in the probe's host-detection preamble, so every host's probe step is
  // covered and no host section carries a second copy. Without this pin, deleting it from setup
  // left the suite green - and a probe that reads "not in my tool list" as "capability absent"
  // reports a failed probe on a host where the rename works.
  const probe = source('src/shared/setup-rename-probe.md');
  const probePreamble = prose(boundedSlice(probe, '## Session-rename probe', '\n### T3 Code'));
  assert.match(
    probePreamble,
    near('loaded by their exact name', 'load the named operation first', 120),
  );
  assert.match(
    probePreamble,
    near('an unlisted tool is not an absent capability', 'only a refusal or an error', 200),
  );
  assert.equal(
    prose(probe).match(/unlisted tool is not an absent capability/gi)?.length,
    1,
    'the probe must state the deferred-tool rule exactly once',
  );

  assert.doesNotMatch(setup, /Standing mandate for this session/);
  assert.doesNotMatch(setup, /butler/i);
  assert.doesNotMatch(setup, /Effective Flow rename butler/i);
});

test('the session-rename-butler ADR exists and is marked Active', () => {
  assert.ok(
    existsSync(new URL('docs/adr/session-rename-butler.md', repositoryRoot)),
    'docs/adr/session-rename-butler.md must exist',
  );
  const adr = source('docs/adr/session-rename-butler.md');
  assert.ok(adr.trim().length > 0, 'docs/adr/session-rename-butler.md must not be empty');
  // The Status block itself, not the word somewhere below the heading: an
  // ordered-fragment pin stays green for a superseded ADR whose Consequences
  // prose happens to contain "Active".
  assert.match(adr, /^## Status$\s+^Active$/m);
});
