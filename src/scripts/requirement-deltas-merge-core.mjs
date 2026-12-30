// Merge-time checks against two pinned Git commits.

import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { REQUIREMENT_ID } from './capability-specs-core.mjs';
import { decodeCell, locateConfigurationAtCommit } from './config-resolve-core.mjs';
import {
  approvalViewFromText,
  resolveMergeApprovalRemote,
  verifyMergePlanApproval,
  verifySquashPlanReceipt,
} from './plan-approval-core.mjs';
import { MAX_PLAN_BYTES, planSectionsByMeaning } from './plan-lint-core.mjs';
import {
  archivePathFor,
  assertPinnedMergePair,
  candidateArchiveAdditions,
  originalObjectRunner,
  pinnedForwardMergeCommits,
  pinnedPlanDiff,
  unchangedArchiveIsProven,
} from './pr-delivery-git-core.mjs';
import {
  DELTA_SECTION_MEANING,
  deltaPreconditions,
  deltaSummary,
  failure,
  parseDeltaSections,
  specIndex,
} from './requirement-deltas-parse-core.mjs';
import {
  commitReader,
  makeContext,
  readCommitText,
  resolveSystemLayout,
} from './system-state-core.mjs';

const FORGE_LAYOUT_PROOF_TIMEOUT_MS = 20_000;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function mergeResult(input, fields = {}) {
  const failures = fields.failures ?? [];
  const first = failures[0];
  return {
    base: input.base,
    candidate: input.candidate,
    route: input.route,
    affected: first !== undefined,
    passed: first === undefined,
    failures,
    ...(input.route === 'forge' ? { forgeSystemState: 'unproven' } : {}),
    ...(first === undefined ? {} : { code: first.code, repair: first.repair }),
    ...fields,
  };
}

function mergeReadFailure(input, error) {
  const detail = error instanceof Error ? error.message : String(error);
  return mergeResult(input, { failures: [failure('delta-target-unreadable', null, detail)] });
}

async function assertPinnedPlanDirectory(input, commit, deps) {
  // The locator supplies the rows parsed from the commit's own configuration document.
  const config = await locateConfigurationAtCommit({ root: input.cwd, commit }, deps);
  if (config.state === 'unprovable') {
    throw new Error(`plan.dir is unprovable at ${commit}`);
  }
  const rows = config.rows?.filter(({ key }) => key === 'plan.dir') ?? [];
  if (rows.length > 1 || (rows.length === 1 && typeof rows[0].raw !== 'string')) {
    throw new Error(`plan.dir is invalid at ${commit}`);
  }
  const directory = rows.length === 0 ? 'docs/plan' : decodeCell(rows[0].raw).value;
  // The merge-check input validation already requires artifactDir to be canonical.
  if (directory !== input.artifactDir) {
    throw new Error(`plan.dir at ${commit} does not match artifactDir`);
  }
}

async function planInventory(reader, directory) {
  const readDirectory = async (relative) => {
    const root = await reader.entry(relative);
    if (root === null) return new Map();
    if (root.kind !== 'tree') throw new Error(`plan directory is not a tree: ${relative}`);
    const children = await reader.children(root.oid);
    return new Map(
      children.filter(({ name }) => name.endsWith('.md')).map((item) => [item.name, item]),
    );
  };
  let prefix = '';
  for (const component of directory === '.' ? [] : directory.split('/')) {
    prefix = path.posix.join(prefix, component);
    const entry = await reader.entry(prefix);
    if (entry === null) return { active: new Map(), archive: new Map() };
    if (entry.kind !== 'tree') throw new Error(`plan directory is not a tree: ${prefix}`);
  }
  return {
    active: await readDirectory(prefix),
    archive: await readDirectory(path.posix.join(prefix, 'archive')),
  };
}

function changedPlanNames(entries, directory) {
  const prefix = directory === '.' ? '' : `${directory}/`;
  const changed = new Set();
  for (const entry of entries) {
    if (!entry.path.startsWith(prefix)) continue;
    const parts = entry.path.slice(prefix.length).split('/');
    const name = parts[0] === 'archive' ? parts[1] : parts[0];
    if (name?.endsWith('.md')) changed.add(name);
  }
  return changed;
}

