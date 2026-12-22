// @ref LLP 0007#extension-validation
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createGraphQL } from '@gqqql/runtime';
import { schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { matrix } from '../harness/property.mjs';

function issues(graph) {
  return validateSchema(graph)
    .map(issue => [issue.code, issue.coordinate])
    .sort();
}

export function schemaProperties({ api, property }) {
  const edits = matrix({
    warm: [false, true],
    imported: [false, true],
    field: ['added', 'missing', 'nullable'],
  });
  property({
    name: 'schema extension implementations',
    states: ['parent', 'implementation', 'child', 'sibling'],
    examples: edits.examples.map(edit => ({ edit, count: 1 })),
    arbitrary: fc.record({ edit: edits.arbitrary, count: fc.integer({ min: 1, max: 8 }) }),
    axes: ({ edit: { warm, imported, field }, count }) => ({
      warm,
      imported,
      field,
      count: count === 1 ? '1' : count <= 3 ? 'small' : 'wide',
    }),
    predicate({ edit: { warm, imported, field }, count }, observe) {
      const names = Array.from({ length: count }, (_, i) => 'x' + i);
      const fields = names.map(name => name + ': Int');
      if (field === 'nullable') {
        fields.push('id: ID');
        names.push('id');
      }
      const source = `type Query { item: Item } interface Node { id: ID! } type Item { ${fields.join(' ')} }`;
      const base = api.schemaFromSDL(source);
      if (warm) assert.deepEqual(issues(base), []);
      const parent = imported ? { ...base } : base;
      const first = 'extend type Item implements Node' + (field === 'added' ? ' { id: ID! }' : '');
      const second =
        field === 'missing' ? 'extend type Item { id: ID! }' : 'extend type Item { extra: String }';
      const graph = api.extendSchema(parent, first);
      const child = api.extendSchema(graph, second);
      const sibling = api.extendSchema(parent, 'extend type Item { other: Int }');
      function check(stage, schema, implementsNode, expected, names) {
        const actual = issues(schema);
        const item = schema.types.get('Item');
        const fields = [...item.fieldMap.keys()];
        observe(stage, { actual, fields });
        assert.deepEqual(actual, expected);
        assert.deepEqual(fields, names);
        for (const index of [schema.interfaceImplementations, schema.possibleTypes]) {
          const members = index.get('Node') ?? [];
          assert.equal(members.length, implementsNode ? 1 : 0);
          if (implementsNode) assert.equal(members[0], item);
        }
      }
      const persistent = field === 'nullable' ? [['implFieldCovariant', 'Item.id']] : [];
      const errors = field === 'missing' ? [['implFieldProvided', 'Item']] : persistent;
      const firstNames = field === 'added' ? [...names, 'id'] : names;
      const rebuild = (...edits) =>
        api.schemaFromSDL(parseSchemaExtension([source, ...edits].join(' ')));
      check('implementation', graph, true, errors, firstNames);
      assert.deepEqual(issues(graph), issues(rebuild(first)));
      check('child', child, true, persistent, [
        ...firstNames,
        field === 'missing' ? 'id' : 'extra',
      ]);
      assert.deepEqual(issues(child), issues(rebuild(first, second)));
      check('sibling', sibling, false, [], [...names, 'other']);
      check('parent', base, false, [], names);
    },
  });

  // @ref LLP 0017#profile-boundaries
  const enabled = createGraphQL({ features: { incrementalDelivery: true } });
  const operation = enabled.parse('{ value }');
  const targets = ['defer', 'stream'];
  property({
    name: 'schema pending directive extensions',
    states: ['pending', 'bound', 'extended', 'structural', 'original'],
    examples: [
      { order: ['defer', 'stream', 'defer'], unknown: true },
      { order: ['stream', 'defer', 'stream'], unknown: false },
      { order: ['defer'], unknown: false },
      { order: ['stream'], unknown: true },
    ],
    arbitrary: fc.record({
      order: fc.array(fc.constantFrom(...targets), { minLength: 1, maxLength: 8 }),
      unknown: fc.boolean(),
    }),
    predicate({ order, unknown }, observe) {
      const sites = unknown ? [...order, 'missing'] : order;
      const input = parseSchemaExtension(
        [
          'type Query { value: Int }',
          'directive @tag(n: Int!) repeatable on DIRECTIVE_DEFINITION',
          ...sites.map((name, i) => `extend directive @${name} @tag(n: ${i})`),
        ].join(' '),
      );
      const base = schemaFromSDL(input);
      const pending = sites.map(name => ['directiveExtensionDefined', '@' + name]).sort();
      const remaining = pending.filter(([, key]) => key === '@missing');
      const expected = targets.map(name =>
        order.flatMap((target, i) => (target === name ? [['tag', 'n', String(i)]] : [])),
      );
      const before = issues(base);
      observe('pending', before);
      assert.deepEqual(before, pending);
      function check(stage, schema, tags, errors) {
        const actual = targets.map(name =>
          schema.directives
            .get(name)
            ?.directives.map(d => [d.name, d.arguments[0]?.name, d.arguments[0]?.value.value]),
        );
        const diagnostics = issues(schema);
        observe(stage, { actual, diagnostics });
        assert.deepEqual(actual, tags);
        assert.deepEqual(diagnostics, errors);
      }
      const bound = enabled.plan(base, operation).schema;
      check('bound', bound, expected, remaining);
      assert.equal(enabled.plan(base, operation).schema, bound);
      check(
        'extended',
        enabled.extendSchema(bound, 'extend type Query { extra: Int }'),
        expected,
        remaining,
      );
      check('structural', enabled.plan({ ...base }, operation).schema, [[], []], []);
      const after = issues(base);
      observe('original', after);
      assert.deepEqual(after, pending);
      for (const name of targets) assert.equal(base.directives.has(name), false);
    },
  });

  // @ref LLP 0007#extension-validation
  property({
    name: 'schema unproven multi-directive extension',
    states: ['extended', 'validated', 'unknownDirective'],
    ...matrix({ extraCount: [2, 3], targetKind: ['type', 'directive'], unknownSecond: [false, true] }),
    draws: 0,
    predicate({ extraCount, targetKind, unknownSecond }, observe) {
      const defs = [
        'directive @d0 on OBJECT | DIRECTIVE_DEFINITION',
        'directive @d1 on OBJECT | DIRECTIVE_DEFINITION',
        'directive @d2 on OBJECT | DIRECTIVE_DEFINITION',
        'directive @custom on FIELD_DEFINITION',
        'type Query @d0 { a: Int }',
      ];
      for (let i = 1; i < extraCount; i++) {
        const dir = unknownSecond && i === 1 ? '@missingDir' : `@d${i}`;
        defs.push(
          targetKind === 'type'
            ? `extend type Query ${dir}`
            : `extend directive @custom ${dir}`,
        );
      }
      if (targetKind === 'directive') defs.push('extend directive @custom @d0');
      const base = schemaFromSDL(parseSchemaExtension(defs.join('\n')));
      const extended = api.extendSchema(base, 'extend type Query { added: String }');
      assert.equal(
        extended.types.get('Query').fields.some(f => f.name === 'added'),
        true,
      );
      observe('extended', targetKind);
      const found = issues(extended);
      if (unknownSecond) {
        assert.ok(found.length >= 1);
        observe('unknownDirective', found.length);
      } else {
        assert.deepEqual(found, []);
        observe('validated', extraCount);
      }
    },
  });
}
