// The Gitea adapter of the qualified forge squash route (`requirement-deltas-forge-squash-core.mjs`),
// named after the tracker provider `forgejo` that serves it. It owns no transport: the PR read, the
// version read, the merge request with its existing `pr-merge` body and the response
// classification are the tracker's own (`remote-tracker-core.mjs`). Gitea supplies no historical
// target event, so its attempts are schema-2 records whose verdict rests on reachability.
import {
  readForgejoPullRequest,
  readForgejoServerVersion,
  submitForgejoSquash,
} from './remote-tracker-core.mjs';
import {
  parseForgeServerVersion,
  WORK_IN_PROGRESS_PREFIX,
} from './remote-tracker-forgejo-core.mjs';

// Right after a push Gitea can report `mergeable: false` while it is still checking, identical to a
// real conflict. One reread after this fixed delay, well below the request timeout, tells the two
// apart; a second `false` is forge policy.
export const MERGEABLE_REREAD_DELAY_MS = 5_000;
const validNumber = (value) => Number.isSafeInteger(value) && value > 0;
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A draft by the stated field or by the work-in-progress title prefix the tracker recognizes.
export const isGiteaDraft = (pr) =>
  pr.draft === true || (typeof pr.title === 'string' && WORK_IN_PROGRESS_PREFIX.test(pr.title));

export function giteaForgeAdapter(input, deps, origin) {
  const { slug, repository } = origin;
  const sleep = deps.sleep ?? defaultSleep;
  async function read() {
    let pr;
    try {
      pr = await readForgejoPullRequest(repository, input.number, deps.runner);
    } catch {
      return null;
    }
    const baseRepository = pr?.base?.repo;
    if (
      pr?.number !== input.number ||
      !validNumber(pr.id) ||
      typeof baseRepository?.full_name !== 'string' ||
      baseRepository.full_name.toLowerCase() !== slug ||
      !validNumber(baseRepository.id) ||
      !['open', 'closed'].includes(pr.state) ||
      typeof pr.merged !== 'boolean' ||
      (pr.merged && pr.state !== 'closed')
    )
      return null;
    return {
      number: pr.number,
      pullRequestId: pr.id,
      identity: pr.id,
      repositoryId: baseRepository.id,
      sameRepository:
        pr.head?.repo?.id === baseRepository.id &&
        typeof pr.head?.repo?.full_name === 'string' &&
        pr.head.repo.full_name.toLowerCase() === slug,
      head: pr.head?.sha,
      branch: pr.head?.ref,
      target: pr.base?.ref,
      base: pr.base?.sha,
      state: pr.state,
      merged: pr.merged,
      draft: pr.draft,
      mergeable: pr.mergeable,
      title: pr.title,
      resultOid: pr.merge_commit_sha ?? null,
    };
  }
  const policy = (pr, subject) => {
    const draft = isGiteaDraft(pr);
    if (!draft && pr.title === subject) return null;
    return {
      mergeable: pr.mergeable ?? null,
      draft,
      ...(draft ? {} : { cause: 'subject-differs-from-title' }),
    };
  };
  return {
    provider: 'forgejo',
    schema: 2,
    read,
    // The strict head-guard precondition: `{ status: 'gitea', version }`, `head-guard-unproven`,
    // `provider-unsupported`, or `version-unreadable` when the authenticated read fails.
    async version() {
      let version;
      try {
        version = await readForgejoServerVersion(repository, deps.runner);
      } catch {
        return { status: 'version-unreadable' };
      }
      return parseForgeServerVersion(version);
    },
    async admit(latest, subject) {
      const refused = policy(latest, subject);
      if (refused) return { blocked: refused };
      if (latest.mergeable === true) return { pr: latest };
      await sleep(MERGEABLE_REREAD_DELAY_MS);
      const again = await read();
      if (!again) return { changed: true };
      const still = policy(again, subject);
      if (still) return { blocked: still };
      if (again.mergeable !== true)
        return { blocked: { mergeable: again.mergeable ?? null, draft: false } };
      return { pr: again };
    },
    refusalContext: (latest) => ({ mergeable: latest.mergeable ?? null }),
    async merge(claim, subject) {
      const answer = await submitForgejoSquash(
        repository,
        { number: claim.number, head: claim.head, subject },
        deps.runner,
      );
      if (answer.outcome === 'accepted') return { status: 'acknowledged', resultOid: null };
      if (answer.outcome === 'refused' || answer.outcome === 'stale-head')
        return { status: 'refused', httpStatus: answer.status, class: answer.outcome };
      return null;
    },
  };
}
