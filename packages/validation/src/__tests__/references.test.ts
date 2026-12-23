import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import {
  singletonListVariableUsages,
  specifiedRules,
  strictVariableUsages,
  validate,
  type ValidationRule,
} from '../index';

const schema = schemaFromSDL(parseSchema('type Query { f(l: [Int], n: Int! = 1): Int }'));

function trackFragmentLookups(match: (name: string) => boolean) {
  let count = 0;
  const rule: ValidationRule = context => {
    const fragments = context.fragments as Map<string, unknown>;
    const original = fragments.get.bind(fragments);
    fragments.get = (name: string) => {
      if (match(name)) count++;
      return original(name);
    };
    return {};
  };
  return {
    rule,
    get count() {
      return count;
    },
  };
}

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

test('bounds closure traversal work across alternating root sets and wide deduplicated root lists', () => {
  const leaves = Array.from({ length: 48 }, (_, i) => `L${i}`);
  const fragments = `
    fragment F0 on Query { ...${leaves.join(' ...')} }
    fragment F1 on Query { ...${leaves.slice().reverse().join(' ...')} }
    ${leaves.map(name => `fragment ${name} on Query { ${name}:f(n:$v) }`).join(' ')}
  `;
  function measureAlternating(operationCount: number) {
    const operations = Array.from({ length: operationCount }, (_, i) => {
      const spread =
        i % 5 === 0
          ? '...F0'
          : i % 5 === 1
            ? '...F0 ...F0'
            : i % 5 === 2
              ? '...F1'
              : i % 5 === 3
                ? '...F1 ...F0'
                : '...F0 ...F1 ...F0';
      return `query Q${i}($v: Int) { ${spread} }`;
    });
    const probe = trackFragmentLookups(name => name.startsWith('L'));
    const errors = validate(schema, parse(operations.join(' ') + fragments), {
      rules: [probe.rule, specifiedRules.allVariableUsagesAreAllowed],
    });
    expect(errors).toEqual([]);
    return probe.count;
  }
  const small = measureAlternating(15);
  const large = measureAlternating(120);
  expect(small).toBe(48 + 48 + 96 + 96);
  expect(large).toBe(small);

  const wideRoots = Array.from({ length: 12 }, (_, i) => `R${i}`);
  const wideDoc = parse(`
    query A($v: Int) { ...${wideRoots.join(' ...')} }
    query B($v: Int) { ...${[...wideRoots, 'R2', 'R9', 'R11', 'R0'].join(' ...')} }
    query C($v: Int) { ...${wideRoots.slice().reverse().join(' ...')} }
    query D($v: Int) { ...${wideRoots.join(' ...')} }
    ${wideRoots.map(name => `fragment ${name} on Query { ...Leaf${name} } fragment Leaf${name} on Query { ${name}: f(n: $v) }`).join(' ')}
  `);
  const wideProbe = trackFragmentLookups(name => name.startsWith('Leaf'));
  expect(
    validate(schema, wideDoc, {
      rules: [wideProbe.rule, specifiedRules.allVariableUsagesAreAllowed],
    }),
  ).toEqual([]);
  expect(wideProbe.count).toBe(24);
});

test('evicts closures at the 256-entry LRU boundary and refreshes recency on hits', () => {
  function runLru(extraOperations: string, failing = false) {
    const type = failing ? 'Boolean' : 'Int';
    const wrappers = Array.from(
      { length: 257 },
      (_, i) => `fragment W${i} on Query { ...Tail }`,
    ).join(' ');
    const baseOps = Array.from({ length: 256 }, (_, i) => `query Q${i}($v: ${type}) { ...W${i} }`);
    const document = parse(`
      ${baseOps.join(' ')}
      ${extraOperations}
      ${wrappers}
      fragment Tail on Query { ...Leaf }
      fragment Leaf on Query { f(n: $v) }
    `);
    const probe = trackFragmentLookups(name => name === 'Leaf');
    const errors = validate(schema, document, {
      rules: [probe.rule, specifiedRules.allVariableUsagesAreAllowed],
    });
    return { lookups: probe.count, errors };
  }

  expect(runLru('query Hit($v: Int) { ...W0 }').lookups).toBe(256);

  const evicted = runLru('query Push($v: Int) { ...W256 } query Miss($v: Int) { ...W0 }');
  expect(evicted.lookups).toBe(258);
  expect(evicted.errors).toEqual([]);

  const promotedHit = runLru(
    'query Touch($v: Int) { ...W0 } query Push($v: Int) { ...W256 } query CheckW0($v: Int) { ...W0 }',
  );
  expect(promotedHit.lookups).toBe(257);

  const evictedSecond = runLru(
    'query Touch($v: Boolean) { ...W0 } query Push($v: Boolean) { ...W256 } query CheckW0($v: Boolean) { ...W0 } query CheckW1($v: Boolean) { ...W1 }',
    true,
  );
  expect(evictedSecond.lookups).toBe(258);
  expect(evictedSecond.errors).toHaveLength(260);
});

