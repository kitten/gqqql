import { specCases, specFixture } from './helpers.mjs';
import { checkValidationExample } from './validation.mjs';

function check({ number, section, code, kind }) {
  checkValidationExample({ number, section, source: code, counterExample: kind === 'counterexample' }, specFixture);
}

specCases('5', Object.fromEntries(Array.from({ length: 96 }, (_, index) => [index + 107, check])));
