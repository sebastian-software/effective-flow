// The GitHub adapter of the qualified forge squash route (`requirement-deltas-forge-squash-core.mjs`):
// the PR read and identity, the `mergeable_state` policy predicate, the single head-guarded merge
// request with its refusal classes, and the `MergedEvent` read that supplies historical target
// proof. GitHub attempts are schema-1 records.
import { isSafeBaseRef } from './config-resolve-core.mjs';
import { mergeSubject } from './remote-tracker-shared-core.mjs';
import { isForgeOid } from './requirement-deltas-forge-attempt-core.mjs';

const OBSERVE_MERGED = `query($id: ID!) {
  node(id: $id) { ... on PullRequest {
    id number merged mergeCommit { oid } headRefOid headRefName
    repository { databaseId nameWithOwner }
    timelineItems(first: 2, itemTypes: [MERGED_EVENT]) {
      pageInfo { hasNextPage }
      nodes { ... on MergedEvent { mergeRefName commit { oid } } }
    }
  } }
}`;
// The merge states in which the direct merge endpoint decides the remaining branch policy itself.
const MERGE_STATES = ['behind', 'clean', 'has_hooks', 'unstable'];
const validNumber = (value) => Number.isSafeInteger(value) && value > 0;

const bodyOf = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export function githubForgeAdapter(input, deps, origin) {
  const { host, slug } = origin;
  const endpoint = `repos/${slug}/pulls/${input.number}`;
  function api(args, payload) {
    return deps.runner({
      cwd: input.cwd,
      executable: 'gh',
      timeoutMs: 20_000,
      args: ['api', '--hostname', host, ...args],
      ...(payload === undefined ? {} : { stdin: JSON.stringify(payload) }),
    });
  }
  async function read() {
    const response = await api([endpoint]);
    if (response?.status !== 0 || response.error || response.timedOut) return null;
    const pr = bodyOf(String(response.stdout));
    const baseRepository = pr?.base?.repo;
    if (
      pr?.number !== input.number ||
      baseRepository?.full_name?.toLowerCase() !== slug ||
      !validNumber(baseRepository?.id) ||
      typeof pr.node_id !== 'string' ||
      pr.node_id === '' ||
      !['open', 'closed'].includes(pr.state) ||
      typeof pr.merged !== 'boolean' ||
      (pr.merged && pr.state !== 'closed')
    )
      return null;
    return {
      number: pr.number,
      nodeId: pr.node_id,
      identity: pr.node_id,
      repositoryId: baseRepository.id,
      sameRepository:
        pr.head?.repo?.id === baseRepository.id && pr.head?.repo?.full_name?.toLowerCase() === slug,
      head: pr.head?.sha,
      branch: pr.head?.ref,
      target: pr.base.ref,
      base: pr.base.sha,
      state: pr.state,
      merged: pr.merged,
      draft: pr.draft,
      mergeState: pr.mergeable_state,
      title: pr.title,
      resultOid: pr.merge_commit_sha,
    };
  }
  return {
    provider: 'github',
    schema: 1,
    read,
    // A behind head by itself does not prove strict branch policy. The direct merge endpoint
    // enforces the actual branch rules.
    async admit(latest, subject) {
      if (latest.draft !== false || !MERGE_STATES.includes(latest.mergeState))
        return { blocked: { mergeState: latest.mergeState ?? null } };
      if (latest.title !== subject)
        return { blocked: { mergeState: latest.mergeState, cause: 'subject-differs-from-title' } };
      return { pr: latest };
    },
    refusalContext: (latest) => ({ mergeState: latest.mergeState }),
    async merge(claim, subject) {
      const result = await api(['--include', '-X', 'PUT', `${endpoint}/merge`, '--input', '-'], {
        sha: claim.head,
        merge_method: 'squash',
        commit_title: mergeSubject({ subject }, 'squash'),
      });
      if (!result || result.error || result.timedOut || result.signal) return null;
      const raw = String(result.stdout);
      const divider = /\r?\n\r?\n/.exec(raw);
      const status = Number(/^HTTP\/\S+ (\d{3})(?: |\r?\n)/.exec(raw)?.[1]);
      if (!divider || !Number.isInteger(status)) return null;
      const body = bodyOf(raw.slice(divider.index + divider[0].length));
      if (result.status === 0 && status === 200 && body?.merged === true && isForgeOid(body.sha))
        return { status: 'acknowledged', resultOid: body.sha };
      // A transport failure, rate limit, malformed reply or server error is ambiguous. Only an
      // explicit API response for this request can reopen the PR mutation claim.
      if (
        [403, 405, 409, 422].includes(status) &&
        typeof body?.message === 'string' &&
        !/rate limit|abuse/i.test(body.message)
      )
        return { status: 'refused', httpStatus: status };
      return null;
    },
    async history(pr) {
      const response = await api(['graphql', '--input', '-'], {
        query: OBSERVE_MERGED,
        variables: { id: pr.nodeId },
      });
      if (response?.status !== 0 || response.error || response.timedOut) return null;
      const body = bodyOf(String(response.stdout));
      const node = body?.data?.node;
      const events = node?.timelineItems;
      const event = events?.nodes?.[0];
      if (
        body?.errors !== undefined ||
        node?.id !== pr.nodeId ||
        node.number !== pr.number ||
        node.repository?.nameWithOwner?.toLowerCase() !== slug ||
        node.repository?.databaseId !== pr.repositoryId ||
        node.merged !== true ||
        node.mergeCommit?.oid !== pr.resultOid ||
        events?.pageInfo?.hasNextPage !== false ||
        events?.nodes?.length !== 1 ||
        event?.commit?.oid !== pr.resultOid ||
        typeof event?.mergeRefName !== 'string'
      )
        return null;
      const target = event.mergeRefName.replace(/^refs\/heads\//, '');
      return isSafeBaseRef(target)
        ? { target, head: node.headRefOid, branch: node.headRefName }
        : null;
    },
  };
}
