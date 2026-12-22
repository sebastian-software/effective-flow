// A ready action consumes one fresh status/guard batch and a classification taken after it.
// The CLI injects the ordinary process runner so the production tracker and fixture tracker
// share this ordering without substituting forge results.
import { isAbsolute } from 'node:path';

export async function readySnapshot(input, { read } = {}) {
  const fail = (message) => {
    throw new Error(message);
  };
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some(
      (key) => !['cwd', 'number', 'provider', 'headSha', 'baseRef'].includes(key),
    ) ||
    typeof input.cwd !== 'string' ||
    !isAbsolute(input.cwd) ||
    !Number.isSafeInteger(input.number) ||
    input.number < 1 ||
    !['github', 'forgejo'].includes(input.provider) ||
    typeof input.headSha !== 'string' ||
    !/^[0-9a-f]{40,64}$/.test(input.headSha) ||
    typeof input.baseRef !== 'string' ||
    !input.baseRef
  ) {
    fail('ready snapshot requires cwd, number, provider, headSha and baseRef');
  }
  const request = { cwd: input.cwd, number: input.number, provider: input.provider };
  const parts = {};
  const checked = async (operation, payload) => {
    const result = await read(operation, payload);
    if (!result?.ok || result.operation !== operation || result.provider !== input.provider) {
      const error = new Error(`${operation} failed or returned an unrelated response`);
      if (result?.ok === false && result.operation === operation && result.error) {
        error.code = result.error.code;
        error.message = result.error.message;
        error.details = { step: operation, cause: result.error.details };
      }
      throw error;
    }
    parts[operation] = result.data;
    return result.data;
  };
  const status = await checked('pr-status-read', request);
  if (status.result?.headSha !== input.headSha || status.result?.baseRef !== input.baseRef) {
    fail('ready snapshot head or base moved');
  }
  const guards = await Promise.allSettled(
    ['review-threads-read', 'pr-comments-read', 'pr-reviews-read'].map((operation) =>
      checked(operation, request),
    ),
  );
  const failure = guards.find((guard) => guard.status === 'rejected');
  if (failure) throw failure.reason;
  await checked('pr-draft-classify', {
    ...request,
    headSha: input.headSha,
    baseRef: input.baseRef,
  });
  return { headSha: input.headSha, baseRef: input.baseRef, parts };
}
