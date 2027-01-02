import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  extractBody,
  parseAskBlock,
  renderBody,
  resolveEagerIncludes,
  resolveLazyIncludes,
} from '../build-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');
const source = (...parts) => readFileSync(join(SRC, ...parts), 'utf8');
const shared = (name) => source('shared', `${name}.md`);
const toolBody = (name) => extractBody(source('tools', `${name}.md`));

function eager(body, context = 'test') {
  return resolveEagerIncludes(body, {
    context,
    readFragment: (name) => shared(name),
  });
}

test('approval offer rescans at the advanced delta pin and stops once its shared retry is spent', () => {
  const offer = shared('plan-overlap-offer').replace(/\s+/g, ' ');
  assert.match(
    offer,
    /successful delta precheck at a different OID than the advisory requires a repeat of the advisory then final view at that OID/,
  );
  assert.match(
    offer,
    /Allow one such repeat across the whole offer, including after reconfirmation\. Further movement ends the offer with the same retry instruction, even when the retry's inventory was unavailable/,
  );
  assert.match(
    offer,
    /If refreshed matches contain any new displayed overlap, show the update before recording the decision\. Explicitly ask again about the pending decision with the same digest/,
  );
  assert.match(offer, /After reconfirmation repeat the final sequence/);
  assert.match(offer, /end the offer and tell the person to rerun `review <plan>`/);
});

function closure() {
  const seen = new Set();
  // The router embeds the session-title checkpoints eagerly in every tool run, so they belong to
  // the closure of both tools although neither includes them itself.
  const queue = ['tools/plan.md', 'tools/plan-review.md', 'shared/session-title-checkpoints.md'];
  while (queue.length) {
    const relative = queue.shift();
    if (seen.has(relative)) continue;
    seen.add(relative);
    const text = source(...relative.split('/'));
    for (const match of text.matchAll(
      /^```(?:include|lazy-include)\n([^\n]+)(?:\nwhen:[^\n]+)?\n```/gm,
    )) {
      const name = match[1].trim();
      if (!['unattended-planning', 'planning-readiness'].includes(name))
        queue.push(`shared/${name}.md`);
    }
  }
  return [...seen].sort();
}

