import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { FAST_PROFILE_AGENTS } from './support/native-profile-config.mjs';
import {
  EXPECTED_ADDED_WORKERS,
  EXPECTED_NATIVE_DELTAS,
  compareNativeSidecar,
  formatBaselineReport,
  reconcileAddedBaseWorkers,
  splitNativeSidecar,
} from '../scripts/compare-native-agent-baseline.mjs';

const WORKER =
  '- Only the workflow/tool orchestrator may start worker roles or analysis fan-out. Every named worker is a **leaf executor**: it starts no sub-agent, never re-delegates its assignment or a write, and returns missing essential context to the orchestrator instead of seeking it through child delegation. Start each worker with **zero inherited turns** when supported, otherwise the smallest host-supported history, and supply a compact, self-contained handoff with the objective; relevant artifact paths; scoped paths and ownership; execution and runtime-state roots when writes are allowed; resolved language; authority and write limits; and the completion protocol.';
const LAST =
  "- This mandate covers worker roles and analysis fan-out only. Delegation from one workflow to another keeps that tool's own mechanics, including its interactive/gated path.";
const TIER_SENTENCE =
  ' The orchestrator gives every spawn it starts the tier rendered at its spawn site.';
const POINTER =
  '**Load on demand:** Read `shared/model-tiers.md`, when a tier is moved, a tier parameter is rejected, a host overrides the spawn model, or a spawn has no rendered tier line.';

const ANALYSIS =
  '- For analysis, exploration, and research, orchestration-level delegation is the **default**. Work inline only under this **triviality exception**: a single known file, one lookup, or a step whose whole cost is smaller than briefing a worker. Sites that name this exception mean exactly this definition.';
const LEAN_SENTENCE =
  " The orchestrator sends all other substantive work to a sub-agent as well, unless a tool's explicit in-run rule binds that work to the run (such as the `merge-gate` state reading and guard evaluation) or the triviality exception applies.";

const TRIVIALITY_SCOPE_SENTENCE =
  ' It waives delegation only, never a workflow step such as a reservation, a report, a lock or a commit.';

const AWAIT_COMMANDS_SENTENCE =
  ' A leaf starts no background command it would have to wait for; it runs each command in the foreground and returns `DONE` or `ABORT` only after every foreground call it made has returned. A command it expects to outlast the foreground limit stays unstarted and is named in its result as not run.';

const PROGRESS_SENTENCE =
  ' **Load on demand:** Read `shared/subagent-progress.md` only as the overview owner considering genuinely long or multi-phase work with a candidate native parent channel, or as a worker explicitly enabled by its handoff with the actual parent address and messaging capability; known fallback workers skip it.';

const COMPACT_PROGRESS_SENTENCE =
  ' **Load on demand:** Read `shared/subagent-progress.md` only as the active overview owner considering longer ordinary worker/analysis work with a candidate native channel and ordinary parent event wait; workers never load it. If an ordinary handoff enables progress and supplies the parent address and messaging tool, check your own actual tool and supplied parent address, then send at most one meaningful checkpoint (current phase, observed result, next action; at most 20 words); none for short tasks, no acknowledgement, and continue work if unavailable or denied.';

const PARENT_CHAIN_SENTENCE =
  ' **Load on demand:** Read `shared/subagent-progress.md` only as an orchestrator considering longer delegated work or receiving trusted progress context; leaves never load it. An eligible compact handoff supplies the actual immediate-parent tool/channel, parent address and dispatch. A leaf verifies its own tool and that parent, then sends at most one `PROGRESS/1 <dispatch>: <checkpoint>` (phase, observed result, next action; checkpoint at most 20 words), none for short work; continue without acknowledgement if unavailable/denied. Send only to that parent; no sibling/cross-session/ancestor messages, starts/resumes, permission forwarding or message-based approvals. Recovery resumes keep the same allowance.';

const CONDITIONAL_PROGRESS_SENTENCE =
  ' **Load on demand:** Read `shared/subagent-progress.md` only as an orchestrator considering longer delegated work or receiving trusted progress context; leaves never load it. An eligible compact handoff supplies the actual immediate-parent tool/channel, parent address and dispatch. A leaf verifies its own tool and that parent; when it has confirmed a materially useful intermediate result for that parent and necessary domain work remains, it sends one `PROGRESS/1 <dispatch>: <checkpoint>` (phase, observed result, next action; checkpoint at most 20 words). Keep at most one per logical handoff. Stay silent for short work, no such result, unsupported shape, missing/denied channel or missing trusted parent; continue domain work without acknowledgement. Require no parent idle/busy attestation or probe; use no time/read/file-count trigger or artificial work/delay. Send only to that parent; no sibling/cross-session/ancestor messages, starts/resumes, permission forwarding or message-based approvals. Recovery resumes keep the same allowance.';

const BASE_BODY = `\n## Delegation mandate\n\n${WORKER}\n- Another bullet.\n${LAST}\n\n## Recommended skills\n`;
const MANDATE_BODY = `\n## Delegation mandate\n\n${WORKER}${TIER_SENTENCE}\n- Another bullet.\n${LAST}\n\n${POINTER}\n\n## Recommended skills\n`;

function claude({ worker = 'effective-flow-rust-reviewer', model = 'opus', effort, body }) {
  return `---\nname: ${worker}\nmodel: ${model}\neffort: ${effort}\ntools: Read, Skill\n---\n${body}`;
}

