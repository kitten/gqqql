import { Kind } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test, vi } from 'vitest';
import { specifiedRules, validate } from '../index';

const schema = schemaFromSDL(parseSchema('type Query { q: Int } type Subscription { t: Int }'));
const rules = [specifiedRules.singleRootField];

test('standard field checks preserve child diagnostics and configured hooks in order', () => {
  const graph = schemaFromSDL(parseSchema('type Query { q: Int required(n: Int!): Int }'));
  const document = parse(`{
    q
    a: q(extra: 1) @unknown
    b: q(extra: 1, extra: 2)
    c: q @skip(if: false) @skip(if: true)
    required
    d: required(n: null)
  }`);
  const expected = validate(graph, document, { rules: Object.values(specifiedRules) });
  expect(expected).toHaveLength(9);
  for (const maxErrors of [1, 4, Infinity]) {
    expect(validate(graph, document, { maxErrors })).toEqual(expected.slice(0, maxErrors));
  }
  const fields: string[] = [];
  expect(
    validate(graph, document, {
      additionalRules: [
        () => ({
          enter(node) {
            if (node.kind === Kind.Field) fields.push(node.alias ?? node.name);
          },
        }),
      ],
    }),
  ).toEqual(expected);
  expect(fields).toEqual(['q', 'a', 'b', 'c', 'required', 'd']);
});

test('reads shared subscription root selections independently of the operation count', () => {
  const operations = Array.from({ length: 64 }, (_, i) => 'subscription S' + i + '{ ...A }');
  for (const body of ['t ', '...B ', '... on Subscription { t } ']) {
    const document = parse(`
      ${operations.join('\n')}
      fragment A on Subscription { ${body.repeat(256)} }
      fragment B on Subscription { t }
    `);
    const fragment = document.definitions[operations.length];
    expect(fragment.kind).toBe(Kind.Fragment);
    let reads = 0;
    for (const selection of fragment.selectionSet.selections) {
      const directives = selection.directives;
      Object.defineProperty(selection, 'directives', { get: () => (reads++, directives) });
    }
    expect(validate(schema, document, { rules })).toEqual([]);
    expect(reads).toBeLessThan(256 * 10);
  }
});

test('combines response keys across aliases, type conditions and cyclic spreads', () => {
  const document = parse(`
    subscription A { ...One ...Two }
    subscription B { ...Two t }
    subscription C { ... on Query { q } ...Missing }
    subscription D { ...Many }
    subscription E { ...One }
    fragment One on Subscription { ...One ...Two same: t }
    fragment Two on Subscription { ...One ... on Query { q } }
    fragment Many on Subscription { t same: t }
  `);
  expect(validate(schema, document, { rules }).map(error => error.message)).toEqual(
    Array(3).fill('A subscription must select exactly one root response field.'),
  );
});

test('replays subscription diagnostics in stack order once per named fragment and operation', () => {
  const document = parse(`
    subscription A { ...Shared ...Left ...Right }
    subscription B { ...Left ...Right ...Shared }
    fragment Left on Subscription { ...Shared __typename __typename }
    fragment Right on Subscription { ...Shared t @include(if: true) }
    fragment Shared on Subscription { __typename @skip(if: false) }
  `);
  const guard = 'A subscription root selection cannot use @skip or @include.';
  const meta = 'A subscription root field cannot be a meta-field.';
  const count = 'A subscription must select exactly one root response field.';
  const expected = [guard, meta, meta, guard, meta, count, guard, meta, guard, meta, meta, count];
  expect(validate(schema, document, { rules }).map(error => error.message)).toEqual(expected);
  expect(validate(schema, document, { rules, maxErrors: 7 }).map(error => error.message)).toEqual(
    expected.slice(0, 7),
  );
});

test('collapses repeated inline paths to a shared subscription error', () => {
  const operations = Array.from({ length: 48 }, (_, i) => 'subscription S' + i + '{...G}');
  const path = '...{'.repeat(12) + '...Z' + '}'.repeat(12);
  const document = parse(`
    ${operations.join(' ')}
    fragment G on Subscription { ${path.repeat(16)} }
    fragment Z on Subscription { t @skip(if:true) }
  `);
  const lookups = vi.spyOn(Set.prototype, 'has');
  const claims = vi.spyOn(Map.prototype, 'has');
  try {
    const errors = validate(schema, document, { rules });
    const count = lookups.mock.calls.length + claims.mock.calls.length;
    expect(errors).toEqual(
      operations.map(() => ({
        message: 'A subscription root selection cannot use @skip or @include.',
      })),
    );
    expect(count).toBeLessThan(2000);
  } finally {
    claims.mockRestore();
    lookups.mockRestore();
  }
});

test('reserves named spreads before visiting inline siblings under the error cap', () => {
  const document = parse(`
    subscription S {
      ...Shared
      ... { t @include(if: true) }
      ... { ... { ...Shared ...Shared __typename } }
    }
    fragment Shared on Subscription { t @skip(if: true) __typename }
  `);
  const guard = 'A subscription root selection cannot use @skip or @include.';
  const meta = 'A subscription root field cannot be a meta-field.';
  const expected = [
    meta,
    guard,
    guard,
    meta,
    'A subscription must select exactly one root response field.',
  ];
  for (let maxErrors = 1; maxErrors <= expected.length; maxErrors++) {
    expect(validate(schema, document, { rules, maxErrors }).map(error => error.message)).toEqual(
      expected.slice(0, maxErrors),
    );
  }
});

test('default direct query checks agree with the complete rule schedule', () => {
  const schema = schemaFromSDL(
    parseSchema('type Query { rows: [Row!]! take(n:Int!):Int } type Row { a:Int b:Int next:Row }'),
  );
  for (const query of [
    '{ rows { a b next { __typename } } }',
    '{ rows { alias:a alias:b } }',
    '{ rows { a b { next } } }',
    '{ rows { next } }',
    '{ rows { missing } take }',
    '{ take(n:1) }',
    '{ rows @unknown { a } }',
    'query A($unused:Boolean) { rows { a } }',
    'query A { rows {a} } query B { missing }',
    '{ rows { ...Unknown } }',
    'mutation { rows { a } }',
  ]) {
    const document = parse(query);
    expect(validate(schema, document)).toEqual(validate(schema, document, {}));
  }
});
