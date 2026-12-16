import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import {
  singletonListVariableUsages,
  specifiedRules,
  strictVariableUsages,
  validate,
} from '../index';

const schema = schemaFromSDL(parseSchema('type Query { f(l: [Int], n: Int! = 1): Int }'));

test('one incompatible use does not replay compatible positions for every operation', () => {
  const operations = Array.from({ length: 64 }, (_, i) => `query Q${i}($v:Int,$w:Boolean){...A}`);
  const document = parse(
    operations.join(' ') + ' fragment A on Query { f(l: [' + '$v '.repeat(1024) + '$w]) }',
  );
  let reads = 0;
  for (const definition of document.definitions) {
    for (const variable of definition.variables) {
      const type = variable.type;
      Object.defineProperty(variable, 'type', { get: () => (reads++, type) });
    }
  }

  const error = {
    message: 'Variable $w is not compatible with its input position.',
    coordinate: 'Query.f(l:)',
  };
  expect(validate(schema, document)).toEqual(operations.map(() => error));
  expect(reads).toBeLessThan(operations.length * 20);
  expect(validate(schema, document, { maxErrors: 20 })).toEqual(
    operations.slice(0, 20).map(() => error),
  );
});

test('merges interleaved failures with independent prefixes for each compatibility rule', () => {
  const operations = [
    'query A($a: Boolean, $b: Boolean, $c: Boolean, $d: Int) { ...F }',
    'query B($a: Int, $b: Boolean, $c: Int, $d: Int) { ...F }',
  ];
  const fragment = `fragment F on Query {
    f(l: [$a $b $c $a $c $b $a], n: $d)
    ...G
  } fragment G on Query {
    other: f(l: $d, n: $d)
    last: f(l: [$b $c $a $b $c])
  }`;
  const rules = [
    strictVariableUsages,
    singletonListVariableUsages,
    specifiedRules.allVariableUsagesAreAllowed,
  ];
  const document = parse(operations.join(' ') + fragment);
  const expected = rules.flatMap(rule =>
    operations.flatMap(operation =>
      validate(schema, parse(operation + fragment), { rules: [rule] }),
    ),
  );
  expect(validate(schema, document, { rules })).toEqual(expected);
  for (let maxErrors = 1; maxErrors <= expected.length; maxErrors++) {
    expect(validate(schema, document, { rules, maxErrors })).toEqual(expected.slice(0, maxErrors));
  }
});

test('groups equivalent variable positions across a shared fragment closure', () => {
  const operations = Array.from({ length: 48 }, (_, i) => 'query Q' + i + '($v:Int){...G}');
  const fragments = operations.map((_, i) => 'F' + i);
  const document = parse(`
    ${operations.join(' ')}
    fragment G on Query { ...${fragments.join(' ...')} }
    ${fragments.map(name => `fragment ${name} on Query { ${name}:f(n:$v) }`).join(' ')}
  `);
  let reads = 0;
  for (const {
    variables: [variable],
  } of document.definitions) {
    if (!variable) continue;
    const type = variable.type;
    Object.defineProperty(variable, 'type', { get: () => (reads++, type) });
  }
  expect(validate(schema, document)).toEqual([]);
  expect(reads).toBeLessThan(operations.length * 10);
});

test('orders repeated failing positions by each operation’s spread order', () => {
  const document = parse(`
    query Forward($v: Boolean) { ...A ...B }
    query Reverse($v: Boolean) { ...B ...A }
    fragment A on Query { f(n: $v, l: $v) }
    fragment B on Query { other: f(n: $v) }
  `);
  const rules = [specifiedRules.allVariableUsagesAreAllowed];
  const n = 'Query.f(n:)';
  const l = 'Query.f(l:)';
  expect(validate(schema, document, { rules }).map(error => error.coordinate)).toEqual([
    n,
    l,
    n,
    n,
    n,
    l,
  ]);
});

test('reuses merged fragment closures across alternating duplicate and distinct root sets', () => {
  const leafCount = 48;
  const leaves = Array.from({ length: leafCount }, (_, i) => `L${i}`);
  const operations = Array.from({ length: 64 }, (_, i) => {
    const spread =
      i % 4 === 0 ? '...F0' : i % 4 === 1 ? '...F0 ...F0' : i % 4 === 2 ? '...F1' : '...F1 ...F0';
    return `query Q${i}($v:Int){${spread}}`;
  });
  const document = parse(`
    ${operations.join(' ')}
    fragment F0 on Query { ...${leaves.join(' ...')} }
    fragment F1 on Query { ...${leaves.slice().reverse().join(' ...')} }
    ${leaves.map(name => `fragment ${name} on Query { ${name}:f(n:$v) }`).join(' ')}
  `);
  let reads = 0;
  for (const {
    variables: [variable],
  } of document.definitions) {
    if (!variable) continue;
    const type = variable.type;
    Object.defineProperty(variable, 'type', { get: () => (reads++, type) });
  }
  expect(validate(schema, document)).toEqual([]);
  expect(reads).toBeLessThan(operations.length * 10);
});

test('preserves alternating root-order diagnostics and handles cache eviction cleanly', () => {
  const operations = Array.from({ length: 8 }, (_, i) =>
    i % 2 === 0
      ? `query F${i}($v: Boolean) { ...A ...B }`
      : `query R${i}($v: Boolean) { ...B ...A }`,
  );
  const fragments = `
    fragment A on Query { f(n: $v, l: $v) }
    fragment B on Query { other: f(n: $v) }
  `;
  const rules = [specifiedRules.allVariableUsagesAreAllowed];
  const document = parse(operations.join(' ') + fragments);
  const n = 'Query.f(n:)';
  const l = 'Query.f(l:)';
  expect(validate(schema, document, { rules }).map(error => error.coordinate)).toEqual(
    operations.flatMap((_, i) => (i % 2 === 0 ? [n, l, n] : [n, n, l])),
  );

  const forwardingCount = 300;
  const forwarding = Array.from(
    { length: forwardingCount },
    (_, i) => `query Q${i}($v: Int) { ...W${i} } fragment W${i} on Query { ...Tail }`,
  );
  const evicted = parse(`${forwarding.join(' ')} fragment Tail on Query { f(n: $v) }`);
  expect(validate(schema, evicted)).toEqual([]);
});
