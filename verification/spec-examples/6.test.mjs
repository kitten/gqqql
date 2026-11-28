import { specCases, specFixture } from './helpers.mjs';
import { runtimeExamples } from './runtime.mjs';

function check({ number, code }) {
  return runtimeExamples[number](code, specFixture);
}

specCases('6', Object.fromEntries([203, 204, 205, 206, 207, 208, 209, 210].map(number => [number, check])));