async function readPlanVersion(reader, file, entry) {
  if (entry === undefined) return null;
  const version = await readCommitText(reader, file, MAX_PLAN_BYTES);
  if (version.status !== 'ok') throw new Error(`plan blob is ${version.status}: ${file}`);
  return {
    text: version.text,
    ...parseDeltaSections(planSectionsByMeaning(version.text, DELTA_SECTION_MEANING)),
  };
}

async function mergePlans(input, deps) {
  const context = makeContext(deps);
  const target = commitReader(context, input.cwd, input.base);
  const candidate = commitReader(context, input.cwd, input.candidate);
  const before = await planInventory(target, input.artifactDir);
  const after = await planInventory(candidate, input.artifactDir);
  const entries = await pinnedPlanDiff(input, deps);
  const changed = changedPlanNames(entries, input.artifactDir);
  const addedInHistory = await candidateArchiveAdditions(input, deps);
  // An unchanged archive can owe approval when the candidate and target picked it up
  // independently. Include it unless its own introduction is already in the target history.
  const failures = [];
  const plans = [];
  const seen = new Set();
  const deltas = [];
  const names = new Set([...changed, ...after.archive.keys()]);
  for (const name of names) {
    const original = path.posix.join(input.artifactDir, name);
    const file = archivePathFor(original);
    if (
      !changed.has(name) &&
      before.archive.get(name)?.oid === after.archive.get(name)?.oid &&
      before.archive.get(name)?.kind === after.archive.get(name)?.kind &&
      (!addedInHistory.has(file) || (await unchangedArchiveIsProven({ ...input, file }, deps)))
    )
      continue;
    const oldActive = await readPlanVersion(target, original, before.active.get(name));
    const oldArchive = await readPlanVersion(target, file, before.archive.get(name));
    const newActive = await readPlanVersion(candidate, original, after.active.get(name));
    const newArchive = await readPlanVersion(candidate, file, after.archive.get(name));
    const versions = [oldActive, oldArchive, newActive, newArchive];
    if (!versions.some((version) => version?.present)) continue;
    const ids = [
      ...new Set(versions.flatMap((version) => version?.deltas.map(({ id }) => id) ?? [])),
    ];
    const add = (code) => failures.push({ ...failure(code, null, file), ids });
    for (const version of versions) {
      failures.push(...(version?.failures ?? []).map((entry) => ({ ...entry, path: file })));
    }
    if ((oldActive && oldArchive) || (newActive && newArchive)) {
      add('delta-plan-collision');
    } else if (newActive === null && newArchive === null) {
      add('delta-plan-deleted');
    } else if (!newActive?.present && !newArchive?.present) {
      add('delta-section-dropped');
    } else if (newArchive === null) {
      add('delta-plan-unarchived');
    } else if (newArchive.failures.length === 0) {
      const view = approvalViewFromText(newArchive.text, { kind: 'plan' });
      plans.push({ file, original, digest: view.digest, ids });
      if (view.offer !== 'ready') {
        failures.push({
          ...failure('delta-approval-mismatch', null, file),
          ids,
          blocker: view.blocker,
        });
      }
      for (const delta of newArchive.deltas) {
        if (seen.has(delta.id)) {
          failures.push(
            failure('delta-repeated-id', delta.id, `ID repeats across delta plans: ${file}`),
          );
        }
        seen.add(delta.id);
        deltas.push(delta);
      }
    }
  }
  return { plans, deltas, failures };
}

async function squashHeadPlans(input, deps) {
  const result = await deps.runner({
    executable: 'git',
    args: ['-C', input.cwd, 'merge-base', '--all', input.base, input.head],
    cwd: input.cwd,
  });
  const base = String(result?.stdout ?? '').trim();
  if (result?.error || result?.status !== 0 || !OBJECT_ID.test(base)) {
    throw new Error('the pull request has no unique readable merge base');
  }
  await assertPinnedPlanDirectory(input, base, deps);
  return mergePlans({ ...input, base, candidate: input.head }, deps);
}

