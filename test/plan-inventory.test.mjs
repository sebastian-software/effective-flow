import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildPlanPrMarkerLine } from '../src/scripts/plan-publication-core.mjs';
import { readPlanInventoryPage } from '../src/scripts/remote-tracker-core.mjs';

for (const provider of ['github', 'forgejo']) {
  // The second read must reject metadata changes even when the head object is unchanged.
  test(`${provider} inventory admits a proven draft and rejects changed metadata at the same SHA`, async () => {
    const repository = {
      host: provider === 'github' ? 'github.com' : 'code.example.test',
      owner: 'team',
      repository: 'flow',
      slug: 'team/flow',
      provider,
      login: 'work',
    };
    const repo = { id: 1, full_name: 'team/flow' };
    const row = {
      number: 7,
      state: 'open',
      draft: true,
      body: buildPlanPrMarkerLine('docs/plan/other.md'),
      head: { sha: 'a'.repeat(40), repo },
      base: { ref: 'main', repo },
    };
    let response = [row];
    const runner = async () => ({
      status: 0,
      stdout: JSON.stringify(response),
      stderr: provider === 'forgejo' ? 'HTTP/1.1 200 OK\r\nX-Total-Count: 1\r\n' : '',
    });
    const listing = await readPlanInventoryPage(
      repository,
      { base: 'main', page: 1, limit: 20 },
      runner,
    );
    assert.deepEqual(listing.rows, [
      { number: 7, headSha: row.head.sha, planPath: 'docs/plan/other.md' },
    ]);
    for (const change of [
      { draft: false },
      { state: 'closed' },
      { base: { ref: 'other', repo } },
      { body: '' },
      { head: { ...row.head, repo: { id: 2, full_name: 'other/flow' } } },
    ]) {
      response = { ...row, ...change };
      assert.equal(
        await readPlanInventoryPage(repository, { base: 'main', number: 7 }, runner),
        null,
      );
    }
  });
}
