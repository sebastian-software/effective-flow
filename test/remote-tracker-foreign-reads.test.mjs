// The three read-only repository content operations `capture` uses to reach a foreign target:
// `repository-base-read`, `repository-paths-check` and `repository-forge-language-read`, plus the
// locally derived provider of a proposed host (`resolveForeignProvider`) and the language signal.
// Every test drives the real `executeOperation` against a stub runner, once per provider, so the
// GitHub and the Forgejo adapter answer the same contract.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  REPOSITORY_PATHS_CHECK_LIMIT,
  executeOperation,
  languageSignal,
  resolveForeignProvider,
} from '../src/scripts/remote-tracker-core.mjs';

const OID = 'a'.repeat(40);
const OID_LONG = 'c'.repeat(64);
const MISSING = Symbol('missing');
const ADR_PATH = 'docs/adr/effective-flow-project-setup.md';
// A string that stands for third-party prose or a credential: it must reach no envelope.
const SECRET = 'SENTINEL-THIRD-PARTY-PROSE-9f3a';

const CAPABILITIES = {
  repositoryBaseRead: true,
  repositoryPathsCheck: true,
  repositoryForgeLanguageRead: true,
};

// `gt api --include` states the HTTP status on stderr and exits 1 on a non-2xx answer.
function gtApiResult(status, body) {
  return {
    status: status === 200 ? 0 : 1,
    stdout: body === undefined ? '' : JSON.stringify(body),
    stderr: `HTTP/1.1 ${status} ${status === 200 ? 'OK' : 'Refused'}\r\n\r\n${status === 200 ? '' : `Error: Refused (HTTP ${status} GET /api/v1/repos/Foo/Bar)\n`}`,
  };
}

