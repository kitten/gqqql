// @ref LLP 0021#measure-what-the-tests-can-detect
import { Session } from 'node:inspector/promises';

export async function createV8Feedback({ include = url => url.includes('/packages/') } = {}) {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.startPreciseCoverage', { callCount: false, detailed: true });

  let seen = new Set();

  async function snapshot() {
    const { result } = await session.post('Profiler.takePreciseCoverage');
    let added = 0;
    for (const script of result) {
      if (!script.url || !include(script.url)) continue;
      for (const fn of script.functions) {
        for (const range of fn.ranges) {
          if (range.count <= 0) continue;
          const key = script.url + ':' + range.startOffset + ':' + range.endOffset;
          if (!seen.has(key)) {
            seen.add(key);
            added++;
          }
        }
      }
    }
    return added;
  }

  return {
    async reset() {
      seen = new Set();
      await snapshot();
    },
    async delta() {
      const added = await snapshot();
      return { added, total: seen.size };
    },
    async close() {
      await session.post('Profiler.stopPreciseCoverage');
      session.disconnect();
    },
  };
}
