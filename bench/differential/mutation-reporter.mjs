// @ref LLP 0004#differential-mutation-coverage
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';

function assertion(error) {
  for (let current = error; current; current = current.cause) {
    if (current.name === 'AssertionError') return true;
  }
  return false;
}

export default class MutationReporter {
  onTestRunEnd(modules, unhandled) {
    const suiteErrors = [...unhandled];
    const tests = [];
    for (const module of modules) {
      suiteErrors.push(...module.errors());
      for (const suite of module.children.allSuites()) suiteErrors.push(...suite.errors());
      for (const test of module.children.allTests()) {
        const { state, errors = [] } = test.result();
        const seed = [test.fullName, ...errors.map(error => error.message)].join('\n').match(/\bseed (\d+)/i);
        tests.push({
          suite: basename(module.moduleId), test: test.fullName, state,
          assertion: errors.length > 0 && errors.every(assertion),
          ...(seed && { seed: Number(seed[1]) }),
        });
      }
    }
    writeFileSync(process.env.GQQQL_MUTATION_REPORT, JSON.stringify({ tests, suiteErrors }));
  }
}