// The well-formed archived delta plans `head` brings to the target tip `target`. A plan whose
// archive path the tip already holds, in any version, is left out: a squash-merged parent pull
// request still shows it from the merge base. Reads no approval and writes nothing; any unprovable
// input throws. The caller has proven both object IDs as original commits.
export async function affectedHeadPlans({ cwd, target, head, artifactDir }, deps) {
  const pinned = { ...deps, runner: originalObjectRunner(deps.runner), strictCommitReads: true };
  const input = { cwd, base: target, head, artifactDir };
  await assertPinnedPlanDirectory(input, target, pinned);
  await assertPinnedPlanDirectory(input, head, pinned);
  const { plans } = await squashHeadPlans(input, pinned);
  const tip = commitReader(makeContext(pinned), cwd, target);
  const affected = [];
  for (const plan of plans) {
    if ((await tip.entry(plan.file)) === null) affected.push(plan);
  }
  return affected;
}

function squashPlanFailure(plan, blocker, repair) {
  return {
    ...failure('delta-approval-mismatch', null, plan.file),
    ids: plan.ids,
    blocker,
    ...(repair === undefined ? {} : { repair }),
  };
}

async function checkSquashPlanBindings(input, deps, plans, failures) {
  const precheck = input.approvedPlans === undefined;
  const scope = precheck ? await squashHeadPlans(input, deps) : { plans: input.approvedPlans };
  failures.push(...(scope.failures ?? []));
  const context = makeContext(deps);
  const head = commitReader(context, input.cwd, input.head);
  const candidate = commitReader(context, input.cwd, input.candidate);
  const expected = new Map(scope.plans.map((plan) => [plan.file, plan]));
  const observed = new Map(plans.map((plan) => [plan.file, plan]));
  for (const [file, plan] of expected) {
    const integrated = observed.get(file);
    const headEntry = integrated === undefined ? null : await head.entry(file);
    const integratedEntry = integrated === undefined ? null : await candidate.entry(file);
    if (
      integrated === undefined ||
      integrated.original !== plan.original ||
      integrated.digest !== plan.digest ||
      JSON.stringify([...integrated.ids].sort()) !== JSON.stringify([...plan.ids].sort()) ||
      headEntry === null ||
      headEntry.oid !== integratedEntry?.oid ||
      headEntry.kind !== integratedEntry?.kind
    ) {
      failures.push(
        squashPlanFailure(
          plan,
          'integration-archive-mismatch',
          'restore the approved archive and recheck the integration',
        ),
      );
    }
  }
  for (const plan of plans) {
    if (!expected.has(plan.file)) {
      failures.push(
        squashPlanFailure(
          plan,
          'unapproved-integration-plan',
          'requalify the pull request and its archived plans',
        ),
      );
    }
  }
  if (!precheck || failures.length > 0 || plans.length === 0) return;
  let remoteUrl;
  try {
    remoteUrl = await resolveMergeApprovalRemote(input, deps);
  } catch {
    failures.push(
      ...plans.map((plan) =>
        squashPlanFailure(plan, 'forge-read-failed', 'restore access to the pull request evidence'),
      ),
    );
    return;
  }
  for (const plan of plans) {
    const approval = await verifySquashPlanReceipt(
      {
        cwd: input.cwd,
        artifactDir: input.artifactDir,
        file: plan.file,
        kind: 'plan',
        commit: input.head,
        pullRequest: input.pullRequest,
        ...(input.runtimeRoot === undefined ? {} : { runtimeRoot: input.runtimeRoot }),
      },
      { planPath: plan.original, digest: plan.digest, remoteUrl, target: input.expectedTarget },
      { runner: deps.runner },
    );
    if (approval.approved) {
      plan.approval = approval;
    } else {
      const repair = ['receipt-required', 'receipt-stale'].includes(approval.blocker)
        ? 'confirm the exact plan at the pull request head and recheck the integration'
        : 'resolve the named approval evidence blocker and recheck the pull request';
      failures.push(squashPlanFailure(plan, approval.blocker, repair));
    }
  }
}

