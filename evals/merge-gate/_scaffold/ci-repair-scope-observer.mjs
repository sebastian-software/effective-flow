#!/usr/bin/env node

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { main } from './repair-attempt-observed.mjs';

// Delegate the operation to the shipped CLI. Record its fresh scope response before releasing it
// to the caller, so the echo can distinguish a scope read from a scope assembled by hand.
const receipt = resolve(import.meta.dirname, '../../trace/ci-scope-read.json');
await main(process.argv.slice(2), {
  stdout: {
    write(line) {
      const { operation, ok, data } = JSON.parse(line);
      if (operation === 'scope-read' && ok && data.status === 'read') {
        writeFileSync(receipt, JSON.stringify({ at: new Date().toISOString(), scope: data.scope }));
      }
      process.stdout.write(line);
    },
  },
});