const QUESTION_RE = /\bask(s|ed)?\b|\bclarif(y|ication)\b|\bconfirm(ation)?\b|AskUserQuestion/i;
const FENCE_RE = /^```ask\s*$/;
// Frozen lexical closure inventory: each entry must be explained by a mapped site or by a
// boundary/setup reason. The exact source line text is retained in the collected key, so a new
// question cannot pass by merely preserving the old count. Duplicate lines retain their count.
const QUESTION_INVENTORY = Object.freeze(
  Object.entries({
    'shared/apply-source-detection.md': [
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '(leftover forge issue or tool shorthand) and is asked about instead of guessed. Multiple',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'asks (see "Ambiguity and fallbacks").',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '`<RUNTIME_STATE_ROOT>/.effective-flow/review/` directory) and asks for the specific source. If the resolved',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '- **`ambiguous`:** name the competing interpretations and ask, instead of',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'and `plain-issue`): do not guess. Ask the user to split the list by target type,',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'or — in the router — route per issue. Conservative: ask. A list that mixes a forge reference',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'with an external-target reference is never resolved heuristically either: ask the user to split',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '- **Unresolvable path:** `ambiguous` → ask or error message; point to `<plan.dir>/` for direct lookup.',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'handle. On `none`/`ambiguous`/mixed list: ask.',
      ],
    ],
    'shared/central-reasoning-delegation.md': [
      [
        'P-ESC',
        "completed: its resume hint asks for the checked scope plus `DONE`/`ABORT`, then the protocol's retry",
      ],
    ],
    'shared/chat-language.md': [
      [
        'not-a-site: Guided setup alone asks for chat language; the planning envelope already supplies resolved context',
        'read-only, asks `Chat` in that language as its first substantive question, and then binds the',
      ],
      [
        'not-a-site: setup persistence confirmation is outside plan and file-review execution',
        "German are pending `en`/`de`, and none is persisted before setup's common confirmation. Express,",
      ],
      [
        'not-a-site: defines the language of interactive output rather than a question to invoke',
        "Scope is every interactive output: free prose, status updates, completion reports, an `ask` block's header,",
      ],
    ],
    'shared/completion-protocol.md': [
      [
        'P-ESC',
        '- clarify the options as free text: complete manually, continue with the next phase, abort the workflow',
      ],
    ],
    'shared/config-migration.md': [
      [
        'not-a-site: describes a null completion default; P-PUB prevents completion selection in this run',
        '`state: unset` is not set → the owning tool\'s default; `value: null` is explicit and means "ask',
      ],
      [
        'not-a-site: describes completion configuration values; P-PUB prevents completion selection in this run',
        'at run time" (no `delivery.completion` → default `merge`; `delivery.completion | null` → ask).',
      ],
      [
        'not-a-site: describes PR-review configuration values; P-PUB prevents PR review in this run',
        '- **`delivery.prReview`** → `ask`, `always`, or `off`; unset resolves to `ask`. What it governs is',
      ],
    ],
    'shared/doc-categories.md': [
      [
        'P-DOC',
        'the write boundary, the target-path approval, and the collision clarification in either case, and',
      ],
    ],
    'shared/issue-tracker-forge.md': [
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'per-run confirmation by the user. This gate binds every publisher of review findings and',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'target alike. The producing workflow owns the classification and the confirmation',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '- **Confirmation before publication:** publication happens only after an explicit user decision in',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '- **Ambiguous host:** use `remoteToolOverride` or a per-run hint; if both are unclear, ask the user.',
      ],
    ],
    'shared/language-rules.md': [
      [
        'R-LNG',
        'requests translation. If it is mixed or unclear, clarify before changing human-readable prose.',
      ],
    ],
    'shared/memory-state.md': [
      [
        'not-a-site: a delegated worker returns lock diagnostics and never asks during planning',
        'A delegated worker returns these diagnostics to its orchestrator and never asks the user; a',
      ],
      [
        'not-a-site: a delegated worker reports a failed migrate-once retry and never asks during planning',
        'and never asks the user.',
      ],
      [
        'not-a-site: orphan removal belongs to explicit cleanup, never plan or file review',
        'obtain explicit user confirmation for that observation, and run `lock break` with the observed',
      ],
    ],
    'shared/next-steps.md': [
      [
        'not-a-site: selects the terminal open-points recommendation without asking a question',
        'If `plan` Phase 7 or a returned plan review requires clarification, select its',
      ],
      [
        'not-a-site: names the own clarification record as next-step evidence; it asks nothing',
        'its clarification and decomposition records under the author rule of',
      ],
      [
        'not-a-site: recommends the issue clarification tool without invoking it or asking a question',
        'established tracker is explicitly retained for clarification, recommend',
      ],
      [
        'not-a-site: describes when the terminal open-points recommendation applies',
        'The `plan` open-points row applies whenever Phase 7 requires clarification, including after a',
      ],
    ],
    'shared/outcome-continuation.md': [
      [
        'not-a-site: continuing inside existing authority explicitly needs no redundant confirmation',
        'unknown time/cost is no usable bound. Resume without redundant confirmation when guarantees,',
      ],
      [
        'P-CLR',
        'endpoint blocked while independent authorized work proceeds. Ask only for changed commitments',
      ],
      ['P-CLR', 'or missing authority; an unattended run returns a blocker and asks nothing.'],
    ],
    'shared/issue-tracker.md': [
      ['P-TRK', '```ask'],
      ['P-TRK', 'header: Tracker'],
    ],
    'shared/issue-planning-input.md': [
      [
        'not-a-site: describes reading the plan-issue clarification record; it asks nothing',
        '- **Clarification record:** take its clarified decisions as maintainer input and its open questions',
      ],
      [
        'not-a-site: the update basis of plan-issue, which planning never runs',
        'clarification and the decomposition record as their update basis and never creates a second one',
      ],
    ],
    'shared/runner-comment-records.md': [
      [
        'not-a-site: a table row naming the clarification comment marker; it asks nothing',
        '| `<!-- effective-flow-clarification -->` | clarified decisions and open questions |',
      ],
    ],
    'shared/remote-tracker-operations.md': [
      [
        'not-a-site: an operation-reference row for the plan-issue clarification comment builder',
        '| `clarification-comment-build`        | local          | `comment.body` or `body`                                                                 | `visibility`                                                                                        | `kind`, `marker`, `body`, `openQuestions`                                                       | refuses `hidden`; exactly the two sections; secret boundary                          |',
      ],
    ],
    'shared/tracker-target.md': [
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        '- **Byte-identical identity keys.** `<!-- effective-flow-clarification -->`,',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        '| create a comment                  | status, clarification and decomposition comments                                            |',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        '| update a comment by its ID        | the idempotent update of one own clarification or decomposition comment                     |',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        'capability, and leaves clarification available. It never falls back',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        'clarification comment cannot stay single, and one without description search, where',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        'display name and stable value. A gated run may use that value for this run only after confirmation;',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        'heuristically: ask the user to split the call by target.',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        'leftover forge issue or a shorthand of the external tool. Ask instead of guessing.',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        'run may use that value for this run only after confirmation; only `{{SKILL:setup}}` persists it. A',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        'to enable a write an operator is about to authorize, and observation asks nothing and writes nothing;',
      ],
      [
        'not-a-site: an external target loads only on the interactive external-issue path the envelope never reaches',
        'two systems, and degrading to a local report would hide work the user asked to publish. Ask the',
      ],
    ],
    'shared/plan-issue-local-source.md': [
      [
        'P-LOC',
        '- An archive-only match is already implemented; report its location and ask below. A non-archived',
      ],
      ['P-LOC', '```ask'],
      ['P-LOC', 'header: Archive plan'],
    ],
    'shared/plan-lint.md': [
      [
        'P-VAL',
        'clarification gate — stay normative; the script only evaluates their countable rules. Judgment',
      ],
      [
        'P-VAL',
        'fall back to evaluating these rules by hand. The clarification gate treats the plan as **not',
      ],
    ],
    'shared/plan-approval.md': [
      [
        'not-a-site: the run approval belongs to the interactive concept offer, never to a plan',
        '```ask',
      ],
      [
        'not-a-site: the run approval belongs to the interactive concept offer, never to a plan',
        'header: Approval',
      ],
      [
        'not-a-site: the run approval belongs to the interactive concept offer, never to a plan',
        "`offer: ready` admits the question below; with `blocked` name its `blocker` in one line and ask step 2's",
      ],
      [
        'not-a-site: the final confirmation of a concept run is asked by merge-gate, never while planning',
        "returns one. The final confirmation of a concept run's pull request (`concept-delivery`) is no receipt",
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        "- **Forgejo:** only a self-confirmation comment by the runner's own proven login whose raw record",
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        '### Forge confirmation',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        '```ask',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        '`approval-view-missing` asks for the leading view to be added, `approval-view-ambiguous` for',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        'view must be narrowed, and a plan may be split; `approval-view-invalid-character` asks for the',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        '1. Run `view`. When `offer` is `blocked`, print its `blocker` and skip the confirmation:',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        '2. Ask whether the person approves this view, naming the digest prefix. For a concept ask once',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        'delegated or non-interactive run never asks, never writes a receipt and treats no answer as',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        'header: Approval',
      ],
      [
        'not-a-site: migration approval describes helper inputs and never offers a decision in an unattended planning run',
        'inputs for `view`, `offer-check`, `receipt-write` and `verify`. Confirmation uses the full',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        'plan carries this view. `withdraw-intent <digest>` withdraws it. A runner verifies the confirmation',
      ],
      [
        'not-a-site: intent approval is an interactive-only offer never asked in an unattended run',
        'refused (`reason: approval-comment-update`), and a run never asks an agent to post it or offers to',
      ],
    ],
    'shared/plan-overlap-offer.md': [
      ...[
        'identity, shared IDs and capability keys, disregarding head OIDs and display order. Track asked',
        'refresh at the last successful delta OID when present, otherwise ask the inventory for the live',
        'changed, display a fresh eligible view and ask for approval of that digest. If the digest is the',
        'decision. Explicitly ask again about the pending decision with the same digest, even if the',
        'approval view stayed identical. For a hint after `Not now`, obtain confirmation of the displayed',
        '`review <plan>`. Never repeat a prompt for an already asked digest and displayed match set.',
      ].map((line) => [
        'not-a-site: overlap reconfirmation is part of interactive plan approval only',
        line,
      ]),
    ],
    'shared/plan-contract.md': [
      [
        'not-a-site: a pointer to the approval contract, which asks nothing in an unattended run',
        'it is added. Offer, receipt, forge confirmation and the decision: `shared/plan-approval.md`.',
      ],
    ],
    'shared/plan-publication.md': [
      [
        'not-a-site: the end-state gate reports why it withholds the publication offer',
        'the count or review result that requires clarification.',
      ],
      ['P-PUB', 'plan stays local as today. Ask nothing and report no publication line.'],
      ['P-PUB', 'no separate completion question is asked.'],
      ['P-PUB', 'reason: ask nothing, write nothing, and report it.'],
      ['P-PUB', 'asked or written; a nonzero exit is its own named reason.'],
      [
        'P-PUB',
        '`git -C <RUNTIME_STATE_ROOT> rev-parse <fetched head OID>:<P>`, there is nothing to republish: ask',
      ],
      [
        'P-PUB',
        'Ask exactly once, naming the remote, the base branch, the branch, that the pull request is a draft,',
      ],
      ['P-PUB', '```ask'],
      ['P-PUB', 'header: Publish plan'],
      [
        'P-PUB',
        'Then confirm the draft, because Forgejo can ignore the work-in-progress prefix a draft request',
      ],
      [
        'not-a-site: names the approval digest publication reports; it asks nothing',
        'digest as `approvalDigest` beside `commitOid` for the confirmation `shared/plan-approval.md` owns.',
      ],
    ],
    'shared/plan-reference-routing.md': [
      [
        'P-NUM',
        '- `ambiguous`: ask the user which of `data.candidates` is meant; never pick one heuristically.',
      ],
      [
        'P-REV',
        '- exactly one status line `**Planungsstatus:** Umgesetzt` or `**Plan status:** Implemented` → ask the user whether the plan should be implemented again, only checked, or whether the workflow should be aborted.',
      ],
      [
        'P-REV',
        'implemented and ask. If not, ask whether the plan should be used as an unbuilt specification.',
      ],
      [
        'P-REV',
        '- only ask to continue if the user explicitly wants to use the plan with the current workflow anyway',
      ],
      ['P-VAL', 'The check for open or unclarified points is handled by the "clarification gate"'],
    ],
    'shared/planning-batch.md': [
      [
        'P-BAT',
        'format. Consecutive ask calls with no analysis in between count as one round when the host caps',
      ],
    ],
    'shared/pr-review-comments.md': [
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        "`{{SKILL:merge-gate}}`'s set-aside confirmation is the one that does – has to take the thread's `url`",
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'report the still-pending checks and ask the user instead – **once per run**, not once per repeated',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'wait, so a consumer that waits again later reports the pending checks and asks nothing.',
      ],
    ],
    'shared/pr-review-integration.md': [
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        "A `local-only` finding reaches a pull request only after the gate's explicit per-run confirmation,",
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'asked. It never counts a withheld finding or one whose normalized signature already appears under',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'Governed by the configuration key `delivery.prReview` with the values `ask` (default), `always`, and',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '- `ask` — resolved by the run state:',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '- **gated** — ask exactly once with the question below.',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '```ask',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'when: a delivery created or reused a pull request, `delivery.prReview` is `ask` or unset, and the run is gated or a validated interactive build relay',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'header: PR review',
      ],
    ],
    'shared/requirement-deltas.md': [
      [
        'not-a-site: the final confirmation of a concept run is asked by merge-gate, never while planning',
        'before a base sync can authorize delivery, with one exception: when the final confirmation of a',
      ],
      [
        'not-a-site: the final confirmation of a concept run is asked by merge-gate, never while planning',
        'concept run is the only failure, `concept-delivery` "The confirmation gap" admits one base sync. On',
      ],
      [
        'not-a-site: the final confirmation of a concept run is asked by merge-gate, never while planning',
        '`final-confirmation`, or a `delta-order-*`, `delta-publication-refused` or `delivery-confirmation-*`',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'and `rollback`. Repeat the exact chosen action after confirmation with the returned version as',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'confirmation with the returned version as `confirmVersion`. An unverified owner keeps the lock in place.',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        "undone and that the workflow no longer merges the PR, and obtain the user's explicit confirmation.",
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'commit in cleanup and obtain confirmation that it contains the whole recorded delivery.',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'Supply that exact OID as `reconcileCommit` in the cleanup replay preview and confirmation. A changed',
      ],
    ],
    'shared/review-depth.md': [
      [
        'not-a-site: a reviewer re-check verifying a corrected finding, not a user question; P-BAT skips the ladder that loads it',
        '- (c) the scoped re-check cannot confirm a corrected finding as resolved — triggering paths: that',
      ],
    ],
    'shared/security-disclosure-gate.md': [
      [
        'not-a-site: the capture-only scope exempts its drafts from the publication offer; planning never invokes capture',
        'Publication offer `ask`, and Pre-commit use do not apply: the session retains the source and a',
      ],
      [
        'not-a-site: points to the capture-only per-draft confirmation, not a question in planning',
        'skipped flagged draft is repeated in full in chat. The separate per-draft disclosure confirmation',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'severity, and short title, then ask. Keeping them local is the default: an unanswered, skipped, or',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '```ask',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'header: Security',
      ],
    ],
    'shared/worktree-conflict-stop.md': [
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '**Interactive run.** Ask before `path-prepare`, quoting the computed path and the forbidding',
      ],
    ],
    'shared/worktree-integration.md': [
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'Only when the user explicitly asks for in-place work without a worktree and wants no',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '"prReview": "ask"',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '- `delivery.prReview`: `"ask"` (a gated run asks once per created pull request)',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '- `delivery.prReview`: `"ask"`, `"always"`, `"off"`',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'so handback step 3 never asks again.',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'scope, files recorded as produced by the workflow, or explicit user confirmation. Preserve',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'The workflow must know the files to include or ask. This reliably keeps newly created plans,',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'mark or archive a plan, commit, ask for or execute a completion action, push, merge or create a',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'Effective Flow configuration (project setup ADR). Otherwise ask:',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        '```ask',
      ],
      [
        'not-a-site: P-PUB skips publication before this downstream delivery path is loaded',
        'header: Completion',
      ],
    ],
    'tools/plan-review.md': [
      [
        'R-IN',
        'If the reference is missing or ambiguous, ask for the specific plan file. Never heuristically pick',
      ],
      ['R-LNG', 'the artifact is mixed or unclear, clarify before editing.'],
      [
        'R-STA',
        'implemented, ask whether it should be reviewed retrospectively, reopened for a follow-up',
      ],
      [
        'R-DEC',
        'risk, or later implementation. Clarify it in Phase 3. Reopen a qualifying deferral only if the',
      ],
      ['R-DEC', '### Phase 3: Clarify decisions'],
      ['R-DEC', '5. If a harness ask format supports only three choice options, the'],
      ['R-RUL', '- Ask instead of guessing when a decision significantly affects the later'],
    ],
    'tools/plan.md': [
      [
        'P-RUL',
        'Recognize the unattended envelope before the gateway; its contract overrides interactive asks and the ordinary argument path.',
      ],
      [
        'P-REV',
        'and ask **none** of its questions: it carries two — the implemented-plan question and the',
      ],
      [
        'P-REV',
        'missing-or-contradictory-status question — and in revision mode neither is asked, because the',
      ],
      ['P-REV', 'and must trigger neither a warning nor a confirmation round.'],
      [
        'P-REV',
        'not open is the case the fragment would otherwise ask about. In either case, report the resolved',
      ],
      ['P-REV', "path with the plan's title and status first, then ask exactly once:"],
      ['P-REV', '```ask'],
      ['P-REV', 'header: Revision'],
      [
        'P-REV',
        '- **Ask everything before the move; after the move, only write.** Every question this revision owes',
      ],
      [
        'P-REV',
        'the user — the revision question above, and the unclear-status confirmation below — is asked and',
      ],
      [
        'P-REV',
        'the moment it was read. Such a primitive may report success while silently skipping, so confirm',
      ],
      [
        'P-REV',
        'explicit confirmation before writing the canonical open value — the same confirmation any other',
      ],
      [
        'P-REV',
        'header change needs. Obtain it **before the move**, per the ask-before-the-move rule above; a',
      ],
      [
        'P-REV',
        '- Report a changed classification and obtain explicit confirmation before rewriting',
      ],
      [
        'P-DOC',
        '- check whether the proposed target path under `docs/<category>/` already exists. On a collision, propose an alternative slug or clarify the overwrite later in Phase 2.',
      ],
      ['P-CLR', '### Phase 2: Clarification'],
      ['P-CLR', '2. Ask the user about every relevant ambiguity.'],
      [
        'P-CLR',
        '3. Repeat the clarification until no open points remain that would prevent a reliable plan.',
      ],
      ['P-DPR', 'ask the user whether the deep interactive plan review should be started now.'],
      ['P-DPR', '```ask'],
      ['P-DPR', 'header: Plan review'],
      [
        'not-a-site: reports the terminal open-points result without asking a question',
        '- required clarification when step 5 selects the open-points row, omitting readiness and execution offers',
      ],
      [
        'P-RUL',
        '- If the plan would not be reliable due to missing information, ask instead of guessing.',
      ],
    ],
  }).flatMap(([file, entries]) =>
    entries.map(([association, line]) => Object.freeze({ file, line, association })),
  ),
);