function codex({
  worker = 'effective-flow-rust-reviewer',
  model = 'gpt-5.6-sol',
  effort = 'high',
  body,
}) {
  return `name = "${worker}"\nmodel = "${model}"\nmodel_reasoning_effort = "${effort}"\ndeveloper_instructions = '''${body}'''\n`;
}

test('an identical sidecar shows no delta', () => {
  const content = claude({ effort: 'xhigh', body: BASE_BODY });
  assert.deepEqual(
    compareNativeSidecar('claude', 'effective-flow-rust-reviewer', content, content),
    [],
  );
});

test('a deep worker may show the deep-tier configuration delta and the mandate body delta', () => {
  assert.deepEqual(
    compareNativeSidecar(
      'claude',
      'effective-flow-rust-reviewer',
      claude({ effort: 'xhigh', body: BASE_BODY }),
      claude({ effort: 'high', body: MANDATE_BODY }),
    ),
    ['claude-deep-tier-effort', 'delegation-mandate-model-tiers'],
  );
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: BASE_BODY }),
      codex({ body: MANDATE_BODY }),
    ),
    ['delegation-mandate-model-tiers'],
  );
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: BASE_BODY }),
      codex({ model: 'gpt-6.2-sol', body: MANDATE_BODY }),
    ),
    ['codex-deep-tier-model', 'delegation-mandate-model-tiers'],
  );
});

// Invariant: body deltas compose. A worker built after both mandate changes matches the base through
// the model-tiers and the lean-orchestrator deltas together, and one built from a base that already
// carries the tier sentence matches through the lean delta alone; the lean sentence anywhere but on
// the analysis-default bullet still fails.
test('the lean-orchestrator body delta composes with the model-tiers delta', () => {
  const base = `\n## Delegation mandate\n\n${ANALYSIS}\n${WORKER}\n- Another bullet.\n${LAST}\n\n## Recommended skills\n`;
  const tiers = `\n## Delegation mandate\n\n${ANALYSIS}\n${WORKER}${TIER_SENTENCE}\n- Another bullet.\n${LAST}\n\n${POINTER}\n\n## Recommended skills\n`;
  const lean = tiers.replace(ANALYSIS, `${ANALYSIS}${LEAN_SENTENCE}`);
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: base }),
      codex({ body: lean }),
    ),
    ['delegation-mandate-model-tiers', 'delegation-mandate-lean-orchestrator'],
  );
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: tiers }),
      codex({ body: lean }),
    ),
    ['delegation-mandate-lean-orchestrator'],
  );
  assert.throws(
    () =>
      compareNativeSidecar(
        'codex',
        'effective-flow-rust-reviewer',
        codex({ body: tiers }),
        codex({ body: tiers.replace('- Another bullet.', `- Another bullet.${LEAN_SENTENCE}`) }),
      ),
    /body drift outside the expected deltas/,
  );
  assert.deepEqual(
    EXPECTED_NATIVE_DELTAS.body.map(({ id }) => id),
    [
      'delegation-mandate-model-tiers',
      'delegation-mandate-lean-orchestrator',
      'delegation-mandate-subagent-progress',
      'delegation-mandate-compact-checkpoint',
      'delegation-mandate-model-selection',
      'delegation-mandate-parent-chain-progress',
      'delegation-mandate-conditional-checkpoint',
      'delegation-mandate-triviality-scope',
      'delegation-mandate-await-commands',
      'delegation-mandate-handoff-anchors',
      'delegation-mandate-prescribed-waits',
      'generic-product-reviewer-tooling-assignment',
      'generic-product-reviewer-implementation-full-pass',
      'code-validator-conflict-commit-scope',
      'merge-conflict-resolver-validation-mode',
      'code-validator-validation-environment',
      'test-writer-validation-environment',
      'merge-conflict-resolver-forbidden-substitutes',
      'code-validator-build-validation-budget',
      'merge-conflict-resolver-environment-signature-classes',
      'merge-conflict-resolver-deferred-gate-return',
      'code-validator-capacity-refusal',
      'merge-conflict-resolver-capacity-refusal',
      'project-routing-skill-sources',
      'worker-git-history',
      'worker-edit-path',
      'merge-conflict-resolver-worker-edit-path',
      'code-span-placeholder-pairs',
      'code-validator-deferred-gate-return',
      'code-validator-classify-only',
      'test-writer-deferred-gate-return',
      'code-validator-validation-case-order',
      'test-writer-validation-case-order',
      'implementer-validation-case-order',
      'code-validator-check-exit-status',
      'docs-writer-check-exit-status',
      'e2e-tester-check-exit-status',
      'merge-conflict-resolver-check-exit-status',
      'test-writer-check-exit-status',
      'implementer-check-exit-status',
      'code-validator-fix-validation-scopes',
      'test-writer-fix-targeted-validation',
      'code-validator-full-suite-limits',
      'test-writer-full-suite-limits',
      'merge-conflict-resolver-time-label',
      'merge-conflict-resolver-requirement-deltas',
      'doc-categories-system-state-exception',
    ],
  );
});

