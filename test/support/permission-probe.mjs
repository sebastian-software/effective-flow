// Shared test support: whether this process is bound by permission bits, probed once instead of
// inferred from its uid. Root with CAP_DAC_OVERRIDE ignores them; root without capabilities, as in a
// container with every capability dropped, honors them like any other user. Each export is a `skip`
// value: `false` where the bits bind, otherwise the reason. This module declares no test.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Only EACCES proves that the bits bind; any other failure is a broken probe and must surface.
function denied(operation) {
  try {
    operation();
    return false;
  } catch (error) {
    if (error.code === 'EACCES') return true;
    throw error;
  }
}

function probe() {
  const root = mkdtempSync(join(tmpdir(), 'effective-flow-permission-probe-'));
  const readOnly = join(root, 'read-only');
  const unlistable = join(root, 'unlistable');
  const unreadable = join(root, 'unreadable');
  try {
    mkdirSync(readOnly);
    chmodSync(readOnly, 0o500);
    mkdirSync(unlistable);
    chmodSync(unlistable, 0o111);
    writeFileSync(unreadable, '');
    chmodSync(unreadable, 0o000);
    return {
      write: denied(() => writeFileSync(join(readOnly, 'file'), '')),
      read: denied(() => readdirSync(unlistable)) && denied(() => readFileSync(unreadable)),
    };
  } finally {
    chmodSync(readOnly, 0o700);
    chmodSync(unlistable, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
}

const enforced = probe();

// For a test that needs a write into a read-only directory to fail.
export const SKIP_UNLESS_WRITE_DENIED = enforced.write
  ? false
  : 'this process can write into a read-only directory';

// For a test that needs reading a locked file or listing a locked directory to fail.
export const SKIP_UNLESS_READ_DENIED = enforced.read
  ? false
  : 'this process can read paths without read permission';