// One entry per provider: the explicit repository, the probe, and the way each forge words a
// success, a 404 and the head of a branch.
const FORGES = [
  {
    name: 'github',
    repository: { host: 'github.com', owner: 'Foo', repository: 'Bar', provider: 'github' },
    probe: { executable: 'gh', capabilities: CAPABILITIES },
    raw: (stdout, status = 0, stderr = '') => ({ status, stdout, stderr }),
    respond: (body) => ({ status: 0, stdout: JSON.stringify(body), stderr: '' }),
    missing: () => ({ status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' }),
    failure: () => ({ status: 1, stdout: SECRET, stderr: `HTTP 500 ${SECRET}` }),
    head: (sha) => ({ object: { sha } }),
  },
  {
    name: 'forgejo',
    repository: {
      host: 'code.example.test',
      owner: 'Foo',
      repository: 'Bar',
      provider: 'forgejo',
      login: 'https://code.example.test',
    },
    probe: { executable: 'gt', capabilities: CAPABILITIES },
    raw: (stdout) => ({
      status: 0,
      stdout,
      stderr: 'HTTP/1.1 200 OK\r\n\r\n',
    }),
    respond: (body) => gtApiResult(200, body),
    missing: () => gtApiResult(404, { message: 'not found' }),
    failure: () => gtApiResult(500, { message: SECRET }),
    head: (sha) => ({ commit: { id: sha } }),
  },
];

function classify(endpoint) {
  const path = endpoint.split('?')[0];
  if (/\/git\/trees\//.test(path)) return ['tree'];
  if (/\/contents\//.test(path)) {
    return ['content', decodeURIComponent(path.split('/contents/')[1])];
  }
  if (/\/(?:git\/ref\/heads|branches)\//.test(path)) return ['head'];
  if (/\/issues$/.test(path)) return ['issues'];
  if (/^repos\/[^/]+\/[^/]+$/.test(path)) return ['repo'];
  return ['unknown'];
}

// A runner answering by what the request reads. A handler is a body, `MISSING`, a raw runner
// result (`{ raw }`) or a function of the content path.
function stub(forge, handlers) {
  const calls = [];
  const runner = async (plan) => {
    calls.push({ plan, endpoint: forge.name === 'github' ? plan.args.at(-1) : plan.args[1] });
    const [kind, argument] = classify(calls.at(-1).endpoint);
    const handler = handlers[kind];
    if (handler === undefined) throw new Error(`unexpected read of ${calls.at(-1).endpoint}`);
    const value = typeof handler === 'function' ? handler(argument) : handler;
    if (value === MISSING) return forge.missing();
    if (value && typeof value === 'object' && 'raw' in value) return value.raw;
    return forge.respond(value);
  };
  runner.calls = calls;
  return runner;
}

const NO_REPOSITORY = Symbol('no repository');

function run(forge, operation, input, runner, repository = forge.repository) {
  return executeOperation(
    operation,
    {
      ...(repository === NO_REPOSITORY ? {} : { repository }),
      probe: forge.probe,
      ...input,
    },
    { runner, skipProbe: true },
  );
}

const file = (text, size = Buffer.byteLength(text)) => ({
  type: 'file',
  encoding: 'base64',
  content: Buffer.from(text).toString('base64'),
  size,
});

function adr(rows, { status = 'Active', sections = 1 } = {}) {
  const table = `## Configuration\n\n| Key | Value |\n| --- | --- |\n${rows
    .map(([key, value]) => `| ${key} | ${value} |`)
    .join('\n')}\n`;
  return `# Setup\n\n## Status\n\n${status}\n\n${Array(sections).fill(table).join('\n')}`;
}

const GERMAN =
  'Bitte beachte, dass der Beitrag nicht ohne eine Beschreibung und mit den Tests von dem Team ' +
  'geprüft wird, wenn die Änderung auch die Dokumentation betrifft.';
const ENGLISH =
  'Please note that the change should be small and that the tests are run when the pull request ' +
  'is opened, if it does not break the build for the team.';

function noLeak(envelope, ...needles) {
  const text = JSON.stringify(envelope);
  for (const needle of [SECRET, ...needles]) {
    assert.equal(text.includes(needle), false, `${needle} must not appear in the envelope`);
  }
}

for (const forge of FORGES) {
  const label = (text) => `${text} (${forge.name})`;

  // Invariant: the base read states the canonical names the forge reports (a renamed repository
  // answers with its new slug), the head OID of the default branch and the two flags `capture`
  // needs to refuse a target, and nothing else.
  test(
    label('repository-base-read returns the canonical identity, head OID and flags'),
    async () => {
      const runner = stub(forge, {
        repo: {
          default_branch: 'release/v1',
          owner: { login: 'Canon' },
          name: 'Renamed',
          archived: false,
          has_issues: true,
          description: SECRET,
        },
        head: forge.head(OID.toUpperCase()),
      });
      const envelope = await run(forge, 'repository-base-read', {}, runner);
      assert.equal(envelope.ok, true, JSON.stringify(envelope));
      assert.deepEqual(envelope.data.result, {
        owner: 'Canon',
        repository: 'Renamed',
        defaultBranch: 'release/v1',
        headOid: OID,
        archived: false,
        issuesEnabled: true,
      });
      assert.deepEqual(Object.keys(envelope.data).sort(), ['commands', 'result']);
      assert.equal(runner.calls.length, 2);
      // The requested slug, not the canonical one, addresses the read; the branch is percent-encoded
      // per segment with `/` kept as the separator.
      assert.match(runner.calls[0].endpoint, /^repos\/Foo\/Bar$/);
      assert.match(runner.calls[1].endpoint, /\/release\/v1$/);
      noLeak(envelope);
    },
  );

  test(label('repository-base-read reports archived and disabled issues'), async () => {
    const read = async (metadata) => {
      const runner = stub(forge, {
        repo: { default_branch: 'main', owner: { login: 'Foo' }, name: 'Bar', ...metadata },
        head: forge.head(OID),
      });
      const envelope = await run(forge, 'repository-base-read', {}, runner);
      assert.equal(envelope.ok, true, JSON.stringify(envelope));
      return envelope.data.result;
    };
    const archived = await read({ archived: true, has_issues: true });
    assert.equal(archived.archived, true);
    assert.equal(archived.issuesEnabled, true);
    const disabled = await read({ archived: false, has_issues: false });
    assert.equal(disabled.archived, false);
    assert.equal(disabled.issuesEnabled, false);
    // A missing flag is never read as enabled, and a missing archived flag is not archived.
    const silent = await read({});
    assert.equal(silent.issuesEnabled, false);
    assert.equal(silent.archived, false);
  });

  test(
    label('repository-base-read fails with TARGET_NOT_FOUND for a missing repository or branch'),
    async () => {
      const noRepository = await run(
        forge,
        'repository-base-read',
        {},
        stub(forge, { repo: MISSING }),
      );
      assert.equal(noRepository.ok, false);
      assert.equal(noRepository.error.code, 'TARGET_NOT_FOUND');
      const noBranch = await run(
        forge,
        'repository-base-read',
        {},
        stub(forge, {
          repo: { default_branch: 'main', owner: { login: 'Foo' }, name: 'Bar' },
          head: MISSING,
        }),
      );
      assert.equal(noBranch.ok, false);
      assert.equal(noBranch.error.code, 'TARGET_NOT_FOUND');
    },
  );

  test(label('repository-base-read rejects an incomplete provider answer'), async () => {
    const badHead = await run(
      forge,
      'repository-base-read',
      {},
      stub(forge, {
        repo: { default_branch: 'main', owner: { login: 'Foo' }, name: 'Bar' },
        head: forge.head('not-an-oid'),
      }),
    );
    assert.equal(badHead.error.code, 'INVALID_PAYLOAD');
    const noBranch = await run(
      forge,
      'repository-base-read',
      {},
      stub(forge, { repo: { owner: { login: 'Foo' }, name: 'Bar' } }),
    );
    assert.equal(noBranch.error.code, 'INVALID_PAYLOAD');
    // The canonical names the forge states are held to the same charset as a request.
    const badName = await run(
      forge,
      'repository-base-read',
      {},
      stub(forge, {
        repo: { default_branch: 'main', owner: { login: 'a/b' }, name: 'Bar' },
        head: forge.head(OID),
      }),
    );
    assert.equal(badName.error.code, 'INVALID_PAYLOAD');
  });

  // Invariant: a malformed owner, repository, host, OID or path is refused before any command
  // runs, so it costs no probe and no forge request, for every one of the three operations.
  test(label('an unsafe repository, OID or path is refused before any command runs'), async () => {
    const refused = async (operation, input, repository) => {
      const runner = stub(forge, {});
      const envelope = await run(forge, operation, input, runner, repository);
      assert.equal(envelope.ok, false, `${operation} ${JSON.stringify(input)}`);
      assert.equal(envelope.error.code, 'INVALID_PAYLOAD', JSON.stringify(envelope));
      assert.equal(runner.calls.length, 0, `${operation}: no command for ${JSON.stringify(input)}`);
    };
    const extras = {
      'repository-base-read': {},
      'repository-paths-check': { oid: OID, paths: ['a.md'] },
      'repository-forge-language-read': { oid: OID },
    };
    const names = ['..', '.', 'a/b', 'a b', 'a;b', 'a$(x)', '', 'a\nb', 'ä'];
    for (const [operation, extra] of Object.entries(extras)) {
      for (const bad of names) {
        await refused(operation, extra, { ...forge.repository, owner: bad });
        await refused(operation, extra, { ...forge.repository, repository: bad });
      }
      for (const host of ['evil.test/x', 'a b', 'host?x', '-bad.test', '']) {
        await refused(operation, extra, { ...forge.repository, host });
      }
      await refused(operation, extra, NO_REPOSITORY);
    }
    for (const operation of ['repository-paths-check', 'repository-forge-language-read']) {
      for (const oid of [undefined, '', 'abc', 'g'.repeat(40), 'a'.repeat(41), '../x']) {
        await refused(operation, { ...extras[operation], oid });
      }
    }
    // A 64-character OID (SHA-256 repositories) is accepted.
    const runner = stub(forge, {
      tree: { tree: [{ path: 'a.md' }], truncated: false },
    });
    const accepted = await run(
      forge,
      'repository-paths-check',
      { oid: OID_LONG, paths: ['a.md'] },
      runner,
    );
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
  });

  test(label('repository-paths-check answers from one recursive tree read'), async () => {
    const runner = stub(forge, {
      tree: {
        tree: [{ path: 'src' }, { path: 'src/a.mjs' }, { path: 'docs/readme.md' }],
        truncated: false,
      },
    });
    const envelope = await run(
      forge,
      'repository-paths-check',
      { oid: OID.toUpperCase(), paths: ['src/a.mjs', 'src/b.mjs', 'src', 'docs'] },
      runner,
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    assert.deepEqual(envelope.data.result, {
      oid: OID,
      paths: [
        { path: 'src/a.mjs', exists: true },
        { path: 'src/b.mjs', exists: false },
        { path: 'src', exists: true },
        { path: 'docs', exists: false },
      ],
      method: 'tree',
    });
    assert.equal(runner.calls.length, 1);
    assert.match(runner.calls[0].endpoint, new RegExp(`/git/trees/${OID}\\?`));
    // The tree itself never leaves the helper.
    noLeak(envelope, 'docs/readme.md');
  });

  // Invariant: a truncated or over-8-MB tree cannot prove a path absent, so every path is read on
  // its own, each segment percent-encoded, at the requested OID.
  test(
    label('repository-paths-check falls back to per-path reads for a truncated tree'),
    async () => {
      const present = new Set(['src/a b.mjs', 'ä/ü.md']);
      const runner = stub(forge, {
        tree: { tree: [{ path: 'src' }], truncated: true },
        content: (path) => (present.has(path) ? file('x') : MISSING),
      });
      const envelope = await run(
        forge,
        'repository-paths-check',
        { oid: OID, paths: ['src/a b.mjs', 'src/gone.mjs', 'ä/ü.md'] },
        runner,
      );
      assert.equal(envelope.ok, true, JSON.stringify(envelope));
      assert.equal(envelope.data.result.method, 'per-path');
      assert.deepEqual(envelope.data.result.paths, [
        { path: 'src/a b.mjs', exists: true },
        { path: 'src/gone.mjs', exists: false },
        { path: 'ä/ü.md', exists: true },
      ]);
      assert.equal(runner.calls.length, 4);
      const reads = runner.calls.slice(1).map((call) => call.endpoint);
      assert.match(reads[0], /\/contents\/src\/a%20b\.mjs\?ref=a{40}$/);
      assert.match(reads[2], /\/contents\/%C3%A4\/%C3%BC\.md\?ref=a{40}$/);
      // A tree entry never answers for a truncated listing.
      assert.equal(envelope.data.result.paths[1].exists, false);
    },
  );

  test(
    label('repository-paths-check falls back to per-path reads for a tree over 8 MB'),
    async () => {
      const runner = stub(forge, {
        tree: { raw: forge.raw(' '.repeat(8 * 1024 * 1024 + 1)) },
        content: (path) => (path === 'a.md' ? file('x') : MISSING),
      });
      const envelope = await run(
        forge,
        'repository-paths-check',
        { oid: OID, paths: ['a.md', 'b.md'] },
        runner,
      );
      assert.equal(envelope.ok, true, JSON.stringify(envelope));
      assert.equal(envelope.data.result.method, 'per-path');
      assert.deepEqual(
        envelope.data.result.paths.map((entry) => entry.exists),
        [true, false],
      );
      assert.equal(runner.calls.length, 3);
    },
  );

  test(label('repository-paths-check reports a missing tree as TARGET_NOT_FOUND'), async () => {
    const envelope = await run(
      forge,
      'repository-paths-check',
      { oid: OID, paths: ['a.md'] },
      stub(forge, { tree: MISSING }),
    );
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'TARGET_NOT_FOUND');
    const malformed = await run(
      forge,
      'repository-paths-check',
      { oid: OID, paths: ['a.md'] },
      stub(forge, { tree: { truncated: false } }),
    );
    assert.equal(malformed.error.code, 'INVALID_PAYLOAD');
  });

  test(label('repository-paths-check accepts 50 paths and rejects 51 or none'), async () => {
    const paths = Array.from(
      { length: REPOSITORY_PATHS_CHECK_LIMIT },
      (_, index) => `f${index}.md`,
    );
    assert.equal(REPOSITORY_PATHS_CHECK_LIMIT, 50);
    const accepted = await run(
      forge,
      'repository-paths-check',
      { oid: OID, paths },
      stub(forge, { tree: { tree: [{ path: 'f0.md' }], truncated: false } }),
    );
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.equal(accepted.data.result.paths.length, 50);
    for (const bad of [[...paths, 'f50.md'], [], 'a.md', undefined, [1], [null]]) {
      const runner = stub(forge, {});
      const envelope = await run(forge, 'repository-paths-check', { oid: OID, paths: bad }, runner);
      assert.equal(envelope.error?.code, 'INVALID_PAYLOAD', JSON.stringify(bad)?.slice(0, 40));
      assert.equal(runner.calls.length, 0);
    }
  });

  // Invariant: a path that could change the request the forge sees (traversal, an absolute path,
  // an empty segment, a control character, a query, a fragment or an escape) is refused outright.
  test(label('repository-paths-check rejects every unsafe path before any command'), async () => {
    const unsafe = [
      '../x',
      'a/../b',
      'a/..',
      '..',
      '.',
      './a',
      'a/./b',
      '/abs/path',
      '',
      'a//b',
      'a/',
      'a\u0000b',
      'a\nb',
      'a\tb',
      'a\u007fb',
      'a\u0085b',
      'a\u2028b',
      'a?b',
      'a#b',
      'a%b',
      'a%2e%2e/b',
    ];
    for (const path of unsafe) {
      const runner = stub(forge, {});
      const envelope = await run(
        forge,
        'repository-paths-check',
        { oid: OID, paths: ['fine.md', path] },
        runner,
      );
      assert.equal(envelope.ok, false, JSON.stringify(path));
      assert.equal(envelope.error.code, 'INVALID_PAYLOAD', JSON.stringify(path));
      assert.equal(envelope.error.details.field, 'paths[1]', JSON.stringify(path));
      assert.equal(runner.calls.length, 0, JSON.stringify(path));
    }
  });

  // Invariant: the language source order is ADR, then contributor documents, then issue titles;
  // each source decides only when it yields a de or en value, and a source that does not decide
  // falls through to the next.
  test(label('repository-forge-language-read prefers the ADR language.forge row'), async () => {
    const runner = stub(forge, {
      content: (path) =>
        path === ADR_PATH
          ? file(
              adr([
                ['language.project', 'en'],
                ['language.forge', 'de'],
              ]),
            )
          : MISSING,
    });
    const envelope = await run(forge, 'repository-forge-language-read', { oid: OID }, runner);
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    assert.deepEqual(envelope.data.result, { value: 'de', source: 'adr' });
    assert.equal(runner.calls.length, 1);
    assert.match(
      runner.calls[0].endpoint,
      /\/contents\/docs\/adr\/effective-flow-project-setup\.md\?/,
    );
    assert.deepEqual(Object.keys(envelope.data).sort(), ['commands', 'result']);
  });

  test(
    label('repository-forge-language-read uses language.project without a forge row'),
    async () => {
      const envelope = await run(
        forge,
        'repository-forge-language-read',
        { oid: OID },
        stub(forge, {
          content: (path) =>
            path === ADR_PATH ? file(adr([['language.project', 'de']])) : MISSING,
        }),
      );
      assert.deepEqual(envelope.data.result, { value: 'de', source: 'adr' });
    },
  );

  test(label('repository-forge-language-read lets an unusable ADR fall through'), async () => {
    const contributing = file(GERMAN);
    const cases = {
      superseded: adr([['language.forge', 'en']], { status: 'Superseded by ADR 7' }),
      'more than one envelope': adr([['language.forge', 'en']], { sections: 2 }),
      'invalid value': adr([['language.forge', 'fr']]),
      'no language row': adr([['plan.dir', 'docs/plan']]),
      'a value outside de and en': adr([['language.forge', 'en,de']]),
    };
    for (const [name, text] of Object.entries(cases)) {
      const runner = stub(forge, {
        content: (path) =>
          path === ADR_PATH ? file(text) : path === 'CONTRIBUTING.md' ? contributing : MISSING,
      });
      const envelope = await run(forge, 'repository-forge-language-read', { oid: OID }, runner);
      assert.equal(envelope.ok, true, `${name}: ${JSON.stringify(envelope)}`);
      assert.deepEqual(envelope.data.result, { value: 'de', source: 'contributing' }, name);
    }
  });

  test(
    label('repository-forge-language-read reads the first existing contributor document'),
    async () => {
      const read = async (files) => {
        const runner = stub(forge, {
          content: (path) => (path in files ? file(files[path]) : MISSING),
          issues: [],
        });
        const envelope = await run(forge, 'repository-forge-language-read', { oid: OID }, runner);
        assert.equal(envelope.ok, true, JSON.stringify(envelope));
        return { result: envelope.data.result, read: runner.calls.map((call) => call.endpoint) };
      };
      const second = await read({ '.github/CONTRIBUTING.md': GERMAN, 'AGENTS.md': ENGLISH });
      assert.deepEqual(second.result, { value: 'de', source: 'contributing' });
      const third = await read({ 'AGENTS.md': ENGLISH });
      assert.deepEqual(third.result, { value: 'en', source: 'contributing' });
      // The first existing document decides alone: one without a signal does not hand over to a
      // later one, the titles are asked instead.
      const undecided = await read({ 'CONTRIBUTING.md': 'Thanks.', 'AGENTS.md': GERMAN });
      assert.deepEqual(undecided.result, { value: null, source: null });
      assert.equal(
        undecided.read.some((endpoint) => /AGENTS\.md/.test(endpoint)),
        false,
      );
      assert.equal(
        undecided.read.some((endpoint) => /\/issues$/.test(endpoint.split('?')[0])),
        true,
      );
    },
  );

  test(label('repository-forge-language-read falls back to the latest issue titles'), async () => {
    const titles = Array.from({ length: 6 }, () => ({
      title: 'Bitte die Prüfung nicht mit dem Befehl und der Option starten',
    }));
    const runner = stub(forge, {
      content: MISSING,
      issues: [
        // Pull requests share the list and are not issue titles.
        { title: 'Please add the thing that is not here', pull_request: {} },
        ...titles,
      ],
    });
    const envelope = await run(forge, 'repository-forge-language-read', { oid: OID }, runner);
    assert.deepEqual(envelope.data.result, { value: 'de', source: 'issue-titles' });
    noLeak(envelope, 'Prüfung');
    // Nothing decides: null, never a guess.
    const none = await run(
      forge,
      'repository-forge-language-read',
      { oid: OID },
      stub(forge, { content: MISSING, issues: [{ title: 'Ok' }] }),
    );
    assert.deepEqual(none.data.result, { value: null, source: null });
    const empty = await run(
      forge,
      'repository-forge-language-read',
      { oid: OID },
      stub(forge, { content: MISSING, issues: MISSING }),
    );
    assert.deepEqual(empty.data.result, { value: null, source: null });
  });

  test(label('repository-forge-language-read reads no file above 64 KiB'), async () => {
    // Stated size above the cap: the file is not decoded, the next source decides.
    const stated = await run(
      forge,
      'repository-forge-language-read',
      { oid: OID },
      stub(forge, {
        content: (path) =>
          path === ADR_PATH
            ? file(adr([['language.forge', 'de']]), 64 * 1024 + 1)
            : path === 'CONTRIBUTING.md'
              ? file(ENGLISH)
              : MISSING,
      }),
    );
    assert.deepEqual(stated.data.result, { value: 'en', source: 'contributing' });
    // A decoded body above the cap with an understated size is refused as well.
    const understated = await run(
      forge,
      'repository-forge-language-read',
      { oid: OID },
      stub(forge, {
        content: (path) =>
          path === ADR_PATH
            ? file(`${adr([['language.forge', 'de']])}${'x'.repeat(64 * 1024)}`, 10)
            : path === 'CONTRIBUTING.md'
              ? file(ENGLISH)
              : MISSING,
      }),
    );
    assert.deepEqual(understated.data.result, { value: 'en', source: 'contributing' });
    // A response above the response bound is not parsed, and a directory is no file.
    const oversized = await run(
      forge,
      'repository-forge-language-read',
      { oid: OID },
      stub(forge, {
        content: (path) =>
          path === ADR_PATH
            ? { raw: forge.raw(' '.repeat(128 * 1024 + 1)) }
            : path === 'CONTRIBUTING.md'
              ? [{ type: 'file', name: 'x' }]
              : MISSING,
        issues: [],
      }),
    );
    assert.deepEqual(oversized.data.result, { value: null, source: null });
  });

  // Invariant: no file text, issue title or provider message leaves the helper, in a success or in
  // an error, so third-party prose never enters the orchestrator's context.
  test(label('no file text or title appears in a success or an error envelope'), async () => {
    const success = await run(
      forge,
      'repository-forge-language-read',
      { oid: OID },
      stub(forge, {
        content: (path) =>
          path === ADR_PATH ? file(`${adr([['language.forge', 'de']])}\n${SECRET}`) : MISSING,
      }),
    );
    assert.equal(success.ok, true);
    noLeak(success);
    const titles = await run(
      forge,
      'repository-forge-language-read',
      { oid: OID },
      stub(forge, { content: MISSING, issues: [{ title: `${SECRET} ${GERMAN} ${GERMAN}` }] }),
    );
    assert.equal(titles.data.result.source, 'issue-titles');
    noLeak(titles);
    for (const [operation, input, handlers] of [
      ['repository-base-read', {}, { repo: { failure: true } }],
      ['repository-paths-check', { oid: OID, paths: ['a.md'] }, { tree: { failure: true } }],
      ['repository-forge-language-read', { oid: OID }, { content: { failure: true } }],
    ]) {
      const resolved = Object.fromEntries(
        Object.entries(handlers).map(([kind]) => [kind, { raw: forge.failure() }]),
      );
      const envelope = await run(forge, operation, input, stub(forge, resolved));
      assert.equal(envelope.ok, false, operation);
      noLeak(envelope);
    }
  });

  test(
    label('the three operations report UNSUPPORTED_CAPABILITY without the capability'),
    async () => {
      const inputs = {
        'repository-base-read': {},
        'repository-paths-check': { oid: OID, paths: ['a.md'] },
        'repository-forge-language-read': { oid: OID },
      };
      const capability = {
        'repository-base-read': 'repositoryBaseRead',
        'repository-paths-check': 'repositoryPathsCheck',
        'repository-forge-language-read': 'repositoryForgeLanguageRead',
      };
      for (const [operation, input] of Object.entries(inputs)) {
        const runner = stub(forge, {});
        const envelope = await executeOperation(
          operation,
          {
            repository: forge.repository,
            probe: {
              ...forge.probe,
              capabilities: { ...CAPABILITIES, [capability[operation]]: false },
            },
            ...input,
          },
          { runner, skipProbe: true },
        );
        assert.equal(envelope.ok, false, operation);
        assert.equal(envelope.error.code, 'UNSUPPORTED_CAPABILITY', operation);
        assert.equal(envelope.error.details.capability, capability[operation]);
        assert.equal(runner.calls.length, 0, operation);
      }
    },
  );
}

// ---- provider derivation ----------------------------------------------------------------------

const TOKEN = 'ghp_SENTINELTOKEN0123456789abcdef';

function providerRunner({ gh, gt }) {
  const calls = [];
  const runner = async (plan) => {
    calls.push(plan);
    const answer = plan.executable === 'gh' ? gh : plan.executable === 'gt' ? gt : undefined;
    if (typeof answer === 'function') return answer(plan);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  runner.calls = calls;
  return runner;
}

const missingCli = () => Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });

// Invariant: the provider of a proposed host comes from local data only, and the token `gh auth
// token` prints is dropped unread: only its exit status decides, and the token appears in no
// return value.
test('resolveForeignProvider answers github.com without running any command', async () => {
  const runner = providerRunner({});
  assert.deepEqual(await resolveForeignProvider({ host: 'github.com', runner }), {
    provider: 'github',
  });
  assert.deepEqual(await resolveForeignProvider({ host: ' GitHub.COM ', runner }), {
    provider: 'github',
  });
  assert.equal(runner.calls.length, 0);
});

test('resolveForeignProvider trusts a gh credential for the host by exit status alone', async () => {
  const runner = providerRunner({
    gh: { status: 0, stdout: `${TOKEN}\n`, stderr: '' },
  });
  const result = await resolveForeignProvider({ host: 'Ghe.Example.Test', runner });
  assert.deepEqual(result, { provider: 'github' });
  assert.equal(JSON.stringify(result).includes(TOKEN), false);
  assert.deepEqual(
    runner.calls.map((call) => [call.executable, call.args]),
    [['gh', ['auth', 'token', '--hostname', 'ghe.example.test']]],
  );
});

test('resolveForeignProvider matches a gt login and exposes only its name and host', async () => {
  const account = { active: true, credential_available: true, user: 'me' };
  const runner = providerRunner({
    gh: { status: 1, stdout: TOKEN, stderr: `no token ${TOKEN}` },
    gt: {
      status: 0,
      stdout: JSON.stringify([
        { ...account, host: 'https://other.example.test' },
        {
          ...account,
          host: `https://user:hunter2@code.example.test/?token=${TOKEN}`,
          token: TOKEN,
          sshkey: 'KEY',
        },
      ]),
      stderr: '',
    },
  });
  const result = await resolveForeignProvider({ host: 'code.example.test', runner });
  assert.deepEqual(result, {
    provider: 'forgejo',
    login: 'https://code.example.test',
    gtLogins: [{ name: 'https://code.example.test', host: 'code.example.test' }],
  });
  const text = JSON.stringify(result);
  for (const secret of [TOKEN, 'hunter2', 'user:', 'KEY'])
    assert.equal(text.includes(secret), false);
  assert.deepEqual(runner.calls[1].args, [
    'auth',
    'status',
    '--json',
    'host,user,active,credential_available',
  ]);
});

test('resolveForeignProvider answers null for an unknown host or missing CLIs', async () => {
  const none = async (gh, gt, host = 'unknown.example.test') => {
    const result = await resolveForeignProvider({ host, runner: providerRunner({ gh, gt }) });
    assert.equal(result, null);
    assert.equal(JSON.stringify(result).includes(TOKEN), false);
  };
  const noToken = { status: 1, stdout: TOKEN, stderr: TOKEN };
  const logins = {
    status: 0,
    stdout: JSON.stringify([
      { active: true, credential_available: true, host: 'https://x.test', user: 'me' },
    ]),
  };
  await none(noToken, logins);
  await none(missingCli(), missingCli());
  await none(
    { error: { code: 'ENOENT' }, status: null },
    { error: { code: 'ENOENT' }, status: null },
  );
  await none(noToken, { status: 1, stdout: TOKEN, stderr: TOKEN });
  await none(noToken, { status: 0, stdout: '{"accounts":[]}' });
  // A gt whose output is not JSON is no classification, and the output is not echoed.
  const garbled = await resolveForeignProvider({
    host: 'unknown.example.test',
    runner: providerRunner({ gh: noToken, gt: { status: 0, stdout: `not json ${TOKEN}` } }),
  }).then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  assert.equal(JSON.stringify(garbled).includes(TOKEN), false);
  assert.equal(String(garbled.error?.message ?? '').includes(TOKEN), false);
});

test('resolveForeignProvider refuses a malformed host or a missing runner before any command', async () => {
  for (const host of ['evil.test/x', 'a b', 'host?x', '', undefined, '-bad.test', 'a@b.test']) {
    const runner = providerRunner({});
    await assert.rejects(
      resolveForeignProvider({ host, runner }),
      (error) => error.code === 'INVALID_PAYLOAD',
      String(host),
    );
    assert.equal(runner.calls.length, 0, String(host));
  }
  await assert.rejects(
    resolveForeignProvider({ host: 'github.com' }),
    (error) => error.code === 'INVALID_PAYLOAD',
  );
});

// ---- language signal --------------------------------------------------------------------------

// Invariant: the signal is a deterministic majority of function words with a minimum number of
// hits, so short or mixed text, code and links decide nothing.
test('languageSignal needs enough hits and a clear majority', () => {
  assert.equal(languageSignal(GERMAN), 'de');
  assert.equal(languageSignal(ENGLISH), 'en');
  assert.equal(languageSignal(''), null);
  assert.equal(languageSignal('Thanks.'), null);
  assert.equal(languageSignal('the and is not'), null, 'four hits are too few');
  assert.equal(languageSignal(`${GERMAN} ${ENGLISH}`), null, 'a mix has no majority');
  // Code spans, fences and URLs do not count.
  assert.equal(
    languageSignal(`${'`der die das und ist`'} https://x.test/the/and/is/not/with ${ENGLISH}`),
    'en',
  );
  assert.equal(languageSignal('```\nder die das und ist nicht mit\n```'), null);
});

// ---- review follow-ups: bounds, fall-through and provider derivation hardening -----------------

for (const forge of FORGES) {
  const label = (text) => `${text} (${forge.name})`;
  const base = (metadata) => ({
    default_branch: 'main',
    owner: { login: 'Foo' },
    name: 'Bar',
    has_issues: true,
    ...metadata,
  });

  // Invariant: a default branch the forge states is checked before it addresses the head read, so
  // a malformed ref name never reaches a request.
  test(
    label('repository-base-read refuses an unusable default branch before the head read'),
    async () => {
      for (const branch of [
        '',
        'a//b',
        '../x',
        'a/./b',
        'a/',
        'a\u0000b',
        'x'.repeat(256),
        'a\ud800b',
        7,
        'a b',
        'a~b',
        'a^b',
        'a:b',
        'a?b',
        'a*b',
        'a[b',
        'a\\b',
        'a..b',
        '.hidden',
        'x/.hidden',
        'topic.lock',
        'a.',
        '@',
        'a@{1}',
        '-main',
        'HEAD',
      ]) {
        const runner = stub(forge, {
          repo: base({ default_branch: branch }),
          head: forge.head(OID),
        });
        const envelope = await run(forge, 'repository-base-read', {}, runner);
        assert.equal(envelope.error?.code, 'INVALID_PAYLOAD', JSON.stringify(branch)?.slice(0, 40));
        assert.equal(runner.calls.length, 1, JSON.stringify(branch)?.slice(0, 40));
      }
    },
  );

  // Invariant: a default branch Git accepts is read even when it carries `#` or `%`, which reach
  // the forge percent-encoded rather than as a fragment or an escape.
  test(label('repository-base-read reads a default branch containing # or %'), async () => {
    for (const [branch, encoded] of [
      ['release#2', /\/release%232$/],
      ['feat/100%', /\/feat\/100%25$/],
    ]) {
      const runner = stub(forge, { repo: base({ default_branch: branch }), head: forge.head(OID) });
      const envelope = await run(forge, 'repository-base-read', {}, runner);
      assert.equal(envelope.ok, true, JSON.stringify(envelope));
      assert.equal(envelope.data.result.defaultBranch, branch);
      assert.match(runner.calls[1].endpoint, encoded);
    }
  });

  // Invariant: well-formedness and length are checked with the other path rules, before any command.
  test(label('repository-paths-check rejects a malformed or oversized path'), async () => {
    for (const path of ['a\ud800b', '\udc00', 'a'.repeat(4097)]) {
      const runner = stub(forge, {});
      const envelope = await run(
        forge,
        'repository-paths-check',
        { oid: OID, paths: [path] },
        runner,
      );
      assert.equal(envelope.error?.code, 'INVALID_PAYLOAD');
      assert.equal(envelope.error.details.field, 'paths[0]');
      assert.equal(runner.calls.length, 0);
    }
    const longest = 'a'.repeat(4096);
    const accepted = await run(
      forge,
      'repository-paths-check',
      { oid: OID, paths: [longest] },
      stub(forge, { tree: { tree: [{ path: longest }], truncated: false } }),
    );
    assert.equal(accepted.ok, true, JSON.stringify(accepted).slice(0, 200));
    assert.equal(accepted.data.result.paths[0].exists, true);
  });

  // Invariant: the per-path fallback has one total bound; a check that outlasts it fails closed
  // instead of reporting the paths it did not read.
  test(
    label('repository-paths-check fails closed when the per-path reads outlast their bound'),
    async () => {
      let now = 0;
      const runner = stub(forge, {
        tree: { tree: [], truncated: true },
        content: () => {
          now += 61_000;
          return file('x');
        },
      });
      const envelope = await executeOperation(
        'repository-paths-check',
        { repository: forge.repository, probe: forge.probe, oid: OID, paths: ['a', 'b', 'c'] },
        { runner, skipProbe: true, clock: () => now },
      );
      assert.equal(envelope.ok, false);
      assert.equal(envelope.error.code, 'COMMAND_FAILED');
      assert.equal(envelope.error.retryable, true);
      assert.equal(envelope.error.details.checked, 2);
      assert.equal(runner.calls.length, 3);
      // Each per-path read is bounded by what remains of the 120-second total.
      assert.deepEqual(
        runner.calls.slice(1).map((call) => call.plan.timeoutMs),
        [60_000, 59_000],
      );
      // A read the remaining bound cuts off fails as the exceeded total, not as a generic failure.
      let clock = 0;
      const cut = stub(forge, {
        tree: { tree: [], truncated: true },
        content: () => {
          clock += 130_000;
          return {
            raw: { status: null, signal: 'SIGTERM', stdout: '', stderr: '', timedOut: true },
          };
        },
      });
      const cutEnvelope = await executeOperation(
        'repository-paths-check',
        { repository: forge.repository, probe: forge.probe, oid: OID, paths: ['a', 'b'] },
        { runner: cut, skipProbe: true, clock: () => clock },
      );
      assert.equal(cutEnvelope.error.code, 'COMMAND_FAILED');
      assert.match(cutEnvelope.error.message, /exceeded their total bound/);
      assert.equal(cutEnvelope.error.details.checked, 0);
    },
  );

  // Invariant: an invalid `language.forge` row does not end the ADR source; a valid
  // `language.project` row in the same record still decides, as the local resolver does.
  test(
    label(
      'repository-forge-language-read continues to language.project after an invalid forge row',
    ),
    async () => {
      const envelope = await run(
        forge,
        'repository-forge-language-read',
        { oid: OID },
        stub(forge, {
          content: (path) =>
            path === ADR_PATH
              ? file(
                  adr([
                    ['language.forge', 'fr'],
                    ['language.project', 'de'],
                  ]),
                )
              : MISSING,
        }),
      );
      assert.deepEqual(envelope.data.result, { value: 'de', source: 'adr' });
    },
  );

  // Invariant: the title source reads 30 issues, never pull requests, even where pull requests
  // outnumber issues: the forge filters them out (GitHub's issue search, Forgejo's `type=issues`).
  test(
    label('repository-forge-language-read reads issue titles where pull requests dominate'),
    async () => {
      const pulls = Array.from({ length: 100 }, (_, index) => ({
        title: `Please update the thing that is not in the build ${index}`,
        pull_request: {},
      }));
      const issues = Array.from({ length: 30 }, () => ({
        title: 'Bitte die Prüfung nicht mit dem Befehl starten',
      }));
      const calls = [];
      const runner = async (plan) => {
        const endpoint = forge.name === 'github' ? plan.args.at(-1) : plan.args[1];
        calls.push({ plan, endpoint });
        if (/\/contents\//.test(endpoint)) return forge.missing();
        const query = new URLSearchParams(endpoint.split('?')[1]);
        if (forge.name === 'github') {
          assert.match(endpoint, /^search\/issues\?/);
          assert.equal(query.get('q'), 'repo:Foo/Bar is:issue');
          assert.equal(query.get('per_page'), '30');
          assert.equal(query.get('sort'), 'created');
          assert.equal(query.get('order'), 'desc');
          // Search results may still carry pull-request items; the core drops them before it
          // keeps 30 titles.
          return forge.respond({
            total_count: 50,
            incomplete_results: false,
            items: [...pulls.slice(0, 20), ...issues],
          });
        }
        assert.equal(query.get('type'), 'issues');
        assert.equal(query.get('limit'), '30');
        return forge.respond(issues);
      };
      const envelope = await run(forge, 'repository-forge-language-read', { oid: OID }, runner);
      assert.equal(envelope.ok, true, JSON.stringify(envelope));
      assert.deepEqual(envelope.data.result, { value: 'de', source: 'issue-titles' });
      noLeak(envelope, 'Prüfung');
    },
  );
}

test('repository-base-read treats a Forgejo external tracker as disabled issues', async () => {
  const forge = FORGES.find((entry) => entry.name === 'forgejo');
  const runner = stub(forge, {
    repo: {
      default_branch: 'main',
      owner: { login: 'Foo' },
      name: 'Bar',
      has_issues: true,
      external_tracker: { external_tracker_url: 'https://tracker.example.test' },
    },
    head: forge.head(OID),
  });
  const envelope = await run(forge, 'repository-base-read', {}, runner);
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  assert.equal(envelope.data.result.issuesEnabled, false);
});

// Invariant: every read of a GitHub Enterprise target names its host, so no request reaches
// github.com for a repository that lives elsewhere.
test('the repository reads address a GitHub Enterprise host with --hostname', async () => {
  const forge = {
    ...FORGES.find((entry) => entry.name === 'github'),
    repository: { host: 'ghe.example.test', owner: 'Foo', repository: 'Bar', provider: 'github' },
  };
  const runner = stub(forge, {
    repo: { default_branch: 'main', owner: { login: 'Foo' }, name: 'Bar', has_issues: true },
    head: forge.head(OID),
    tree: { tree: [], truncated: true },
    content: () => MISSING,
    issues: { items: [] },
  });
  assert.equal((await run(forge, 'repository-base-read', {}, runner)).ok, true);
  assert.equal(
    (await run(forge, 'repository-paths-check', { oid: OID, paths: ['a.md'] }, runner)).ok,
    true,
  );
  assert.equal((await run(forge, 'repository-forge-language-read', { oid: OID }, runner)).ok, true);
  assert.ok(runner.calls.length >= 7);
  for (const { plan } of runner.calls) {
    const at = plan.args.indexOf('--hostname');
    assert.notEqual(at, -1, plan.args.join(' '));
    assert.equal(plan.args[at + 1], 'ghe.example.test');
  }
});

// Invariant: an environment token makes `gh auth token` succeed for any host, so the
// classification clears every token variable and only a host gh has a configured credential for
// classifies as GitHub.
test('resolveForeignProvider ignores environment-only gh tokens', async () => {
  const TOKEN_VARIABLES = [
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'GH_ENTERPRISE_TOKEN',
    'GITHUB_ENTERPRISE_TOKEN',
  ];
  const runner = providerRunner({
    // A gh that answers from an inherited environment token unless the call clears it.
    gh: (plan) => {
      const cleared = TOKEN_VARIABLES.every(
        (name) =>
          plan.env !== undefined && Object.hasOwn(plan.env, name) && plan.env[name] === undefined,
      );
      return cleared
        ? { status: 1, stdout: '', stderr: 'no oauth token' }
        : { status: 0, stdout: TOKEN, stderr: '' };
    },
    gt: { status: 0, stdout: '[]' },
  });
  assert.equal(await resolveForeignProvider({ host: 'ghe.example.test', runner }), null);
  const gh = runner.calls.find((call) => call.executable === 'gh');
  for (const name of TOKEN_VARIABLES) assert.equal(Object.hasOwn(gh.env, name), true, name);
});

// Invariant: each local classification command is bounded, and one that times out classifies
// nothing.
test('resolveForeignProvider bounds both classification commands and treats a timeout as null', async () => {
  const timedOut = { status: null, signal: 'SIGTERM', stdout: '', stderr: '', timedOut: true };
  const runner = providerRunner({ gh: timedOut, gt: timedOut });
  assert.equal(await resolveForeignProvider({ host: 'slow.example.test', runner }), null);
  assert.deepEqual(
    runner.calls.map((call) => [call.executable, call.timeoutMs]),
    [
      ['gh', 10_000],
      ['gt', 10_000],
    ],
  );
});