// Invariant: the code-span delta permits only collapsing a doubled backtick pair around a rendered
// worker or internal-tool reference, any number of times; any other body change still fails.
test('the code-span placeholder delta collapses only doubled reference pairs', () => {
  const before =
    `${BASE_BODY}Tell \`\`effective-flow-code-validator\`\` and \`\`tools/apply-plan.md\`\`; ` +
    `ask \`\`effective-flow-code-validator\`\` again.\n`;
  const after =
    `${BASE_BODY}Tell \`effective-flow-code-validator\` and \`tools/apply-plan.md\`; ` +
    `ask \`effective-flow-code-validator\` again.\n`;
  assert.deepEqual(
    compareNativeSidecar(
      'claude',
      'effective-flow-rust-reviewer',
      claude({ effort: 'high', body: before }),
      claude({ effort: 'high', body: after }),
    ),
    ['code-span-placeholder-pairs'],
  );
  assert.throws(
    () =>
      compareNativeSidecar(
        'claude',
        'effective-flow-rust-reviewer',
        claude({ effort: 'high', body: before }),
        claude({ effort: 'high', body: after.replace('again', 'once more') }),
      ),
    /body drift outside the expected deltas/,
  );
  assert.throws(
    () =>
      compareNativeSidecar(
        'claude',
        'effective-flow-rust-reviewer',
        claude({ effort: 'high', body: `${BASE_BODY}\`\`plain\`\`\n` }),
        claude({ effort: 'high', body: `${BASE_BODY}\`plain\`\n` }),
      ),
    /body drift outside the expected deltas/,
  );
});

// The progress delta permits only the exact conditional pointer on the worker-start bullet.
// A relocated pointer or a weakened load condition remains an unrelated body edit.
test('the conditional progress delta composes and rejects relocation or condition drift', () => {
  const progress = MANDATE_BODY.replace(
    `${WORKER}${TIER_SENTENCE}`,
    `${WORKER}${TIER_SENTENCE}${PROGRESS_SENTENCE}`,
  );
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: BASE_BODY }),
      codex({ body: progress }),
    ),
    ['delegation-mandate-model-tiers', 'delegation-mandate-subagent-progress'],
  );
  for (const body of [
    MANDATE_BODY.replace('- Another bullet.', `- Another bullet.${PROGRESS_SENTENCE}`),
    progress.replace('known fallback workers skip it', 'all workers load it'),
  ]) {
    assert.throws(
      () =>
        compareNativeSidecar(
          'codex',
          'effective-flow-rust-reviewer',
          codex({ body: MANDATE_BODY }),
          codex({ body }),
        ),
      /body drift outside the expected deltas/,
    );
  }
});

// Invariant: the new exact replacement composes from the older baseline and the previous
// progress-bearing PR body without authorizing another edit or a native permission change.
test('the compact checkpoint delta composes from older and previous progress baselines', () => {
  const older = BASE_BODY.replace(WORKER, `${ANALYSIS}\n${WORKER}`);
  const previous = MANDATE_BODY.replace(WORKER, `${ANALYSIS}${LEAN_SENTENCE}\n${WORKER}`).replace(
    `${WORKER}${TIER_SENTENCE}`,
    `${WORKER}${TIER_SENTENCE}${PROGRESS_SENTENCE}`,
  );
  const current = previous.replace(PROGRESS_SENTENCE, COMPACT_PROGRESS_SENTENCE);
  for (const [harness, sidecar] of [
    ['claude', claude],
    ['codex', codex],
  ]) {
    const compare = (baseline, working) =>
      compareNativeSidecar(
        harness,
        'effective-flow-rust-reviewer',
        sidecar({ effort: 'high', body: baseline }),
        sidecar({ effort: 'high', body: working }),
      );
    assert.deepEqual(
      compare(older, current),
      [
        'delegation-mandate-model-tiers',
        'delegation-mandate-lean-orchestrator',
        'delegation-mandate-subagent-progress',
        'delegation-mandate-compact-checkpoint',
      ],
      harness,
    );
    assert.deepEqual(
      compare(previous, current),
      ['delegation-mandate-compact-checkpoint'],
      harness,
    );
    for (const body of [
      current.replace('Another bullet.', 'Another bullet!'),
      current.replace('workers never load it', 'workers may load it'),
      current.replace('at most 20 words', 'at most 200 words'),
      current.replace('ordinary parent event wait', 'any parent wait'),
      current
        .replace(COMPACT_PROGRESS_SENTENCE, '')
        .replace('- Another bullet.', `- Another bullet.${COMPACT_PROGRESS_SENTENCE}`),
      current + COMPACT_PROGRESS_SENTENCE,
    ]) {
      assert.throws(
        () => compare(previous, body),
        /body drift outside the expected deltas/,
        harness,
      );
    }
    const baseline = sidecar({ effort: 'high', body: previous });
    const permissionDrift = sidecar({ effort: 'high', body: current }).replace(
      harness === 'claude' ? 'tools: Read, Skill' : 'model_reasoning_effort = "high"',
      harness === 'claude' ? 'tools: Read, Skill, SendMessage' : 'model_reasoning_effort = "xhigh"',
    );
    assert.throws(
      () =>
        compareNativeSidecar(harness, 'effective-flow-rust-reviewer', baseline, permissionDrift),
      /configuration drift outside the expected deltas/,
    );
  }
});

