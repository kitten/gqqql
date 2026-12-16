// @ref LLP 0007#schema-model
import { expect, test } from 'vitest';
import { schemaFromSDL, hasPossibleType, typesOverlap, validateSchema } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { parse } from '@gqqql/query-parser';
import { validate, specifiedRules } from '@gqqql/validation';
import * as shim from '@gqqql/graphql-js';

function observed(items, counter) {
  return new Proxy(items, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) counter.reads++;
      return Reflect.get(target, key, receiver);
    },
  });
}

test('conditioned subscription spreads preserve membership at the index boundary', () => {
  expect(hasPossibleType(undefined, {})).toBe(false);
  for (const size of [0, 1, 31, 32, 33, 128]) {
    for (const hit of size ? [0, size - 1, -1] : [-1]) {
      const names = Array.from({ length: size }, (_, i) => i === hit ? 'Subscription' : 'T' + i);
      const sdl = 'type Query { x:Int } type Subscription { x:Int } union U' +
        (size ? ' = ' + names.join('|') : '') + ' ' +
        names.filter(name => name !== 'Subscription').map(name => 'type ' + name + ' { x:Int }').join(' ');
      const schema = schemaFromSDL(parseSchema(sdl));
      const list = schema.possibleTypes.get('U');
      const root = schema.types.get('Subscription');
      expect(hasPossibleType(list, root)).toBe(hit >= 0);
      expect(hasPossibleType(list, { ...root })).toBe(false);
      const errors = validate(schema, parse('subscription { ...F } fragment F on U { x }'),
        { rules: [specifiedRules.singleRootField] });
      expect(errors.map(error => error.message)).toEqual(hit >= 0 ? [] : ['A subscription must select exactly one root response field.']);
      const wrapped = shim.buildSchema(sdl.replaceAll('Subscription', 'Temp').replaceAll('Query', 'Subscription').replaceAll('Temp', 'Query'));
      for (let i = 0; i < 2; i++) {
        const result = shim.executeSync({ schema: wrapped, document: shim.parse('{ ... on U { x } }'), rootValue: { x: 7 } });
        expect(result.data).toEqual(hit >= 0 ? { x: 7 } : {});
      }
    }
  }
});

test('overlap checks read wide lists linearly and keep wrapper identity local to a call', () => {
  for (const n of [0, 1, 32, 64, 128]) {
    const names = Array.from({ length: n }, (_, i) => 'T' + i);
    const all = [...names, ...names.map(name => 'O' + name)];
    const schema = schemaFromSDL(parseSchema('type Query { x:Int } union A ' +
      (n ? '= ' + names.join('|') : '') + ' union B ' +
      (n ? '= ' + names.map(name => 'O' + name).join('|') : '') + ' ' +
      all.map(k => 'type ' + k + ' { x:Int }').join(' ')));
    const wrapper = shim.wrapSchema(schema);
    for (const api of ['native', 'shim']) {
      const [a, b] = ['A', 'B'].map(name => api === 'native' ? schema.types.get(name) : wrapper.getType(name));
      const [left, right] = [a, b].map(type => [...(api === 'native' ? schema.possibleTypes.get(type.name) : wrapper.getPossibleTypes(type))]);
      const count = { reads: 0 };
      const possibleTypes = new Map([['A', observed(left, count)], ['B', observed(right, count)]]);
      const foreign = { ...schema, possibleTypes };
      const view = new shim.GraphQLSchema({});
      view.getPossibleTypes = type => possibleTypes.get(type.name);
      const overlaps = (x, y) => api === 'native' ? typesOverlap(foreign, x, y) : shim.doTypesOverlap(view, x, y);
      expect(overlaps(a, a)).toBe(true);
      expect(overlaps(a, b)).toBe(false);
      expect(count.reads).toBeLessThanOrEqual(3 * n + 2);
      if (!n) continue;
      right[0] = { ...left[0] };
      expect(overlaps(a, b)).toBe(false);
      for (const index of [0, n - 1]) {
        right[0] = left[index];
        count.reads = 0;
        expect(overlaps(a, b)).toBe(true);
        expect(count.reads).toBeLessThanOrEqual(3 * n + 2);
      }
      if (api === 'shim') {
        view.isSubType = () => false;
        expect(overlaps(a, b)).toBe(false);
      }
    }
  }
});

test('declaration validation avoids rescanning unrelated build errors', () => {
  for (const n of [2, 32, 128]) {
    const schema = schemaFromSDL(parseSchema('type Query { x:Int } ' + 'scalar String '.repeat(n)));
    const errors = schema.buildErrors;
    let reads = 0;
    const issue = errors.find(item => item.code === 'typeNameNotBuiltin');
    expect(issue.coordinate).toBe('String');
    const descriptor = Object.getOwnPropertyDescriptor(issue, 'code');
    Object.defineProperty(issue, 'code', { get() { reads++; return descriptor.value; } });
    try {
      expect(validateSchema(schema, ['typeNameNotBuiltin'])).toEqual([issue]);
      expect(reads).toBeLessThan(10);
    } finally {
      Object.defineProperty(issue, 'code', descriptor);
    }
  }
});

test('directive extension lookup retains only the first definition for a name', () => {
  for (const n of [2, 32, 128]) {
    let reads = 0;
    const directives = Array.from({ length: n }, (_, i) => {
      const name = 'd' + i;
      const directive = new shim.GraphQLDirective({ name, locations: ['FIELD'], extensionASTNodes: [{ directives: [] }] });
      Object.defineProperty(directive, 'name', { get() { reads++; return name; } });
      return directive;
    });
    const converted = shim.toNativeSchema(new shim.GraphQLSchema({ directives }));
    expect(converted.directives.has('d0')).toBe(true);
    expect(reads).toBeLessThan(15 * n);
  }
});

test('only the first directive with a given name contributes extensions', () => {
  const reads = [];
  const make = (label, extended = true) => new shim.GraphQLDirective({
    name: 'd', locations: ['FIELD'],
    extensionASTNodes: extended ? [{ get directives() { reads.push(label); return []; } }] : [],
  });
  shim.toNativeSchema(new shim.GraphQLSchema({ directives: [make('first'), make('later')] }));
  expect(reads).toEqual(['first']);
  reads.length = 0;
  shim.toNativeSchema(new shim.GraphQLSchema({ directives: [make('first', false), make('later')] }));
  expect(reads).toEqual([]);
});