test('evicts closures under both minClosureRuns and maxClosureRuns budgets', () => {
  function runBudget(distinctUsages: number, extraUsages: number, wrapperCount: number) {
    const usedVars = Array.from({ length: distinctUsages }, (_, i) => `$v${i}`);
    const extraVars = Array.from({ length: extraUsages }, (_, i) => `$e${i}`);
    const wrappers = Array.from(
      { length: wrapperCount },
      (_, i) => `fragment W${i} on Query { ...Big }`,
    ).join(' ');
    const ops = [
      ...Array.from({ length: wrapperCount }, (_, i) => `query Q${i}($ok: Int) { ...W${i} }`),
      'query Check0($ok: Int) { ...W0 }',
    ].join(' ');
    const extraFragment = extraVars.length
      ? `fragment Unused on Query { extra: f(l: [${extraVars.join(' ')}]) }`
      : '';
    const document = parse(`
      ${ops}
      ${wrappers}
      fragment Big on Query { ...Marker f(l: [$ok ${usedVars.join(' ')}]) }
      fragment Marker on Query { __typename }
      ${extraFragment}
    `);
    const probe = trackFragmentLookups(name => name === 'Marker');
    const errors = validate(schema, document, {
      rules: [probe.rule, specifiedRules.allVariablesUsed],
    });
    expect(errors).toEqual([]);
    return probe.count;
  }

  expect(runBudget(2000, 0, 8)).toBe(8);
  expect(runBudget(2000, 0, 9)).toBe(10);

  expect(runBudget(35_000, 5_000, 7)).toBe(7);
  expect(runBudget(35_000, 5_000, 8)).toBe(9);
});

test('preserves undefined-variable first-use order across alternating and duplicate root sets', () => {
  const document = parse(`
    query A { ...F0 ...F1 }
    query B { ...F1 ...F0 }
    query C { ...F0 ...F0 ...F1 }
    query D { ...F1 ...Unknown ...F0 }
    query E { ...F0 ...F1 }
    fragment F0 on Query { a: f(n: $x) b: f(l: [$y]) ...Leaf0 }
    fragment F1 on Query { c: f(n: $y) d: f(l: [$x]) ...Leaf1 }
    fragment Leaf0 on Query { l0: f(n: $z) }
    fragment Leaf1 on Query { l1: f(n: $w) }
  `);
  const probe = trackFragmentLookups(name => name.startsWith('Leaf'));
  const rules = [probe.rule, specifiedRules.allVariableUsesDefined];
  const expected = [
    'Variable $x is not defined by this operation.',
    'Variable $y is not defined by this operation.',
    'Variable $z is not defined by this operation.',
    'Variable $w is not defined by this operation.',
    'Variable $y is not defined by this operation.',
    'Variable $x is not defined by this operation.',
    'Variable $w is not defined by this operation.',
    'Variable $z is not defined by this operation.',
    'Variable $x is not defined by this operation.',
    'Variable $y is not defined by this operation.',
    'Variable $z is not defined by this operation.',
    'Variable $w is not defined by this operation.',
    'Variable $y is not defined by this operation.',
    'Variable $x is not defined by this operation.',
    'Variable $w is not defined by this operation.',
    'Variable $z is not defined by this operation.',
    'Variable $x is not defined by this operation.',
    'Variable $y is not defined by this operation.',
    'Variable $z is not defined by this operation.',
    'Variable $w is not defined by this operation.',
  ];
  expect(validate(schema, document, { rules }).map(error => error.message)).toEqual(expected);
  expect(probe.count).toBe(4);
  for (const maxErrors of [1, 2, 5, 11]) {
    expect(validate(schema, document, { rules, maxErrors }).map(error => error.message)).toEqual(
      expected.slice(0, maxErrors),
    );
  }
});