// Invariant: the approved conditional checkpoint replacement is one exact body delta after the
// historical parent-chain replacement; prerequisite, recipient, bound, fallback and no-probe drift
// are unrelated edits, as are relocated, duplicated, or permission changes.
test('the conditional checkpoint delta is exact and composes after the parent-chain delta', () => {
  const previous = MANDATE_BODY.replace(
    `${WORKER}${TIER_SENTENCE}`,
    `${WORKER}${TIER_SENTENCE}${PARENT_CHAIN_SENTENCE}`,
  );
  const current = previous.replace(PARENT_CHAIN_SENTENCE, CONDITIONAL_PROGRESS_SENTENCE);
  for (const [harness, sidecar] of [
    ['claude', claude],
    ['codex', codex],
  ]) {
    assert.deepEqual(
      compareNativeSidecar(
        harness,
        'effective-flow-rust-reviewer',
        sidecar({ effort: 'high', body: previous }),
        sidecar({ effort: 'high', body: current }),
      ),
      ['delegation-mandate-conditional-checkpoint'],
      harness,
    );
    for (const body of [
      current.replace('confirmed a materially useful intermediate result', 'confirmed a result'),
      current.replace('necessary domain work remains', 'domain work remains'),
      current.replace(
        'Keep at most one per logical handoff',
        'Keep checkpoints per logical handoff',
      ),
      current.replace('checkpoint at most 20 words', 'checkpoint at most 200 words'),
      current.replace('that parent', 'an ancestor'),
      current.replace('parent idle/busy attestation or probe', 'parent idle probe'),
      current.replace('time/read/file-count trigger', 'time trigger'),
      current.replace('Stay silent for short work', 'Send for short work'),
      current.replace(
        CONDITIONAL_PROGRESS_SENTENCE,
        `${CONDITIONAL_PROGRESS_SENTENCE}${CONDITIONAL_PROGRESS_SENTENCE}`,
      ),
      current
        .replace(CONDITIONAL_PROGRESS_SENTENCE, '')
        .replace('- Another bullet.', `${CONDITIONAL_PROGRESS_SENTENCE}- Another bullet.`),
      current.replace('artificial work/delay', 'artificial work/delay and delay'),
    ])
      assert.throws(
        () =>
          compareNativeSidecar(
            harness,
            'effective-flow-rust-reviewer',
            sidecar({ effort: 'high', body: previous }),
            sidecar({ effort: 'high', body }),
          ),
        /body drift outside the expected deltas/,
        harness,
      );
    const permissionDrift = sidecar({ effort: 'high', body: current }).replace(
      harness === 'claude' ? 'tools: Read, Skill' : 'model_reasoning_effort = "high"',
      harness === 'claude' ? 'tools: Read, Skill, SendMessage' : 'model_reasoning_effort = "xhigh"',
    );
    assert.throws(
      () =>
        compareNativeSidecar(
          harness,
          'effective-flow-rust-reviewer',
          sidecar({ effort: 'high', body: previous }),
          permissionDrift,
        ),
      /configuration drift outside the expected deltas/,
      harness,
    );
  }
});

// Invariant: every native difference outside EXPECTED_NATIVE_DELTAS fails the baseline proof.
test('a delta outside the allowlist fails', () => {
  const cases = [
    [
      'Claude effort change in a standard worker',
      'claude',
      'effective-flow-code-validator',
      claude({ worker: 'effective-flow-code-validator', effort: 'xhigh', body: BASE_BODY }),
      claude({ worker: 'effective-flow-code-validator', effort: 'high', body: BASE_BODY }),
      /configuration drift outside the expected deltas: effective-flow-code-validator \(claude\): key "effort": "xhigh" -> "high"/,
    ],
    [
      'Claude effort moved to another level',
      'claude',
      'effective-flow-rust-reviewer',
      claude({ effort: 'xhigh', body: BASE_BODY }),
      claude({ effort: 'max', body: BASE_BODY }),
      /key "effort": "xhigh" -> "max"/,
    ],
    [
      'Claude model change beside the allowed effort change',
      'claude',
      'effective-flow-rust-reviewer',
      claude({ effort: 'xhigh', body: BASE_BODY }),
      claude({ model: 'sonnet', effort: 'high', body: BASE_BODY }),
      /key "effort": "xhigh" -> "high"; key "model": "opus" -> "sonnet"/,
    ],
    [
      'Codex model change in a standard worker',
      'codex',
      'effective-flow-code-validator',
      codex({ worker: 'effective-flow-code-validator', body: BASE_BODY }),
      codex({ worker: 'effective-flow-code-validator', model: 'gpt-6.2-sol', body: BASE_BODY }),
      /configuration drift outside the expected deltas: effective-flow-code-validator \(codex\): key "model": "gpt-5\.6-sol" -> "gpt-6\.2-sol"/,
    ],
    [
      'Codex model moved to another model',
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: BASE_BODY }),
      codex({ model: 'gpt-5.6-luna', body: BASE_BODY }),
      /key "model": "gpt-5\.6-sol" -> "gpt-5\.6-luna"/,
    ],
    [
      'Codex reasoning effort change beside the allowed model change',
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: BASE_BODY }),
      codex({ model: 'gpt-6.2-sol', effort: 'xhigh', body: BASE_BODY }),
      /key "model": "gpt-5\.6-sol" -> "gpt-6\.2-sol"; key "model_reasoning_effort": "high" -> "xhigh"/,
    ],
    [
      'Codex reasoning effort change',
      'codex',
      'effective-flow-rust-reviewer',
      codex({ effort: 'xhigh', body: BASE_BODY }),
      codex({ effort: 'high', body: BASE_BODY }),
      /configuration drift outside the expected deltas: effective-flow-rust-reviewer \(codex\): key "model_reasoning_effort"/,
    ],
    [
      'an unrelated body edit',
      'claude',
      'effective-flow-rust-reviewer',
      claude({ effort: 'xhigh', body: BASE_BODY }),
      claude({ effort: 'xhigh', body: BASE_BODY.replace('Another bullet.', 'Another bullet!') }),
      /body drift outside the expected deltas: effective-flow-rust-reviewer \(claude\)/,
    ],
    [
      'the mandate delta plus an unrelated body edit',
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: BASE_BODY }),
      codex({ body: MANDATE_BODY.replace('Another bullet.', 'Another bullet!') }),
      /body drift outside the expected deltas/,
    ],
    [
      'half of the mandate delta',
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: BASE_BODY }),
      codex({ body: BASE_BODY.replace(WORKER, `${WORKER}${TIER_SENTENCE}`) }),
      /body drift outside the expected deltas/,
    ],
    [
      'the tier sentence on another bullet than the worker-start bullet',
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: BASE_BODY }),
      codex({
        body: MANDATE_BODY.replace(`${WORKER}${TIER_SENTENCE}`, WORKER).replace(
          '- Another bullet.',
          `- Another bullet.${TIER_SENTENCE}`,
        ),
      }),
      /body drift outside the expected deltas/,
    ],
  ];
  for (const [name, harness, worker, baseline, working, expected] of cases) {
    assert.throws(() => compareNativeSidecar(harness, worker, baseline, working), expected, name);
  }
});