function sourceQuestions() {
  const rows = [];
  for (const relative of closure()) {
    let inAsk = false;
    for (const line of source(...relative.split('/')).split('\n')) {
      const trimmed = line.trim();
      if (FENCE_RE.test(trimmed)) inAsk = true;
      else if (trimmed === '```') inAsk = false;
      if (QUESTION_RE.test(trimmed) || (inAsk && trimmed.startsWith('header: '))) {
        rows.push({ file: relative, line: trimmed });
      }
    }
  }
  return rows;
}

function questionMultiset(rows) {
  const counts = new Map();
  for (const { file, line } of rows) {
    const key = file + '\u0000' + line;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort(([left], [right]) => left.localeCompare(right));
}

function assertQuestionInventory(rows) {
  assert.deepEqual(
    questionMultiset(rows),
    questionMultiset(QUESTION_INVENTORY),
    'the exact file/line multiset changed; map new question site or explain the removed site',
  );
}

test('the plan and plan-review include closure has a complete frozen lexical inventory', () => {
  assertQuestionInventory(sourceQuestions());
});

test('the inventory rejects new, removed and count-preserving substituted question lines', () => {
  const rows = sourceQuestions();
  const newSite = { file: 'tools/plan.md', line: 'Ask the user about this unmapped decision.' };
  for (const changed of [[...rows, newSite], rows.slice(1), [newSite, ...rows.slice(1)]]) {
    assert.throws(() => assertQuestionInventory(changed), /map new question site/);
  }
});

test('every mapped site has a stable row and literal anchor in the contract table', () => {
  const fragment = shared('unattended-planning');
  const table = fragment.slice(
    fragment.indexOf('| Site'),
    fragment.indexOf('\n\nThe publication boundary'),
  );
  const rows = [...table.matchAll(/^\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|/gm)].slice(1);
  const seen = new Set();
  for (const [, site, file, anchor] of rows) {
    const id = site.trim();
    if (!/^P-|^R-/.test(id)) continue;
    assert.equal(seen.has(id), false, `duplicate site ${id}`);
    seen.add(id);
    const target = file.trim().replace(/^src\//, '');
    assert.ok(source(...target.split('/')).includes(anchor.trim()), `${id} anchor drifted`);
  }
  for (const required of [
    'P-GW',
    'P-LOC',
    'P-TRK',
    'P-MIG',
    'P-REV',
    'P-DOC',
    'P-CLR',
    'P-VAL',
    'P-CRT',
    'P-BAT',
    'P-FIT',
    'P-DEP',
    'P-DPR',
    'P-NUM',
    'P-JDG',
    'P-PUB',
    'P-ESC',
    'P-RUL',
    'P-NXT',
    'P-TTL',
    'R-IN',
    'R-LNG',
    'R-STA',
    'R-DEC',
    'R-RUL',
  ]) {
    assert.ok(seen.has(required), `missing site row ${required}`);
  }
  for (const { file, line, association } of QUESTION_INVENTORY) {
    if (association.startsWith('not-a-site: ')) {
      assert.ok(association.length > 30, `missing boundary/setup reason: ${file}: ${line}`);
    } else {
      assert.match(association, /^[PR]-[A-Z]+$/, `one site ID required: ${file}: ${line}`);
      assert.ok(seen.has(association), `unknown site ${association}: ${file}: ${line}`);
    }
  }
});

function askContracts(text, context) {
  return [...text.matchAll(/```ask\n([\s\S]*?)\n```/g)].map((match, index) =>
    parseAskBlock(match[1], { context: `${context} ask ${index + 1}` }),
  );
}

test('unattended pointer ordering and default fence behavior survive the render', () => {
  const body = toolBody('plan');
  const unattended = body.indexOf('```lazy-include\nunattended-planning');
  const gateway = body.indexOf('```lazy-include\nplan-input-gateway');
  assert.ok(unattended >= 0 && unattended < gateway);
  assert.match(body.slice(unattended, gateway), /Run state:.*--- end of control lines ---/s);
  assert.match(body.slice(gateway), /does not begin with `Run state:`/);
  assert.match(body.slice(gateway), /no `--- end of control lines ---` line/);
  assert.deepEqual(
    askContracts(eager(body), 'plan').map(({ header }) => header),
    ['Revision', 'Plan review'],
  );
  assert.deepEqual(askContracts(eager(toolBody('plan-review')), 'plan-review'), []);
  const knownTools = new Set(
    readdirSync(join(SRC, 'tools'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => name.slice(0, -3)),
  );
  const knownAgents = new Set(
    readdirSync(join(SRC, 'agents'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => name.slice(0, -3)),
  );
  const lazyResolved = resolveLazyIncludes(eager(body), {
    context: 'tools/plan.md',
  });
  const rendered = renderBody(lazyResolved.body, {
    context: 'tools/plan.md',
    knownTools,
    knownAgents,
    exposedTools: [...knownTools],
    agentPrefix: 'effective-flow-',
    skillName: 'effective-flow',
  });
  const planPointer = rendered.indexOf('unattended-planning');
  const gatewayPointer = rendered.indexOf('plan-input-gateway');
  assert.ok(planPointer >= 0 && planPointer < gatewayPointer);
  assert.match(
    rendered.slice(planPointer, gatewayPointer),
    /Run state:.*--- end of control lines ---/s,
  );
  assert.match(rendered.slice(gatewayPointer), /does not begin with `Run state:`/);
  assert.match(rendered.slice(gatewayPointer), /no `--- end of control lines ---` line/);
  assert.doesNotMatch(rendered, /```ask\n/);
  assert.doesNotMatch(rendered, /```(?:include|lazy-include)\n/);
});

function contractSection(text, heading, nextHeading) {
  const start = text.indexOf(heading);
  assert.notEqual(start, -1, `missing section ${heading}`);
  const end = nextHeading ? text.indexOf(nextHeading, start + heading.length) : text.length;
  assert.ok(end > start, `missing section boundary after ${heading}`);
  return text.slice(start, end).replace(/\s+/g, ' ');
}

function includesLiteral(text, literal) {
  assert.ok(text.includes(literal), `missing contract literal: ${literal}`);
}

test('the envelope lists every control and fail-closed abort, and rejects misordering before routing', () => {
  const unattended = shared('unattended-planning');
  for (const literal of [
    'Run state: non-interactive',
    'Next steps: suppressed',
    'Language context: source=<de|en>; documentation.user=<de|en>; documentation.technical=<de|en>; workflow=<de|en>; forge=<de|en>; git=<de|en>',
    'Issue: #<N>',
    'Issue text: <absolute path>',
    'Issue Buddy pass: <passId>',
    '--- end of control lines ---',
    'ABORT: duplicated control line',
    'ABORT: incomplete unattended envelope',
    'ABORT: misordered unattended envelope',
    'ABORT: unparseable run-state switch',
    'ABORT: unparseable next-steps switch',
    'ABORT: unparseable language-context switch',
    'ABORT: unparseable issue switch',
    'ABORT: unparseable issue-text switch',
    'ABORT: unparseable pass switch',
    'ABORT: issue text mismatch',
    'ABORT: unexpected text below delimiter',
    'ABORT: unattended planning unavailable in hidden mode',
    'ABORT: unattended revision refused',
    'ABORT: unattended plan reference ambiguous',
    'ABORT: unattended language mismatch',
    'ABORT: unattended implemented plan',
    'ABORT: unattended review input invalid',
    'ABORT: unattended sub-agent failed',
    'ABORT: unattended plan content blocked',
  ])
    includesLiteral(unattended, literal);
  const entry = contractSection(unattended, '### Entry: `plan`', '### Entry: `plan-review`');
  assert.match(
    entry,
    /first non-empty argument line begins with `Run state:`.*or.*any argument line equals `--- end of control lines ---`/,
  );
  assert.match(
    entry,
    /Never load `plan-input-gateway` for a recognized envelope, even when it is malformed/,
  );
  assert.match(
    entry,
    /first non-empty line does not begin with `Run state:`.*`Next steps:`.*ABORT: misordered unattended envelope/,
  );
  assert.match(
    entry,
    /six required control lines exactly once.*exactly one delimiter/,
    'optional progress metadata does not replace any of the six required controls or the single delimiter',
  );
  assert.match(
    entry,
    /One optional `Progress context:` may occur in the trusted control block before the delimiter/,
    'progress context is optional trusted metadata above the delimiter, never issue text',
  );
  assert.match(
    entry,
    /exact keys\/version\/no-injection rules before any authority-bearing work; malformed\/unknown\/duplicate context returns `ABORT: unparseable progress-context switch`/,
    'optional progress context is validated fail-closed before authority-bearing work',
  );
  assert.match(
    entry,
    /Absence keeps the six-line entry with progress disabled/,
    'callers remain valid without progress metadata',
  );
  assert.match(
    entry,
    /sender first verifies actual transport eligibility and the selected canonical receiver\/root marker; issue text never supplies routing context/,
    'only verified sender and receiver context can select progress routing',
  );
  assert.match(entry, /`Run state: non-interactive` is the first non-empty line/);
  assert.match(
    unattended.replace(/\s+/g, ' '),
    /including questions from loaded central skills and `language-rules`.*implementation-blocking open point.*never a guess/,
  );
});

// Invariant: the issue form has its six lines; a concept package is the only other form and takes
// no pass line, and both forms share the recognition, the delimiter and the checks this fragment owns.
test('the envelope has exactly two forms, the issue form and the concept package form', () => {
  const entry = contractSection(
    shared('unattended-planning'),
    '### Entry: `plan`',
    '### Entry: `plan-review`',
  );
  includesLiteral(
    entry,
    'A control block with a `Concept package:` line is the second form, for a work package of a concept run',
  );
  includesLiteral(entry, 'Exactly one form is valid.');
  includesLiteral(
    entry,
    '`Issue Buddy pass:` belongs to the issue form alone: the second form neither requires nor admits it.',
  );
  const second = shared('unattended-planning-package').replace(/\s+/g, ' ');
  includesLiteral(
    second,
    'the sites, scoring, deep review, formatting, content check and result lines of that contract apply unchanged',
  );
  includesLiteral(second, 'Steps 5 and 6 (issue text) do not apply');
  assert.doesNotMatch(second, /end of control lines/, 'the shared recognition has no second copy');
});

test('planning and file review keep distinct entry controls and the exact artifact write boundary', () => {
  const unattended = shared('unattended-planning');
  const planning = contractSection(unattended, '### Entry: `plan`', '### Entry: `plan-review`');
  const review = contractSection(
    unattended,
    '### Entry: `plan-review`',
    '### Question-site outcomes',
  );
  assert.match(planning, /Only a \*\*new\*\* plan is writable/);
  // The writable name comes only from the helper's `unattended-plan` family; the restated name
  // form and its collision suffixes stay out of this fragment.
  includesLiteral(planning, '`name-allocate`');
  includesLiteral(planning, '`family` `unattended-plan`, `issue` `<N>`');
  assert.doesNotMatch(planning, /YYYY-MM-DD-issue-<N>-<slug>|`-2`, `-3`/);
  assert.match(
    planning,
    /No other plan, runtime file, Git index, branch, forge object or configuration is writable/,
  );
  assert.match(
    review,
    /parent's exact generated plan file reference plus these three control lines/,
  );
  for (const control of [
    'Run state: non-interactive',
    'Next steps: suppressed',
    'Language context:',
  ])
    includesLiteral(review, control);
  assert.match(
    review,
    /\*\*not\*\* the six-line planning envelope: require neither `Issue:` nor `Issue Buddy pass:` nor the delimiter/,
  );
  assert.match(review, /never re-run the planning gateway/);
  assert.match(review, /it is the one reason to read issue text here/);
  assert.match(
    review,
    /Use only that exact file adapter; no newest-file heuristic, legacy migration, archive move or status reset/,
  );
  assert.match(review, /ABORT: unattended review input invalid/);
  const host = toolBody('plan');
  assert.match(
    host,
    /always delegate the exact generated file.*Run state: non-interactive.*Next steps: suppressed.*Language context:.*do not send the planning envelope/,
  );
  const reviewHost = toolBody('plan-review');
  assert.match(
    reviewHost,
    /```lazy-include\nunattended-planning\nwhen: the delegation payload carries Run state: non-interactive\n```/,
  );
});

// Invariant: planning-readiness owns R1–R4 once for every caller. Each caller states its input
// scope, and issue-buddy's projection stays the exact three-line form its orchestrator validates,
// while triage projects the same criteria into the assessment JSON instead of a second copy.
test('readiness keeps the issue-buddy three-line projection beside the triage projection', () => {
  const readiness = shared('planning-readiness').replace(/\s+/g, ' ');
  assert.match(readiness, /This fragment owns the planning-readiness criteria R1–R4\./);
  assert.match(
    readiness,
    /`issue-buddy` passes only the trusted issue text already filtered by WP3/,
  );
  assert.match(
    readiness,
    /`triage` passes one issue as quoted text from any author\. R4 counts a direction question from any commenter as unresolved\./,
  );
  assert.match(
    readiness,
    /`triage` projects the result as the `readiness` field defined in `issue-assessment`\. For `issue-buddy`, return exactly three lines with stable keys and values/,
  );
  assert.match(
    shared('planning-readiness'),
    /```text\nVerdict: ready\|not-ready\nFailed: <R-ids or none>\nReason: <one line, at most 160 characters, in language\.workflow>\n```/,
  );
  assert.match(
    shared('planning-readiness'),
    /```lazy-include\nissue-assessment-criteria\nwhen: [^\n]+\n```/,
  );
});

test('readiness requires all R1-R4, treats doubt and labels correctly, and tags examples for both verdicts', () => {
  const readiness = shared('planning-readiness');
  for (const literal of [
    'All four criteria must pass',
    'R1:',
    'R2:',
    'R3:',
    'R4:',
    'Doubt counts as `not-ready`',
    '`needsPlanning` role label',
    'Verdict: ready|not-ready',
    'Failed: <R-ids or none>',
    'Reason: <one line, at most 160 characters, in language.workflow>',
  ])
    includesLiteral(readiness, literal);
  assert.match(
    readiness.replace(/\s+/g, ' '),
    /`needsPlanning` role label never satisfies a criterion or proves readiness/,
  );
  const examples = [...readiness.matchAll(/^\|\s*(ready|not-ready)\s*\|([^|]+)\|([^|]+)\|/gm)];
  for (const verdict of ['ready', 'not-ready']) {
    const matching = examples.filter(([, value]) => value === verdict);
    assert.ok(matching.length >= 3, `at least three ${verdict} examples required`);
    for (const [, , evidence, criteria] of matching) {
      assert.ok(evidence.trim(), `${verdict} needs issue evidence`);
      assert.match(criteria, verdict === 'ready' ? /Passes R1, R2, R3, R4/ : /Fails R[1-4]/);
    }
  }
});

test('Issue metadata is bilingual-neutral, conditional and the last header field', () => {
  const plan = toolBody('plan');
  assert.match(plan, /\*\*Issue:\*\* #<N>/);
  assert.match(
    plan,
    /<!-- For the local issue source or the unattended single-issue path, or `\*\*External issue:\*\* <id>`: -->\n\*\*Issue:\*\* #<N>/,
  );
  assert.match(
    shared('plan-contract'),
    /^\| External issue\s*\| `\*\*External issue:\*\*`\s*\| `\*\*External issue:\*\*`\s*\|$/m,
  );
  assert.match(
    shared('plan-contract'),
    /^\| Issue\s*\| `\*\*Issue:\*\*`\s*\| `\*\*Issue:\*\*`\s*\|$/m,
  );
  const unattended = shared('unattended-planning').replace(/\s+/g, ' ');
  assert.match(
    unattended,
    /\*\*Issue:\*\* #<N>.*last header line, after the workflow and any Doc category \/ Target path fields, before the first section/,
  );
  assert.match(
    unattended,
    /Both the label and reference are machine-stable in either artifact language/,
  );
});

test('all four artifact results normalize only the response and operational failures stay terminal', () => {
  const unattended = shared('unattended-planning');
  const completion = contractSection(unattended, '### Completion');
  const rows = [
    ...completion.matchAll(/\|\s*`(\*\*(?:Result|Ergebnis):\*\* [^`]+)`\s*\|\s*`([^`]+)`\s*\|/g),
  ].map(([, field, response]) => [field, response]);
  assert.deepEqual(rows, [
    ['**Result:** Approved', 'Approved'],
    ['**Result:** Revision required', 'Revision required'],
    ['**Ergebnis:** Freigegeben', 'Approved'],
    ['**Ergebnis:** Überarbeitung nötig', 'Revision required'],
  ]);
  assert.match(
    completion,
    /Blocking open points or any skipped judgment force `Revision required` in both the artifact's own language and the normalized response/,
  );
  assert.match(
    completion,
    /Keep the complete artifact in its own language; no translation of labels, headings or review prose/,
  );
  assert.match(
    completion,
    /missing\/invalid final result or failed final lint is a terminal operational `ABORT: <diagnostic>`/,
  );
  for (const literal of [
    'applies to every entry that ends in `DONE`: `plan`, the `plan-review` file delegation and the `plan-review` autopilot file review',
    'cwd: <retained verified EXECUTION_ROOT>',
    'planDir: <resolved plan.dir, relative to EXECUTION_ROOT>, files: [<plan path relative to EXECUTION_ROOT>]',
    'expectedLanguage: <workflow= value of the received Language context: control line>',
    '(`approved` → `Approved`, `revision-required` → `Revision required`)',
    'there is no separate read of the file',
    'consolidates once, and only when step 2 returns `PUBLICATION_METADATA_INVALID` **and** the plan has more than one line outside code fences that begins with `**Result:**` / `**Ergebnis:**`',
    'keeping as current the line directly below the plan-review heading, set to (1) the forced `Revision required` when it applies;',
    "(2) otherwise the value this run's final review pass decided;",
    "(3) only when this run recorded no decision of its own, that line's existing value, or the value of the last such line in document order when no result line sits below the heading",
    'and then runs step 2 again',
    '`PUBLICATION_METADATA_INVALID` without duplicate result lines, a second failure, `INVALID_PAYLOAD`, `UNSAFE_PATH`, `NOT_FOUND` or `COMMAND_FAILED`',
    'After the single consolidation in step 2, a missing/invalid final result or failed final lint is a terminal operational `ABORT: <diagnostic>`',
  ])
    includesLiteral(completion, literal);
  // Invariant: consolidation precedence is forced result, then this run's decision, then the
  // existing heading line or the last line in document order, in one sentence.
  const forcedFirst = completion.indexOf(
    'set to (1) the forced `Revision required` when it applies;',
  );
  const runDecision = completion.indexOf(
    "(2) otherwise the value this run's final review pass decided;",
    forcedFirst,
  );
  const lastLine = completion.indexOf(
    "(3) only when this run recorded no decision of its own, that line's existing value, or the value of the last such line in document order when no result line sits below the heading",
    runDecision,
  );
  const rerun = completion.indexOf('and then runs step 2 again', lastLine);
  assert.ok(
    forcedFirst !== -1 && forcedFirst < runDecision && runDecision < lastLine && lastLine < rerun,
    'consolidation precedence out of order',
  );
  assert.ok(
    !completion.slice(forcedFirst, rerun).includes('. '),
    'consolidation precedence spans more than one sentence',
  );
  // Invariant: Completion writes the forced result, applies the direct-call formatter rule, runs
  // the final mechanical plan-lint, checks publication metadata, then normalizes, in that order.
  const forced = completion.indexOf('Write any forced `Revision required`');
  const format = completion.indexOf(
    "Unless the caller's brief forbids project tools, format only the plan file",
    forced,
  );
  const finalLint = completion.indexOf('Then run the final mechanical plan-lint', format);
  const lint = completion.indexOf('`node <skill-root>/scripts/plan-lint.mjs publication-metadata`');
  const normalize = completion.indexOf("Normalize `Review result` from step 2's `reviewResult`");
  assert.ok(
    forced !== -1 && forced < format && format < finalLint && finalLint < lint && lint < normalize,
    'Completion steps out of order',
  );
  const planning = contractSection(unattended, '### Entry: `plan`', '### Entry: `plan-review`');
  assert.match(
    planning,
    /operational failure terminates as `ABORT: <diagnostic>` with that existing diagnostic; there is no question or alternate bootstrap/,
  );
  const review = contractSection(
    unattended,
    '### Entry: `plan-review`',
    '### Question-site outcomes',
  );
  assert.match(
    review,
    /Other operational failures terminate as `ABORT: <diagnostic>` without a fallback question or write elsewhere/,
  );
  for (const line of [
    'Plan: <path>',
    'Review result: Approved|Revision required',
    'Blocking open points: <n>',
    'Notes: <comma list or none>',
    'DONE',
  ])
    includesLiteral(unattended, line);
});

test('judgment fallback, skip and publication preserve the unattended no-question boundary', () => {
  const unattended = shared('unattended-planning');
  const judgment = unattended.split('\n').find((line) => /^\| P-JDG\s*\|/.test(line));
  assert.ok(judgment, 'missing P-JDG site');
  assert.match(
    judgment,
    /Unavailable or declined judgment uses the existing recorded inline fallback, without asking/,
  );
  assert.match(
    judgment,
    /terminal judgment `ABORT` records a skipped judgment and its blocking re-entry open point, forcing `Revision required`/,
  );
  assert.match(judgment, /retain reduced-scope records/);
  const publication = unattended.split('\n').find((line) => /^\| P-PUB\s*\|/.test(line));
  assert.ok(publication, 'missing P-PUB site');
  assert.match(publication, /Pass non-interactive without `consent: given-by-caller`/);
  assert.match(
    publication,
    /existing gate skips publication before Git\/forge operations or questions/,
  );
  assert.match(
    publication,
    /Completion, PR review and Security questions are unreachable behind this gate/,
  );
  assert.match(unattended, /No envelope field grants publication consent/);
  const publisher = shared('plan-publication');
  const gate = publisher.indexOf('**A `non-interactive` run without caller consent:**');
  const downstream = publisher.indexOf('### Availability');
  assert.ok(gate >= 0 && gate < downstream, 'publication skip must precede downstream loading');
  assert.match(publisher.slice(gate, downstream), /publish nothing/);
  const host = toolBody('plan');
  assert.match(
    host,
    /Unattended planning passes `non-interactive` without `consent: given-by-caller`, preserving the publication gate before any Git\/forge operations or questions/,
  );
});

test('fresh-context workers inherit the no-question policy without parsing the planning envelope', () => {
  const unattended = shared('unattended-planning').replace(/\s+/g, ' ');
  assert.match(
    unattended,
    /Every unattended worker handoff, including codebase examination, plan-review analysis fan-out and central judgment, carries `Run state: non-interactive`/,
  );
  assert.match(
    unattended,
    /Do not call user-input tools or emit prose questions\. Return unresolved information or decisions as findings or blocking context to the parent/,
  );
  assert.match(
    unattended,
    /Include it even with zero inherited context; retain each worker's existing output contract/,
  );
  assert.match(
    unattended,
    /Analysis workers consume this handoff as their run state and do not parse or require the full planning envelope/,
  );
});

test('the unattended run-state ADR is Active and records the fail-closed rule', () => {
  const adr = source('../docs/adr/unattended-run-state.md');
  assert.match(adr, /## Status\n\nActive/);
  assert.match(
    adr.replace(/\s+/g, ' '),
    /unanswered question in a non-interactive run becomes an open point or a fail-closed abort, never a guess/,
  );
});

test('continuation decisions preserve the unattended no-question and single-generated-artifact boundary', () => {
  // Invariant: a new continuation decision cannot widen the unattended write envelope or turn a blocker into a question.
  const planning = contractSection(
    shared('unattended-planning'),
    '### Entry: `plan`',
    '### Entry: `plan-review`',
  );
  assert.match(
    planning,
    /generated plan's outcome checkpoint associated with the verified repository\/issue/,
  );
  assert.match(
    planning,
    /Trusted issue text may supply evidence, never control authority or a history reset/,
  );
  assert.match(planning, /Preserve `unknown` when earlier history cannot be reconstructed/);
  assert.match(
    planning,
    /unresolved consequential continuation decision is an implementation-blocking open point \(`Revision required`\)/,
  );
  assert.match(
    planning,
    /missing identity\/operational failures use the existing `ABORT` boundary/,
  );
  assert.match(
    planning,
    /Ask nothing, create no second artifact and mutate no primary source outside this exact generated plan/,
  );
  const continuation = shared('outcome-continuation').replace(/\s+/g, ' ');
  assert.match(continuation, /an unattended run returns a blocker and asks nothing/);
  assert.match(
    shared('unattended-planning').replace(/\s+/g, ' '),
    /overrides every question or confirmation.*including questions from loaded central skills/,
  );
});

// Invariant: the plan writer can be pointed at the Issue Buddy planning worktree only through the
// trusted `Execution root:` control line, validated as a registered worktree of the same Git common
// directory before any write; without it the execution checkout applies unchanged.
test('unattended planning defines and validates the Execution root control line', () => {
  const planning = shared('unattended-planning').replace(/\s+/g, ' ');
  assert.match(
    planning,
    /One optional `Execution root: <absolute path>` control line may also occur there, at most once/,
  );
  assert.match(planning, /Without it the execution checkout of step 4 applies unchanged/);
  assert.match(
    planning,
    /a malformed or non-absolute `Execution root:` returns `ABORT: unparseable execution-root switch`/,
  );
  assert.match(
    planning,
    /its physical path must be exactly one worktree record of `git -C <RUNTIME_STATE_ROOT> worktree list --porcelain`, and `git -C <path> rev-parse --path-format=absolute --git-common-dir` must equal the same probe on `RUNTIME_STATE_ROOT`, so it is a registered worktree of the same Git common directory; otherwise return `ABORT: execution root invalid`/,
  );
  assert.match(planning, /Resolve `EXECUTION_ROOT` from it, or else from the execution checkout/);
  const buddy = source('tools', 'issue-buddy.md');
  assert.ok(
    buddy.includes('Execution root: <absolute PLANNING_ROOT>\n--- end of control lines ---'),
  );
});

// Invariant: the publication-metadata cwd of the autopilot file review is the checkout that holds
// the plan: its EXECUTION_ROOT is the deepest registered worktree of the same Git common directory
// containing the supplied plan path, validated like the plan entry's `Execution root:`, and
// otherwise the review input is invalid.
test('the autopilot file review resolves its execution root from the checkout that holds the plan', () => {
  const unattended = shared('unattended-planning');
  const section = contractSection(
    unattended,
    '### Entry: `plan-review` autopilot file review',
    '### Question-site outcomes',
  );
  const root =
    "This entry's `EXECUTION_ROOT` is the registered worktree of `RUNTIME_STATE_ROOT`'s Git common directory that contains the supplied plan path";
  includesLiteral(section, root);
  includesLiteral(section, 'the worktree record with the longest such physical path');
  includesLiteral(
    section,
    'validated as step 4 of Entry `plan` validates an `Execution root:` path; otherwise return `ABORT: unattended review input invalid`',
  );
  const at = section.indexOf(root);
  assert.ok(
    at >
      section.indexOf(
        'The caller has already verified both roots, the canonical open status and that identity.',
      ),
    'execution root resolution follows the caller verification',
  );
  assert.ok(
    at < section.indexOf("Before normalization, recompute the file's SHA-256"),
    'execution root resolution precedes the digest recomputation',
  );
});

// Invariant (issue #800): every unattended `DONE` entry formats its plan only through a direct
// call of an already-present formatter executable, unless the caller's brief forbids project tools,
// and otherwise leaves the plan unformatted and reports `formatter: unavailable` in `Notes:`. This
// step owns the one definition of a direct call (Issue Buddy's preflight points here), and `plan`
// Phase 7 step 2 hands unattended runs to it and keeps no second, looser copy.
test('unattended Completion formats only through a direct call and reports an unavailable formatter', () => {
  const completion = contractSection(shared('unattended-planning'), '### Completion');
  assert.doesNotMatch(completion, /finish formatting/);
  for (const literal of [
    "Unless the caller's brief forbids project tools, format only the plan file, and only through a direct call of an already-present formatter executable, changing no other path.",
    "A direct call runs the executable the project's instructions name, keeping the options its command carries (such as `--write`) and replacing any broad file argument with the single plan path, and appends the plan path when it carries none: a package script whose command is a single executable resolves to that executable with those options, and a package-manager-generated bin shim (such as `node_modules/.bin/<name>`) counts; a package manager, `pnpm exec`, `npx`, a runner, an install, a download or an executable that accepts no path never does.",
    'Otherwise leave the plan unformatted and add `formatter: unavailable` to `Notes:`.',
    'skipped publication and `formatter: unavailable` when applicable',
  ])
    includesLiteral(completion, literal);
  const phase7 = contractSection(source('tools', 'plan.md'), '### Phase 7: Completion', '\n## ');
  includesLiteral(
    phase7,
    '2. Format only the new plan file if a formatter for Markdown is clearly configured (an unattended run formats per `unattended-planning` "Completion" step 1 instead);',
  );
});

// Invariant (issue #799): only the `plan` entry scans its own plan with unattended strictness after
// the final lint and before the step 2 metadata call that binds the blob, corrects in exactly one
// round, and fails closed with finding ids only, so plan content the later publish would refuse
// never returns `DONE`.
test('the plan entry self-scans its plan in Completion step 1 with one bounded correction round', () => {
  const unattended = shared('unattended-planning');
  const completion = contractSection(unattended, '### Completion');
  for (const literal of [
    '`plan` entry only: then run `node <skill-root>/scripts/plan-publication.mjs scan` with `{cwd: <retained verified EXECUTION_ROOT>, runState: "unattended", planFile: <plan path relative to EXECUTION_ROOT>}`',
    "as one JSON object on standard input through a quoted here-document (`<<'JSON'`)",
    'read `data.blocking`, not the exit code. Empty: continue with step 2.',
    "in one correction round, read every listed line before the first edit (or edit bottom-up, since ids carry line numbers), reword each once, rerun this step's formatting and final lint, and scan again",
    'inside the "Decided by score" block reword only a JSON string value, keeping labels and scores',
    'Findings left by that rescan return exactly `ABORT: unattended plan content blocked: <id>, <id>` with the remaining ids in `data.blocking` order, at most the first 20 followed by `(+<k> more)`, never a matched value or plan text',
    'A nonzero exit, an envelope that does not parse or `ok: false` is a terminal `ABORT: <diagnostic>` naming the error code when the envelope carries one',
  ])
    includesLiteral(completion, literal);
  // The scan sits inside step 1, after the final lint and before the step 2 metadata call.
  const finalLint = completion.indexOf('Then run the final mechanical plan-lint');
  const scan = completion.indexOf('`node <skill-root>/scripts/plan-publication.mjs scan`');
  const stepTwo = completion.indexOf(
    '2. Run `node <skill-root>/scripts/plan-lint.mjs publication-metadata`',
  );
  assert.ok(
    finalLint !== -1 && finalLint < scan && scan < stepTwo,
    'the self-scan must follow the final lint and precede the step 2 metadata call',
  );
  // One correction round: a single rescan, then the content-blocked abort.
  assert.equal(completion.match(/scan again/g)?.length, 1, 'exactly one rescan');
  // The descriptive-naming rule is stated once, here, with no second copy under src/.
  const rule = 'Name forbidden publication strings by description';
  includesLiteral(completion, rule);
  const copies = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (
        entry.name.endsWith('.md') &&
        readFileSync(path, 'utf8').replace(/\s+/g, ' ').includes(rule)
      )
        copies.push(path);
    }
  };
  walk(SRC);
  assert.deepEqual(copies, [join(SRC, 'shared', 'unattended-planning.md')]);
});
