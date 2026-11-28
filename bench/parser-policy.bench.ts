import { parse } from '@gqqql/query-parser';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { workloads } from './workloads.js';

function indexDirectives(root: object) {
  const index = new WeakMap<object, ReadonlyMap<string, readonly object[]>>();
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'directives' && Array.isArray(value) && value.length) {
        const directives = new Map<string, object[]>();
        for (const directive of value) {
          const previous = directives.get(directive.name);
          if (previous) previous.push(directive);
          else directives.set(directive.name, [directive]);
        }
        index.set(node, directives);
      }
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child === 'object') pending.push(child);
      } else if (value && typeof value === 'object') {
        pending.push(value);
      }
    }
  }
  return index;
}

const source = workloads[0].source;
const expected = parse(source);
expect(expected.definitions).toHaveLength(3);
expect(indexDirectives(expected).get(expected.definitions[2])).toBeUndefined();

describe('parse-time derived work', () => {
  bench('parse only', () => { parse(source); }, matrixOptions);
  bench('parse and index directives', () => { indexDirectives(parse(source)); }, matrixOptions);
  bench('parse and index line starts', () => {
    const lines = [0];
    const terminator = /\r\n|[\r\n]/g;
    for (let match = terminator.exec(source); match; match = terminator.exec(source)) lines.push(terminator.lastIndex);
    parse(source);
  }, matrixOptions);
});