// Invariant: each tier configuration allowlist names exactly the agents existing at base whose
// source declares that tier (workers added since base have no base sidecar to edit): `deep` workers
// change the Claude effort and the Codex model, `deep-fast` implementers the Claude effort and the
// Codex model and reasoning effort, `standard` workers only the Codex model (the base build had no
// Codex Fast sidecars to compare). Each delta changes only its one key.
test('the tier configuration deltas cover exactly the workers of each tier', () => {
  const ofTier = (tier) =>
    readdirSync(new URL('../src/agents/', import.meta.url))
      .filter((name) => name.endsWith('.md'))
      .filter((name) =>
        new RegExp(`^tier: ${tier}$`, 'm').test(
          readFileSync(new URL(`../src/agents/${name}`, import.meta.url), 'utf8'),
        ),
      )
      .map((name) => `effective-flow-${name.slice(0, -3)}`)
      .filter((worker) => !EXPECTED_ADDED_WORKERS.includes(worker))
      .sort();
  const deep = ofTier('deep');
  const deepFast = ofTier('deep-fast');
  const standard = ofTier('standard');
  assert.equal(deep.length, 5);
  assert.equal(deepFast.length, 5);
  const tierDeltas = EXPECTED_NATIVE_DELTAS.configuration.filter(
    ({ id }) => !id.startsWith('claude-parent-messaging-'),
  );
  assert.deepEqual(
    tierDeltas.map(({ id, harness, key, from, to, workers }) => [
      id,
      harness,
      key,
      from,
      to,
      [...workers].sort(),
    ]),
    [
      ['claude-deep-tier-effort', 'claude', 'effort', 'xhigh', 'high', deep],
      ['codex-deep-tier-model', 'codex', 'model', 'gpt-5.6-sol', 'gpt-6.2-sol', deep],
      ['claude-deep-fast-tier-effort', 'claude', 'effort', 'xhigh', 'medium', deepFast],
      ['codex-deep-fast-tier-model', 'codex', 'model', 'gpt-5.6-sol', 'gpt-6.2-sol', deepFast],
      [
        'codex-deep-fast-tier-reasoning',
        'codex',
        'model_reasoning_effort',
        'high',
        'medium',
        deepFast,
      ],
      ['codex-standard-tier-model', 'codex', 'model', 'gpt-5.6-luna', 'gpt-6.1-terra', standard],
    ],
  );
  // A deep-fast implementer shows its Codex model and reasoning deltas together.
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-nodejs-implementer',
      codex({ worker: 'effective-flow-nodejs-implementer', body: BASE_BODY }),
      codex({
        worker: 'effective-flow-nodejs-implementer',
        model: 'gpt-6.2-sol',
        effort: 'medium',
        body: BASE_BODY,
      }),
    ),
    ['codex-deep-fast-tier-model', 'codex-deep-fast-tier-reasoning'],
  );
  // A reviewer keeps its deep reasoning effort: the deep-fast reasoning delta is not its own.
  assert.throws(
    () =>
      compareNativeSidecar(
        'codex',
        'effective-flow-rust-reviewer',
        codex({ body: BASE_BODY }),
        codex({ model: 'gpt-6.2-sol', effort: 'medium', body: BASE_BODY }),
      ),
    /configuration drift/,
  );
});

