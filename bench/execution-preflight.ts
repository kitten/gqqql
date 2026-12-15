import { expect } from 'vitest';

export type Run = () => unknown;

export const matrixOptions = process.env.GQQQL_BENCH_FULL === '1'
  ? { time: 250, warmupTime: 100, iterations: 20, warmupIterations: 5 }
  : { time: 5, warmupTime: 1, iterations: 3, warmupIterations: 1 };

function thenable(value: unknown): boolean {
  return value !== null && typeof value === 'object' && 'then' in value && typeof value.then === 'function';
}

export async function preflight(name: string, run: Run, expected: unknown, asyncMode: boolean): Promise<void> {
  const expectedJson = JSON.stringify(expected);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = run();
    expect(thenable(result), name + ' settlement mode').toBe(asyncMode);
    expect(JSON.stringify(await result), name).toBe(expectedJson);
  }
}
