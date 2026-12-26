// The one roster of worker rights for the tests: whether a worker edits files, and whether it may
// run commands that write. Workers have no enforced tool list, so each limit lives in the contract
// text and these rights say which text a worker needs. test/worker-capabilities.test.mjs requires
// the roster to match src/agents/ exactly; change an entry together with the worker's contract.
//
// The roster started from the former native rights: the Claude tool list and the Codex sandbox
// mode. Where the two differed, the entry follows what the worker's task needs:
// - The five reviewers had no shell in Claude but a read-only shell in Codex. They are read-only:
//   they may run commands that read, and none that writes.
// - code-documenter could edit in both, but had a shell only in Codex (workspace-write). It writes
//   documentation and keeps the wider right, so it carries the Git history ban like every writer.
// - code-validator had a shell but no edit tool in Claude, while its Codex sandbox also allowed
//   edits. It edits no files itself, but the checks it runs and the fixtures it
//   stages and restores under validation-case-order may produce files.
// - The implementers, e2e-tester and merge-conflict-resolver had the same Claude tools as the other
//   writers, but full access in Codex. That covered network and caches, not another right here.
const WRITER = Object.freeze({ editsFiles: true, runsWritingCommands: true });
const VALIDATOR = Object.freeze({ editsFiles: false, runsWritingCommands: true });
const READ_ONLY = Object.freeze({ editsFiles: false, runsWritingCommands: false });

export const WORKER_CAPABILITIES = Object.freeze({
  'acceptance-reviewer': READ_ONLY,
  'code-documenter': WRITER,
  'code-validator': VALIDATOR,
  'docs-writer': WRITER,
  'e2e-tester': WRITER,
  'frontend-reviewer': READ_ONLY,
  'generic-implementer': WRITER,
  'generic-product-implementer': WRITER,
  'generic-product-reviewer': READ_ONLY,
  'marketing-writer': WRITER,
  'merge-conflict-resolver': WRITER,
  'nodejs-implementer': WRITER,
  'nodejs-reviewer': READ_ONLY,
  'rust-implementer': WRITER,
  'rust-reviewer': READ_ONLY,
  'test-writer': WRITER,
  'ui-implementer': WRITER,
});

// The limit sentence a worker's contract must state; `null` for a worker that edits files. A
// read-only worker never says "runs no commands", because Codex reads files through the shell.
export function requiredLimitStatement({ editsFiles, runsWritingCommands }) {
  if (editsFiles) return null;
  return runsWritingCommands
    ? /Edit no files yourself; only the checks you run and the fixtures you stage and restore under `validation-case-order` may produce files\./
    : /stay read only: change no files and run no command that writes/i;
}

export const BLANKET_COMMAND_BAN = /\bruns? no commands?\b(?! that writes?\b)/i;