test('a sidecar splits into native configuration and prompt body', () => {
  assert.deepEqual(splitNativeSidecar('claude', claude({ effort: 'high', body: 'B\n' }), 'x'), {
    configuration:
      '---\nname: effective-flow-rust-reviewer\nmodel: opus\neffort: high\ntools: Read, Skill\n---\n',
    body: 'B\n',
  });
  const split = splitNativeSidecar('codex', codex({ body: '\nB\n' }), 'x');
  assert.equal(split.body, '\nB\n');
  assert.doesNotMatch(split.configuration, /\nB\n/);
  assert.throws(() => splitNativeSidecar('codex', 'name = "x"\n', 'x'), /missing prompt body/);
  assert.throws(() => splitNativeSidecar('claude', 'body only\n', 'x'), /missing frontmatter/);
});

// Invariant: the report lists declared added workers sorted, before the used deltas.
test('the report names each used delta with its workers', () => {
  assert.equal(formatBaselineReport('abc1234', new Map()), 'Native agents match abc1234\n');
  assert.equal(
    formatBaselineReport('abc1234', new Map(), ['effective-flow-z', 'effective-flow-y']),
    'Native agents match abc1234\nExpected added workers: effective-flow-y, effective-flow-z\n',
  );
  assert.equal(
    formatBaselineReport(
      'abc1234',
      new Map([
        ['delegation-mandate-model-tiers', new Set(['effective-flow-b', 'effective-flow-a'])],
        ['claude-deep-tier-effort', new Set(['effective-flow-b'])],
      ]),
    ),
    'Native agents match abc1234\n' +
      'Expected delta claude-deep-tier-effort: effective-flow-b\n' +
      'Expected delta delegation-mandate-model-tiers: effective-flow-a, effective-flow-b\n',
  );
});

// Invariant: messaging approvals cover exactly the Claude base/Fast roles existing at base and change only
// the leading SendMessage capability; unrelated tool, model, sandbox and prompt drift still fail.
test('four reviewed messaging deltas grant only SendMessage to the exact source-derived roster', () => {
  const groups = EXPECTED_NATIVE_DELTAS.configuration.filter(({ id }) =>
    id.startsWith('claude-parent-messaging-'),
  );
  assert.deepEqual(
    groups.map(({ id }) => id),
    [
      'claude-parent-messaging-1',
      'claude-parent-messaging-2',
      'claude-parent-messaging-3',
      'claude-parent-messaging-4',
    ],
  );
  const sourceRoles = readdirSync(new URL('../src/agents/', import.meta.url)).filter((name) =>
    name.endsWith('.md'),
  );
  const covered = [];
  for (const delta of groups) {
    assert.equal(delta.harness, 'claude');
    assert.equal(delta.key, 'tools');
    assert.equal(delta.to, `SendMessage, ${delta.from}`);
    assert.doesNotMatch(delta.to, /(?:^|, )(?:Agent|Task)(?:\(|,|$)/);
    for (const worker of delta.workers) {
      covered.push(worker);
      const before = claude({ worker, effort: 'high', body: BASE_BODY }).replace(
        'tools: Read, Skill',
        `tools: ${delta.from}`,
      );
      const after = before.replace(`tools: ${delta.from}`, `tools: ${delta.to}`);
      assert.deepEqual(compareNativeSidecar('claude', worker, before, after), [delta.id]);
      for (const tools of [
        `${delta.to}, Agent`,
        `${delta.to}, Task`,
        `${delta.to}, WebFetch`,
        `${delta.from}, SendMessage`,
      ])
        assert.throws(
          () =>
            compareNativeSidecar(
              'claude',
              worker,
              before,
              before.replace(`tools: ${delta.from}`, `tools: ${tools}`),
            ),
          /configuration drift/,
        );
    }
  }
  assert.equal(new Set(covered).size, covered.length, 'no duplicate role can hide a missing role');
  const bases = sourceRoles
    .map((file) => `effective-flow-${file.slice(0, -3)}`)
    .filter((worker) => !EXPECTED_ADDED_WORKERS.includes(worker));
  const fast = [...FAST_PROFILE_AGENTS].map((role) => `effective-flow-${role}-fast`);
  assert.deepEqual(covered.sort(), [...bases, ...fast].sort());
});

test('parent-chain body delta is exact and rejects routing or checkpoint-authority drift', () => {
  const tracking = readFileSync(new URL('../src/shared/task-tracking.md', import.meta.url), 'utf8');
  const oldTracking = '- when the task is done in fewer than three simple steps\n';
  const addition = tracking.slice(tracking.indexOf(oldTracking) + oldTracking.length);
  const previous =
    MANDATE_BODY.replace(
      `${WORKER}${TIER_SENTENCE}`,
      `${WORKER}${TIER_SENTENCE}${COMPACT_PROGRESS_SENTENCE}`,
    ) + oldTracking;
  const current = previous.replace(COMPACT_PROGRESS_SENTENCE, PARENT_CHAIN_SENTENCE) + addition;
  const compare = (text) =>
    compareNativeSidecar(
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: previous }),
      codex({ body: text }),
    );
  assert.deepEqual(compare(current), ['delegation-mandate-parent-chain-progress']);
  for (const text of [
    current.replace('checkpoint at most 20 words', 'checkpoint at most 200 words'),
    current.replace('no sibling/cross-session/ancestor messages', 'allow ancestor messages'),
    current.replace(
      'permission forwarding or message-based approvals',
      'permission forwarding allowed',
    ),
    current.replace('same-session calls integrate', 'same-session calls spawn'),
  ])
    assert.throws(() => compare(text), /body drift outside the expected deltas/);
});