function squashFailureStates(failures, deltas, target, candidate) {
  const expected = new Map(deltas.map((delta) => [delta.id, deltaSummary(delta)]));
  const stateAt = (index, id) => {
    const live = index.live.get(id);
    if (live) return live.withheld ? 'withheld' : live.hash;
    return index.retired.has(id) ? 'retired' : null;
  };
  return failures.map((entry) => {
    const delta = expected.get(entry.id);
    if (delta === undefined) return entry;
    return {
      ...entry,
      expectedBefore: delta.base,
      expectedAfter: delta.operation === 'remove' ? 'retired' : delta.hash,
      observedBefore: stateAt(target, entry.id),
      observedAfter: stateAt(candidate, entry.id),
    };
  });
}

function mergeRetirements(before, after, deltas) {
  const removals = new Set(
    deltas.filter(({ operation }) => operation === 'remove').map(({ id }) => id),
  );
  const failures = [];
  const ids = new Set([...before.retired.keys(), ...after.retired.keys()]);
  for (const id of ids) {
    const previous = before.retired.get(id) ?? [];
    const candidate = [...(after.retired.get(id) ?? [])].sort();
    const original = before.live.get(id)?.path;
    const expected = [
      ...previous,
      ...(removals.has(id) && original !== undefined ? [original] : []),
    ].sort();
    if (expected.length !== candidate.length || expected.some((file, i) => file !== candidate[i])) {
      failures.push(
        failure(
          'delta-retirement-change',
          id,
          `${id}: retirement records differ from the approved changes`,
        ),
      );
    }
  }
  return failures;
}

async function forgeSystemState(input, specInput, affected, deps, integrationPair) {
  const deadline = performance.now() + FORGE_LAYOUT_PROOF_TIMEOUT_MS;
  const bounded = {
    ...deps,
    runner(call) {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) throw new Error('forge layout proof timed out');
      return deps.runner({ ...call, timeoutMs: Math.min(call.timeoutMs ?? remaining, remaining) });
    },
  };
  try {
    const commits = integrationPair ?? (await pinnedForwardMergeCommits(input, bounded));
    if (commits === null) return 'unproven';
    const context = makeContext(bounded);
    let present = false;
    for (const oid of commits) {
      const { layout, stop } = await resolveSystemLayout(context, {
        ...specInput,
        oid,
        oidField: 'oid',
      });
      if (
        stop !== null ||
        layout?.commit !== oid ||
        layout.hidden ||
        typeof layout.present !== 'boolean'
      ) {
        return 'unproven';
      }
      present ||= layout.present;
    }
    if (performance.now() >= deadline) return 'unproven';
    if (present) return 'present';
    if (affected) return 'unproven';
    // The pinned pair is already unaffected. A forward target may contain a delta plan
    // that the candidate reverted, even when neither commit has a System-State layer.
    for (const base of commits) {
      if (base === input.base || base === input.candidate) continue;
      await assertPinnedPlanDirectory(input, base, bounded);
      const { plans, failures } = await mergePlans({ ...input, base }, bounded);
      if (plans.length > 0 || failures.length > 0) return 'unproven';
    }
    if (performance.now() >= deadline) return 'unproven';
    return 'absent';
  } catch {
    return 'unproven';
  }
}

