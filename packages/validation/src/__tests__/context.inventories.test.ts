import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test, vi } from 'vitest';
import {
  singletonListVariableUsages,
  specifiedRules as rules,
  strictVariableUsages,
  validate,
} from '../index';

const schema = schemaFromSDL(
  parseSchema(`
  input Pick @oneOf { a: Int b: Int }
  input Entry { n: Int! fallback: Int! = 1 pick: Pick }
  type Query { value(n: Int!, fallback: Int! = 1, entries: [[Entry]], list: [Int]): Int }
`),
);

test('required checks use the first supplied argument independently of duplicate checks', () => {
  for (const first of ['1', 'null']) {
    const doc = parse(`{ value(n: ${first}, n: 2, n: null) @include(if: null, if: true) }`);
    const required = validate(schema, doc, { rules: [rules.requiredArguments] });
    const duplicates = validate(schema, doc, { rules: [rules.argumentUniqueness] });
    expect(required.map(error => error.coordinate)).toEqual(
      first === '1' ? ['@include(if:)'] : ['Query.value(n:)', '@include(if:)'],
    );
    expect(duplicates).toHaveLength(3);
    expect(
      validate(schema, doc, { rules: [rules.requiredArguments, rules.argumentUniqueness] }),
    ).toEqual([
      ...required.slice(0, -1),
      ...duplicates.slice(0, 2),
      required.at(-1),
      duplicates[2],
    ]);
  }
});

test('nested objects distinguish presence, null, defaults, duplicates and OneOf cardinality', () => {
  const doc = parse(
    '{ value(n: 1, entries: [{ n: null n: 2 }, [{ pick: { a: 1 a: 2 } }, { n: 1 pick: { a: null } }]]) }',
  );
  const subset = [
    rules.inputObjectRequiredFields,
    rules.inputObjectFieldUniqueness,
    rules.valuesOfCorrectType,
  ];
  const isolated = subset.map(rule => validate(schema, doc, { rules: [rule] }));
  expect(isolated[0].map(issue => issue.coordinate)).toEqual(['Entry.n']);
  expect(isolated[1].map(issue => issue.coordinate)).toEqual(['Entry.n', 'Pick.a']);
  expect(isolated[2].map(issue => issue.coordinate)).toEqual([
    'Entry.n',
    'Query.value(entries:)',
    'Entry.pick',
    'Entry.pick',
  ]);
  expect(validate(schema, doc, { rules: subset })).toHaveLength(isolated.flat().length);
});

test('variable diagnostics preserve repeated rules, modes and order across shared fragments', () => {
  const doc = parse(`
    query A($n: Int = 1, $unused: Int) { ...F }
    query B($n: String) { ...F }
    fragment F on Query { value(n: $n, list: $n) other: value(n: $missing, list: $missing) }
  `);
  const subset = [
    strictVariableUsages,
    rules.allVariablesUsed,
    rules.allVariableUsesDefined,
    singletonListVariableUsages,
    rules.allVariableUsagesAreAllowed,
    rules.allVariablesUsed,
  ];
  const isolated = subset.map(rule => validate(schema, doc, { rules: [rule] }));
  expect(isolated.map(issues => issues.length)).toEqual([4, 1, 2, 2, 3, 1]);
  const expected = isolated.flat();
  for (let maxErrors = 1; maxErrors <= expected.length; maxErrors++) {
    expect(validate(schema, doc, { rules: subset, maxErrors })).toEqual(
      expected.slice(0, maxErrors),
    );
  }
});

test('mixed, anonymous and duplicate definitions have independent diagnostics', () => {
  const document = parse('{ value(n: 1) } query A { value(n: 2) } query A { value(n: 3) }');
  const mixed = {
    ...document,
    definitions: [...parseSchema('scalar Other').definitions, ...document.definitions],
  };
  for (const rule of [
    rules.executableDefinitions,
    rules.loneAnonymousOperation,
    rules.operationNameUniqueness,
  ]) {
    expect(validate(schema, mixed, { rules: [rule] })).toHaveLength(1);
  }
});

test('variable-free shared fragments need no per-operation lookups to find unused definitions', () => {
  const document = parse(`
    query A($one: Int) { ...First ...Second }
    query B($two: Int) { ...First ...Second }
    fragment First on Query { ...Tail }
    fragment Second on Query { ...Tail }
    fragment Tail on Query { value(n: 1) }
  `);
  let lookup: ReturnType<typeof vi.spyOn> | undefined;
  const errors = validate(schema, document, {
    rules: [
      context => {
        lookup = vi.spyOn(context.fragments, 'get');
        return {};
      },
      rules.allVariableUsesDefined,
      rules.allVariablesUsed,
      rules.allVariableUsagesAreAllowed,
    ],
  });
  expect(errors.map(error => error.message)).toEqual([
    'Variable $one is not used by this operation.',
    'Variable $two is not used by this operation.',
  ]);
  expect(lookup).not.toHaveBeenCalled();
});

test('checks repeated fragment positions once per operation across multiple spread roots', () => {
  const queries = Array.from(
    { length: 24 },
    (_, i) => 'query Q' + i + '($a: Int, $b: Int) { ...A ...B }',
  );
  const doc = parse(`
    ${queries.join('\n')}
    fragment A on Query { value(n: 1, list: [${'$a $b '.repeat(64)}]) }
    fragment B on Query { other: value(n: 2) }
  `);
  let reads = 0;
  for (const definition of doc.definitions)
    for (const variable of definition.variables) {
      const type = variable.type;
      Object.defineProperty(variable, 'type', { get: () => (reads++, type) });
    }
  expect(validate(schema, doc)).toEqual([]);
  expect(reads).toBeLessThan(queries.length * 20);
});

test('reports incompatible shared positions in authored order including repeats', () => {
  const doc = parse(`
    query Good($a: Int, $b: Int) { ...F }
    query Bad($a: String, $b: String) { ...F }
    fragment F on Query { value(n: 1, list: [$a $b $a $b]) }
  `);
  const ruleset = [rules.allVariableUsagesAreAllowed];
  const issues = validate(schema, doc, { rules: ruleset });
  expect(issues.map(issue => issue.message.split(' ')[1])).toEqual(['$a', '$b', '$a', '$b']);
  expect(validate(schema, doc, { rules: ruleset, maxErrors: 3 })).toEqual(issues.slice(0, 3));
});