// Invariant: the triviality-scope clause is permitted only between the exception's definition and
// the lean-orchestrator sentence it precedes; it composes onto a lean baseline and fails anywhere
// else.
test('the triviality-scope delta composes before the lean sentence and rejects relocation', () => {
  const lean = MANDATE_BODY.replace(WORKER, `${ANALYSIS}${LEAN_SENTENCE}\n${WORKER}`);
  const scoped = lean.replace(ANALYSIS, `${ANALYSIS}${TRIVIALITY_SCOPE_SENTENCE}`);
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: lean }),
      codex({ body: scoped }),
    ),
    ['delegation-mandate-triviality-scope'],
  );
  assert.throws(
    () =>
      compareNativeSidecar(
        'codex',
        'effective-flow-rust-reviewer',
        codex({ body: lean }),
        codex({
          body: lean.replace('- Another bullet.', `- Another bullet.${TRIVIALITY_SCOPE_SENTENCE}`),
        }),
      ),
    /body drift outside the expected deltas/,
  );
});

// Invariant: the await-commands rule is permitted only between the leaf definition and the
// handoff rule it precedes; it composes onto the current mandate body and fails anywhere else.
test('the await-commands delta composes after the leaf definition and rejects relocation', () => {
  const leafEnd = 'instead of seeking it through child delegation.';
  const awaiting = MANDATE_BODY.replace(leafEnd, `${leafEnd}${AWAIT_COMMANDS_SENTENCE}`);
  assert.notEqual(awaiting, MANDATE_BODY);
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-rust-reviewer',
      codex({ body: MANDATE_BODY }),
      codex({ body: awaiting }),
    ),
    ['delegation-mandate-await-commands'],
  );
  assert.throws(
    () =>
      compareNativeSidecar(
        'codex',
        'effective-flow-rust-reviewer',
        codex({ body: MANDATE_BODY }),
        codex({
          body: MANDATE_BODY.replace(
            '- Another bullet.',
            `- Another bullet.${AWAIT_COMMANDS_SENTENCE}`,
          ),
        }),
      ),
    /body drift outside the expected deltas/,
  );
});

// Invariant: a base worker added since the pinned base passes only when declared in
// EXPECTED_ADDED_WORKERS, absent at base and present in the working inventory; any other base
// membership change still fails.
test('only declared added workers may extend the base worker membership', () => {
  assert.deepEqual(EXPECTED_ADDED_WORKERS, ['effective-flow-acceptance-reviewer']);
  assert.ok(Object.isFrozen(EXPECTED_ADDED_WORKERS));
  const base = ['effective-flow-code-validator', 'effective-flow-rust-reviewer'];
  const added = 'effective-flow-acceptance-reviewer';
  for (const harness of ['claude', 'codex']) {
    assert.deepEqual(reconcileAddedBaseWorkers(harness, base, [added, ...base]), [added]);
    assert.throws(
      () => reconcileAddedBaseWorkers(harness, base, [added, ...base, 'effective-flow-undeclared']),
      new RegExp(`^Error: ${harness} base worker membership changed$`),
    );
    assert.throws(
      () => reconcileAddedBaseWorkers(harness, base, [added, base[0]]),
      /base worker membership changed/,
    );
    assert.throws(
      () => reconcileAddedBaseWorkers(harness, [added, ...base], [added, ...base]),
      new RegExp(`${harness} declared added worker ${added} already exists at base`),
    );
    assert.throws(
      () => reconcileAddedBaseWorkers(harness, base, base),
      new RegExp(`${harness} declared added worker ${added} is missing from the working build`),
    );
  }
});

function bodyDeltaIds(baselineBody, workingBody, body) {
  return compareNativeSidecar(
    'claude',
    'effective-flow-rust-reviewer',
    claude({ effort: 'xhigh', body: baselineBody }),
    claude({ effort: 'xhigh', body: workingBody }),
    { configuration: [], body },
  );
}

// Invariant: when several delta combinations yield the working body, the one with the numerically
// smallest mask (bit i for delta i) wins, whichever a depth-first walk reaches first: {3} (mask 8)
// beats {0,3} (mask 9), and {0,1} (mask 3) beats {2} (mask 4).
test('an ambiguous body delta match resolves to the smallest delta mask', () => {
  assert.deepEqual(
    bodyDeltaIds('a', 'c', [
      { id: 'd0', edits: [{ from: 'a', to: 'b' }] },
      { id: 'd1', edits: [{ from: 'x', to: 'y' }] },
      { id: 'd2', edits: [{ from: 'z', to: 'w' }] },
      { id: 'd3', edits: [{ pattern: /[ab]/g, replacement: 'c' }] },
    ]),
    ['d3'],
  );
  assert.deepEqual(
    bodyDeltaIds('p', 'r', [
      { id: 'd0', edits: [{ from: 'p', to: 'q' }] },
      { id: 'd1', edits: [{ from: 'q', to: 'r' }] },
      { id: 'd2', edits: [{ pattern: /p/g, replacement: 'r' }] },
    ]),
    ['d0', 'd1'],
  );
});