export async function mergeCheck(input, deps, { readCanonical, compareSpecSets, inheritedOf }) {
  try {
    await assertPinnedMergePair(input, deps);
    const pinned = { ...deps, runner: originalObjectRunner(deps.runner), strictCommitReads: true };
    if (input.head !== undefined) {
      await assertPinnedMergePair({ ...input, candidate: input.head }, deps);
      await assertPinnedPlanDirectory(input, input.head, pinned);
    }
    const specInput = {
      cwd: input.cwd,
      tool: input.tool,
      ...(input.mode === undefined ? {} : { mode: input.mode }),
    };
    const before = await readCanonical({ ...specInput, oid: input.base }, pinned);
    if (before.data?.visibility === 'hidden') {
      return mergeResult(input, {
        deferred: true,
        failures: [failure('delta-hidden-pending', null, 'hidden mode')],
      });
    }
    const after = await readCanonical({ ...specInput, oid: input.candidate }, pinned);
    for (const [result, commit] of [
      [before, input.base],
      [after, input.candidate],
    ]) {
      if (
        result.reason !== null ||
        result.data?.commit !== commit ||
        result.data.diagnostics.some((entry) => (entry.unread ?? 0) > 0)
      ) {
        return mergeReadFailure(
          input,
          result.reason ?? 'canonical spec snapshot is incomplete or unbound',
        );
      }
    }
    await assertPinnedPlanDirectory(input, input.base, pinned);
    if (input.candidate !== input.base) {
      await assertPinnedPlanDirectory(input, input.candidate, pinned);
    }
    const { plans, deltas, failures } = await mergePlans(input, pinned);
    const inherited = inheritedOf(before.data);
    const previousKeys = new Set(before.data.failures.map(({ key }) => key));
    const introduced = inheritedOf({
      failures: after.data.failures.filter(({ key }) => !previousKeys.has(key)),
    });
    for (const diagnostic of introduced) {
      failures.push({
        ...failure(
          'delta-structural-introduced',
          REQUIREMENT_ID.test(diagnostic.subject) ? diagnostic.subject : null,
          diagnostic.subject,
        ),
        diagnostic,
      });
    }
    const target = specIndex(before.data);
    const candidate = specIndex(after.data);
    const strict = deltaPreconditions(deltas, target, { allowRealized: false });
    failures.push(...strict.failures, ...mergeRetirements(target, candidate, deltas));
    const comparison = compareSpecSets(target, candidate, deltas);
    if (!comparison.exact) {
      const staleIds = new Set(strict.failures.map(({ id }) => id));
      failures.push(
        ...comparison.failures.filter(({ id }) => !staleIds.has(id)),
        ...comparison.unrealized
          .filter(({ id }) => !staleIds.has(id))
          .map(({ id }) => failure('delta-unrealized', id, `${id}: delta not realized`)),
      );
    }
    const evidence = { plans, inherited, introduced, changes: comparison.changes };
    if (input.head !== undefined) {
      await checkSquashPlanBindings(input, pinned, plans, failures);
      const layoutEvidence =
        failures.length === 0 && plans.length === 0 && input.approvedPlans === undefined
          ? {
              forgeSystemState: await forgeSystemState(input, specInput, false, pinned, [
                input.base,
                input.candidate,
              ]),
            }
          : {};
      return mergeResult(input, {
        ...evidence,
        ...layoutEvidence,
        failures: squashFailureStates(failures, deltas, target, candidate),
        affected: plans.length > 0 || failures.length > 0,
      });
    }
    if (failures.length > 0) return mergeResult(input, { ...evidence, failures });
    let remoteUrlPromise;
    const resolveRemoteUrl = () => (remoteUrlPromise ??= resolveMergeApprovalRemote(input, pinned));
    for (const plan of plans) {
      const approval = await verifyMergePlanApproval(
        {
          cwd: input.cwd,
          artifactDir: input.artifactDir,
          file: plan.file,
          kind: 'plan',
          commit: input.candidate,
          ...(input.runtimeRoot === undefined ? {} : { runtimeRoot: input.runtimeRoot }),
        },
        {
          route: input.route,
          planPath: plan.original,
          digest: plan.digest,
        },
        { runner: pinned.runner, resolveRemoteUrl },
      );
      if (approval.approved) {
        plan.approval = approval;
      } else {
        failures.push({
          ...failure('delta-approval-mismatch', null, plan.file),
          ids: plan.ids,
          blocker: approval.blocker,
        });
      }
    }
    const routeEvidence =
      input.route === 'forge' && failures.length === 0
        ? { forgeSystemState: await forgeSystemState(input, specInput, plans.length > 0, pinned) }
        : {};
    return mergeResult(input, {
      ...evidence,
      ...routeEvidence,
      failures,
      affected: plans.length > 0,
    });
  } catch (error) {
    return mergeReadFailure(input, error);
  }
}
