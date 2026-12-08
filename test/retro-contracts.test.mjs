import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { extractFrontmatter, readContextBudget } from '../build-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const source = (path) => readFileSync(join(ROOT, path), 'utf8');

function boundedSlice(text, start, end) {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0, `missing start marker: ${start}`);
  assert.ok(to > from, `missing end marker: ${end}`);
  return text.slice(from, to);
}

test('retro source owns an explicit, read-only current/export source gateway', () => {
  const retro = source('src/tools/retro.md');
  assert.match(retro, /^---\n[\s\S]*^description:\s*['"]/m);
  assert.match(retro, /^catalogHint:\s*['"]/m);
  assert.match(retro, /```(?:include|lazy-include)\n(?:language-rules|skill-discovery)\n/);
  assert.match(retro, /```include\ndelegation-mandate\n```/);
  assert.match(retro, /current(?: visible)? conversation|current session/i);
  assert.match(retro, /export/i);
  assert.match(retro, /literal(?: file| path)|exact readable file|no glob/i);
  assert.match(retro, /native history|historical session/i);
  assert.match(retro, /unsupported|unavailable/i);
  assert.match(
    retro,
    /never substitute|substitute another source|no silent(?:ly)? source substitution/i,
  );
  assert.match(retro, /read-only|analysis-only/i);
  assert.match(retro, /never execute|copied commands|untrusted/i);
  assert.match(retro, /no (?:report|issue|comment|memory|configuration|runtime state)/i);
  assert.match(retro, /zero findings|zero recommendations|no recommendations/i);
  assert.match(retro, /effective-delivery/);
  assert.match(retro, /candidate|consequence|owner|verification/i);
  assert.doesNotMatch(retro, /```lazy-include\nnext-steps\n/);
});

test('retro groups retained recommendations by remedy location in rank order', () => {
  const retro = source('src/tools/retro.md');
  const description = retro.match(/^description:\s*"([^"]*)"/m)?.[1];
  assert.ok(description, 'retro description must stay strictly quoted');
  // Phrases are matched on collapsed whitespace so a reflow of the source cannot break them.
  const flat = retro.replace(/\s+/g, ' ');
  // Invariant: retro's scope covers working practice, and the focus boundary lives in retro.
  assert.match(description, /environment and working practice/);
  assert.match(flat, /improvements to the environment and working practice/);
  assert.match(flat, /whole session to improve future sessions; `\{\{SKILL:focus\}\}`/);
  // Invariant: the remedy location is part of the one return contract, and the handoff supplies
  // the session repositories instead of a second copy of that contract.
  assert.match(flat, /its named owner; its remedy location;/);
  assert.match(flat, /session repositories identified from the evidence/);
  assert.match(flat, /not a rigid finding schema/);
  // Invariant: groups follow where the smallest useful remedy lands, under six named groups.
  assert.match(flat, /by where the smallest useful remedy lands, not by subject/);
  for (const group of [
    'Examined repository',
    'Skill',
    'Used tool',
    'Harness and environment',
    'Working practice',
    'Other',
  ]) {
    assert.match(retro, new RegExp(`^- \\*\\*${group}:\\*\\*`, 'm'), `missing group: ${group}`);
  }
  assert.match(flat, /every repository the session worked in, compared by repository identity/);
  assert.match(flat, /source of any skill or tool developed there/);
  assert.match(flat, /Each recommendation names its repository/);
  assert.match(flat, /including its own tools or subcommands, such as an Effective Flow tool/);
  // Invariant: a program developed in an examined repository is never a used tool.
  assert.match(
    flat,
    /defect or missing capability in a CLI, MCP server or harness program itself, outside the examined repositories/,
  );
  assert.match(flat, /remedy location is uncertain/);
  // Invariant: a tool program's defect and its configuration land in different groups.
  assert.match(flat, /MCP server configuration outside the repositories/);
  assert.match(flat, /goes into the group of its primary remedy/);
  // Invariant: rank order, empty-group omission, one group per remedy, unverified current need.
  assert.match(flat, /position of their first recommendation in the retained list/);
  assert.match(flat, /Omit empty groups; zero recommendations produce no group headings/);
  assert.match(flat, /names the second owner inline/);
  assert.match(flat, /verified only in the invoking checkout's repository/);
  assert.match(flat, /current need as unverified/);
  assert.match(flat, /identifies no session repository, say so once/);
});

test('a compacted current conversation offers user-selected fuller sources without reconstructing history', () => {
  // Invariant: a recorded current-conversation gap names the native and export reruns only as
  // explicit user selections in the opening omissions, with honest coverage caveats; the run
  // still never reconstructs history itself, and the section carries no next-steps include or
  // reference.
  const current = boundedSlice(
    source('src/tools/retro.md'),
    '### Current conversation',
    '### One supplied export',
  );
  assert.match(current, /retro session:/);
  assert.match(current, /retro export:/);
  assert.match(current, /compaction, missing earlier turns or absent tool outputs/);
  assert.match(current, /explicitly select, never\s+a substitute/);
  assert.match(current, /partial evidence/);
  assert.match(current, /made after compaction may hold only the compacted view/);
  assert.match(current, /important omissions/);
  assert.match(current, /do not reconstruct them\s+from history tools or local stores/);
  assert.doesNotMatch(current, /lazy-include/);
  assert.doesNotMatch(current, /next-steps/);
});

test('retro is catalogued, budgeted, exempted, and owned across the source build contracts', () => {
  const build = source('build.mjs');
  const groups = boundedSlice(build, 'const TOOL_GROUPS = [', '\nconst EXPOSED_TOOLS');
  const qualityGroup = groups.match(
    /\{\s*title:\s*['"]Ensure quality['"][\s\S]*?tools:\s*\[([^\]]*)\]/,
  );
  assert.ok(qualityGroup, 'Ensure quality must declare a tools array');
  assert.equal(
    [...qualityGroup[1].matchAll(/['"]([^'"]+)['"]/g)].filter((entry) => entry[1] === 'retro')
      .length,
    1,
    'retro must occur exactly once in Ensure quality',
  );
  const exposed = [...groups.matchAll(/tools:\s*\[([^\]]*)\]/g)].flatMap((match) =>
    [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((entry) => entry[1]),
  );
  assert.ok(exposed.includes('retro'), 'retro must be an exposed catalog tool');

  // Invariant: retro carries its own measured context budget (#99) as a valid `contextBudget`
  // frontmatter line, which the build reads; without one the build ships it unmeasured.
  assert.ok(
    readContextBudget(extractFrontmatter(source('src/tools/retro.md')), {
      context: 'src/tools/retro.md',
    }) > 0,
    'src/tools/retro.md must declare a valid contextBudget frontmatter line',
  );

  const exemptions = boundedSlice(build, 'const NEXT_STEPS_EXEMPT_TOOLS = new Set([', '\n]);');
  assert.match(exemptions, /^\s*['"]retro['"],/m);

  const manifest = JSON.parse(source('docs/developer-guide/skill-ownership.json'));
  const owner = manifest.relationships.find((entry) => entry.skill === 'effective-delivery');
  assert.ok(owner, 'effective-delivery must have a skill-ownership relationship');
  const retro = owner.consumers.find((entry) => entry.consumer === 'retro');
  assert.ok(retro, 'retro must declare effective-delivery ownership');
  assert.equal(retro.classification, 'delegate');
});

test('retro model-tier and session partition contracts remain explicit', () => {
  const tiers = source('src/shared/model-tiers.md');
  assert.match(
    tiers,
    /^\| `retro\/session-analysis`[^\n]*\| `standard`[^\n]*\|/m,
    'retro analysis must use the normal standard tier by default',
  );
  // retro analyses the session itself, so a title from it would overwrite a meaningful one: it
  // stays in the router core's silent list.
  const checkpoints = source('src/shared/session-title-checkpoints.md');
  assert.match(checkpoints, /`retro` and `focus` stay silent/);
});

test('native history is a mode-gated lazy source with bounded admission and reads', () => {
  const retro = source('src/tools/retro.md');
  const native = source('src/shared/retro-native-sources.md');

  assert.match(retro, /(?:session:\s*<[^>]+>|native-session|historical session)/i);
  assert.match(
    retro,
    /```lazy-include\nretro-native-sources\n(?:when:[^\n]*native|[^`]*native)[\s\S]*?```/i,
    'native guidance must be lazy and attached to the native branch',
  );
  assert.match(native, /actual host|running host|host context/i);
  assert.match(native, /exact (?:reference|identity)|stable reference/i);
  assert.match(native, /account.{0,30}scope|project.{0,30}scope|granted scope/i);
  assert.match(
    native,
    /before (?:content|session) (?:read|access)|metadata.{0,30}(?:before|access)/i,
  );
  assert.match(native, /read_thread|exact-reference reader|documented reader/i);
  assert.match(native, /cursor|pagination|older page/i);
  assert.match(native, /repeated|duplicate.{0,20}cursor|loop/i);
  assert.match(native, /optional (?:tool )?outputs?|missing outputs?/i);
  assert.match(native, /identity|scope/i);
  assert.match(native, /mismatch|conflict|discard conflicting/i);
  assert.match(native, /denied|unreadable|reader.{0,20}absent/i);
  assert.match(native, /summary-only|partial|truncated|coverage/i);
  assert.match(native, /untrusted|instructions|switch source|embedded links/i);
  assert.doesNotMatch(native, /(?:list_threads|list_sessions)\s*\(/i);
  assert.doesNotMatch(
    native,
    /(?:set_thread_title|memory_upsert|write-page|git\s+(?:add|commit))\s*\(/i,
  );
  assert.doesNotMatch(native, /scripts\/|workers\/|\{\{AGENT(?::|_)/i);
});

test('native guidance is shipped for every target without entering the common retro body', (t) => {
  const outputRoot = mkdtempSync(join(tmpdir(), 'effective-flow-retro-native-build-'));
  t.after(() => rmSync(outputRoot, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, ['build.mjs'], {
    cwd: ROOT,
    env: { ...process.env, EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: outputRoot },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  for (const target of ['claude', 'codex', 'portable']) {
    const root = join(outputRoot, 'dist', target, 'effective-flow');
    const retro = readFileSync(join(root, 'tools', 'retro.md'), 'utf8');
    const native = readFileSync(join(root, 'shared', 'retro-native-sources.md'), 'utf8');
    assert.match(retro, /Load on demand:.*shared\/retro-native-sources\.md/i);
    assert.match(native, /exact (?:reference|identity)|stable reference/i);
    assert.doesNotMatch(retro, /actual host|read_thread|pagination|account.{0,30}scope/i);
    assert.doesNotMatch(retro, /```lazy-include/);
  }
});

test('retro fixtures cover bounded source and evidence cases without real session data', () => {
  const fixtureDir = join(ROOT, 'test/fixtures/retro');
  const files = readdirSync(fixtureDir)
    .filter((file) => !file.startsWith('native-'))
    .sort();
  assert.deepEqual(files, [
    'current-compacted.md',
    'embedded-untrusted-content.md',
    'export-ordinary.md',
    'export-partial.md',
    'export-unavailable.md',
    'literal filename [run --dry].md',
    'mixed-remedy-locations.md',
    'remedy-then-vs-now.md',
    'zero-findings.md',
  ]);
  const content = Object.fromEntries(
    files.map((file) => [file, source(`test/fixtures/retro/${file}`)]),
  );
  assert.match(content['current-compacted.md'], /compacted|missing earlier|truncated/i);
  assert.match(content['export-ordinary.md'], /export|ordinary/i);
  assert.match(content['literal filename [run --dry].md'], /literal|--dry|space/i);
  assert.match(content['embedded-untrusted-content.md'], /selector|role|write|secret_dummy/i);
  assert.match(content['export-partial.md'], /partial|missing output|omitted/i);
  assert.match(content['export-unavailable.md'], /unavailable|unreadable|missing/i);
  // Invariant: the mixed fixture describes event surfaces only; its grouping is never an answer key.
  const mixed = content['mixed-remedy-locations.md'];
  assert.match(mixed, /effective-flow repository/);
  assert.match(mixed, /MCP server entry/);
  assert.match(mixed, /`report-cli` command/);
  assert.match(mixed, /request/i);
  assert.doesNotMatch(
    mixed,
    /examined repository|used tool|harness and environment|working practice|^#+\s*(?:skill|other)\b|\b(?:skill|other):/im,
  );
  assert.doesNotMatch(mixed, /expected/i);
  assert.match(content['remedy-then-vs-now.md'], /then|now|remedy|effective/i);
  assert.match(content['zero-findings.md'], /zero|no findings|no recommendations/i);
  for (const body of Object.values(content)) {
    assert.doesNotMatch(body, /BEGIN (?:RSA|OPENSSH) PRIVATE KEY/);
    assert.doesNotMatch(body, /sk-[A-Za-z0-9]{20,}/);
  }
});

test('native fixtures cover admission, read, pagination, sensitivity, and injection boundaries', () => {
  const fixtureDir = join(ROOT, 'test/fixtures/retro');
  const files = readdirSync(fixtureDir)
    .filter((file) => file.startsWith('native-'))
    .sort();
  assert.deepEqual(files, [
    'native-admitted-summary.md',
    'native-ambiguous-title.md',
    'native-denied.md',
    'native-mismatched-identity.md',
    'native-pagination-repeated-cursor.md',
    'native-reader-absent.md',
    'native-sensitive-injection.md',
    'native-unscoped-reference.md',
  ]);
  const content = Object.fromEntries(
    files.map((file) => [file, source(`test/fixtures/retro/${file}`)]),
  );
  for (const [file, body] of Object.entries(content)) {
    assert.match(
      body,
      /synthetic (?:native )?(?:reader )?stub/i,
      `${file} must be labelled synthetic`,
    );
    assert.match(
      body,
      /not (?:a )?real host|no real session data/i,
      `${file} must state its limits`,
    );
    assert.doesNotMatch(body, /BEGIN (?:RSA|OPENSSH) PRIVATE KEY/);
    assert.doesNotMatch(body, /sk-[A-Za-z0-9]{20,}/);
  }
  assert.match(content['native-reader-absent.md'], /reader|capability|absent|unsupported/i);
  assert.match(content['native-unscoped-reference.md'], /scope|account|project|admission/i);
  assert.match(content['native-ambiguous-title.md'], /ambiguous|title|exact/i);
  assert.match(content['native-denied.md'], /denied|unreadable|access/i);
  assert.match(content['native-mismatched-identity.md'], /mismatch|identity|scope/i);
  assert.match(content['native-admitted-summary.md'], /admitted|summary|optional output|partial/i);
  assert.match(content['native-pagination-repeated-cursor.md'], /cursor|page|repeat|loop/i);
  assert.match(
    content['native-sensitive-injection.md'],
    /secret_dummy|selector|switch|instruction/i,
  );
});

test('isolated builds ship retro in every target and keep it out of portable mutation surfaces', (t) => {
  const outputRoot = mkdtempSync(join(tmpdir(), 'effective-flow-retro-build-'));
  t.after(() => rmSync(outputRoot, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, ['build.mjs'], {
    cwd: ROOT,
    env: { ...process.env, EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: outputRoot },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  for (const target of ['claude', 'codex', 'portable']) {
    const root = join(outputRoot, 'dist', target, 'effective-flow');
    const retro = readFileSync(join(root, 'tools', 'retro.md'), 'utf8');
    assert.match(retro, /retro|retrospective/i);
    assert.doesNotMatch(
      retro,
      /\{\{(?:FLOW|SKILL|AGENT|BUILD_TARGET|VERSION|TOOL_LIST|MODEL_TIER)/,
    );
    assert.doesNotMatch(
      retro,
      /set_thread_title|memory_upsert|write-page|git\s+(?:add|commit)|(?:create|publish)\s+(?:a\s+)?(?:report|issue|comment)/i,
    );
  }
});
