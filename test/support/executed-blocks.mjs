// Measures the work of a synchronous call as the number of executed blocks and function calls in
// selected modules, from V8's precise coverage. The figure depends on the input and the code only,
// never on timing or machine load.

import { Session } from 'node:inspector/promises';

// Coverage starts on import and stays on: a function first compiled while block coverage is off
// reports no block counts later, so import this module before the measured code first runs.
const session = new Session();
session.connect();
await session.post('Profiler.enable');
await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });

// Runs `run` and returns the summed counts of every coverage range of the modules whose URL ends
// with one of `suffixes`. Throws when no such module executed or a function there reports no block
// counts, so an incomplete measurement cannot pass as little work.
export async function executedBlocks(suffixes, run) {
  // Taking coverage resets the counters.
  await session.post('Profiler.takePreciseCoverage');
  run();
  const { result } = await session.post('Profiler.takePreciseCoverage');
  let total = 0;
  for (const script of result) {
    if (!suffixes.some((suffix) => script.url.endsWith(suffix))) continue;
    for (const { functionName, isBlockCoverage, ranges } of script.functions) {
      for (const range of ranges) {
        if (range.count > 0 && !isBlockCoverage) {
          throw new Error(`no block counts for "${functionName}" in ${script.url}`);
        }
        total += range.count;
      }
    }
  }
  if (total === 0) throw new Error(`no executed blocks in ${suffixes.join(', ')}`);
  return total;
}