// node:test cannot stop or fail a synchronous test on its timeout, so the bound is asserted on the
// measured duration and the test timeout stays only as a backstop.
function timedBodyDeltaIds(baselineBody, workingBody, body) {
  const started = performance.now();
  let error;
  try {
    bodyDeltaIds(baselineBody, workingBody, body);
  } catch (caught) {
    error = caught;
  }
  return { error, elapsed: performance.now() - started };
}

// Invariant: inapplicable body deltas are pruned, so a no-match over them stays linear instead of
// trying all 2^n delta masks. With 24 deltas the former mask loop took about 9 s locally and the
// whole test about 2 ms, so the 250 ms bound separates the two by more than 20x either way.
test('a no-match over twenty-four inapplicable body deltas fails fast', { timeout: 5_000 }, () => {
  const body = Array.from({ length: 24 }, (_, index) => ({
    id: `missing-${index}`,
    edits: [{ from: `missing-${index}`, to: `present-${index}` }],
  }));
  const { error, elapsed } = timedBodyDeltaIds('base body\n', 'working body\n', body);
  assert.match(error?.message ?? '', /body drift outside the expected deltas/);
  assert.ok(elapsed < 250, `24 inapplicable deltas took ${elapsed.toFixed(1)} ms, bound 250 ms`);
});

// Invariant: k independently applicable body deltas span 2^k combinations without a match, and
// twelve of them (4,096 leaves) stay inside a fixed cost bound. Both the pruned walk and the former
// mask loop must visit every leaf here, so this bounds the exhaustive case without telling the two
// algorithms apart; it took 3-8 ms locally against the 500 ms bound.
test('a no-match over twelve applicable body deltas stays bounded', { timeout: 10_000 }, () => {
  const tokens = Array.from({ length: 12 }, (_, index) => `token-${index}`);
  const body = tokens.map((token) => ({
    id: token,
    edits: [{ from: `<${token}>`, to: `[${token}]` }],
  }));
  const { error, elapsed } = timedBodyDeltaIds(
    tokens.map((token) => `<${token}>`).join('\n'),
    'unrelated working body\n',
    body,
  );
  assert.match(error?.message ?? '', /body drift outside the expected deltas/);
  assert.ok(elapsed < 500, `12 applicable deltas took ${elapsed.toFixed(1)} ms, bound 500 ms`);
});

// Invariant: the top-level gate-run deltas add exactly one load pointer per gate-running worker
// (two in the code validator) at their declared position; a pointer placed elsewhere is drift.
test('the deferred-gate and classify-only pointer deltas compose and reject relocation', () => {
  const attribution =
    '**Load on demand:** Read `shared/build-failure-attribution.md`, when the handoff carries the line `Failure attribution: base-ci-then-local`.';
  const environment =
    "**Load on demand:** Read `shared/validation-environment-unsupported.md`, when the project's test entrypoint stopped at its own preflight.";
  const deferred =
    '**Load on demand:** Read `shared/deferred-gate-return.md`, when the handoff carries `Deferred gate: top-level`.';
  const classify =
    '**Load on demand:** Read `shared/classify-only-validation.md`, when the handoff carries the line `Validation scope: classify-only`.';
  const base = `\n${attribution}\n\n${environment}\n`;
  assert.deepEqual(
    compareNativeSidecar(
      'codex',
      'effective-flow-code-validator',
      codex({ worker: 'effective-flow-code-validator', body: base }),
      codex({
        worker: 'effective-flow-code-validator',
        body: `\n${attribution}\n\n${deferred}\n\n${classify}\n\n${environment}\n`,
      }),
    ),
    ['code-validator-deferred-gate-return', 'code-validator-classify-only'],
  );
  assert.throws(
    () =>
      compareNativeSidecar(
        'codex',
        'effective-flow-code-validator',
        codex({ worker: 'effective-flow-code-validator', body: base }),
        codex({
          worker: 'effective-flow-code-validator',
          body: `\n${attribution}\n\n${environment}\n\n${deferred}\n`,
        }),
      ),
    /body drift outside the expected deltas/,
  );
  const writerEnvironment =
    "**Load on demand:** Read `shared/validation-environment-unsupported.md`, when a test run you start stops at the project's own environment preflight with a report naming a failed check, or a check reports version control unavailable.";
  assert.deepEqual(
    compareNativeSidecar(
      'claude',
      'effective-flow-test-writer',
      claude({
        worker: 'effective-flow-test-writer',
        effort: 'medium',
        body: `${writerEnvironment}\n`,
      }),
      claude({
        worker: 'effective-flow-test-writer',
        effort: 'medium',
        body: `${writerEnvironment}\n\n${deferred}\n`,
      }),
    ),
    ['test-writer-deferred-gate-return'],
  );
  const resolverTail =
    'temporary space, is a failing check, reported `FAILED` and never skipped.\n\nCarry the exact commands';
  assert.deepEqual(
    compareNativeSidecar(
      'claude',
      'effective-flow-merge-conflict-resolver',
      claude({
        worker: 'effective-flow-merge-conflict-resolver',
        effort: 'high',
        body: resolverTail,
      }),
      claude({
        worker: 'effective-flow-merge-conflict-resolver',
        effort: 'high',
        body: resolverTail.replace('\n\nCarry', `\n\n${deferred}\n\nCarry`),
      }),
    ),
    ['merge-conflict-resolver-deferred-gate-return'],
  );
});
