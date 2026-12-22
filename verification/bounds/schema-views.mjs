// @ref LLP 0007#introspection-and-coordinates
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseSchemaCoordinate } from '@gqqql/query-parser';
import { print } from '@gqqql/printer';
import {
  createSchemaPointer,
  getField,
  inputType,
  isCompositeType,
  isInputType,
  isOutputType,
  materializeIntrospection,
  outputType,
  possibleTypes,
  printSchema,
  resolveCoordinate,
  rootType,
  schemaFromIntrospection,
  typesOverlap,
  unwrapType,
  schemaValidationRules,
  validateSchema,
} from '@gqqql/schema';
import { matrix } from '../harness/property.mjs';

const source = `
  "catalog" schema { query: Query mutation: Edit subscription: Feed }
  directive @tag(n: Int = 1) repeatable on FIELD | FIELD_DEFINITION
  scalar Link @specifiedBy(url: "https://example.org/link")
  enum Color { RED OLD @deprecated(reason: "retired") }
  input Pick @oneOf { byId: ID byColor: Color }
  input Filter { n: Int = 3 legacy: String @deprecated }
  interface Node { id: ID! }
  "record" type Item implements Node { id: ID! url: Link }
  type Other { flag: Boolean }
  union Match = Other | Item
  type Query { find(filter: Filter = {n: 3}, old: String @deprecated): [Match!]! old: Int @deprecated }
  type Edit { save(pick: Pick!): Item }
  type Feed { watch: Node }
`;
const options = [
  'descriptions',
  'specifiedByUrl',
  'directiveIsRepeatable',
  'schemaDescription',
  'inputValueDeprecation',
  'oneOf',
  'directiveDeprecation',
];
const names = rows => rows.map(row => row.name);
const find = (rows, name) => rows.find(row => row.name === name);
const ref = (kind, ofType) => ({ kind, ofType, name: null });

export function schemaViewProperties({ api, property }) {
  const schema = api.schemaFromSDL(source);
  const flags = n => Object.fromEntries(options.map((k, i) => [k, !!(n & (1 << i))]));
  property({
    name: 'schema introspection metadata',
    states: ['roots', 'members', 'metadata', 'restored'],
    examples: [0, 127, 85, 42].map(flags),
    arbitrary: fc.record(Object.fromEntries(options.map(k => [k, fc.boolean()]))),
    draws: 20,
    predicate(opts, observe) {
      const data = materializeIntrospection(schema, opts);
      const { types, directives, queryType, mutationType, subscriptionType, description } =
        data.__schema;
      const roots = names([queryType, mutationType, subscriptionType]);
      observe('roots', roots);
      assert.deepEqual(roots, ['Query', 'Edit', 'Feed']);
      assert.equal(description, opts.schemaDescription ? 'catalog' : undefined);
      const query = find(types, 'Query');
      const args = query.fields[0].args;
      observe('members', names(args));
      assert.deepEqual(names(query.fields), ['find', 'old']);
      assert.deepEqual(names(args), opts.inputValueDeprecation ? ['filter', 'old'] : ['filter']);
      assert.deepEqual(
        names(find(types, 'Filter').inputFields),
        opts.inputValueDeprecation ? ['n', 'legacy'] : ['n'],
      );
      assert.equal(args[0].defaultValue, '{n: 3}');
      assert.equal(find(types, 'Item').description, opts.descriptions ? 'record' : undefined);
      assert.deepEqual(names(find(types, 'Match').possibleTypes), ['Other', 'Item']);
      assert.deepEqual(names(find(types, 'Node').possibleTypes), ['Item']);
      const tag = find(directives, 'tag');
      observe('metadata', tag.locations);
      assert.deepEqual(tag.locations, ['FIELD', 'FIELD_DEFINITION']);
      assert.equal(tag.isRepeatable, opts.directiveIsRepeatable ? true : undefined);
      assert.equal(
        find(types, 'Link').specifiedByURL,
        opts.specifiedByUrl ? 'https://example.org/link' : undefined,
      );
      assert.equal(find(types, 'Pick').isOneOf, opts.oneOf ? true : undefined);
      assert.equal(find(types, 'Color').enumValues[1].deprecationReason, 'retired');
      const graph = schemaFromIntrospection(JSON.parse(JSON.stringify(data)));
      const result = materializeIntrospection(graph, opts).__schema;
      observe('restored', names(result.types));
      assert.deepEqual(validateSchema(graph), []);
      for (const type of types)
        if (!type.name.startsWith('__')) assert.deepEqual(find(result.types, type.name), type);
      assert.deepEqual(find(result.directives, 'tag'), tag);
      assert.equal(printSchema(api.schemaFromSDL(printSchema(graph))), printSchema(graph));
    },
  });

  const depths = [0, 1, 2, 15, 16, 30, 31, 65];
  property({
    name: 'schema introspection wrapper chains',
    states: ['shared', 'finite', 'malformed'],
    examples: depths,
    arbitrary: fc.nat(85),
    draws: 16,
    predicate(depth, observe) {
      const data = materializeIntrospection(schema);
      const [a, b] = find(data.__schema.types, 'Query').fields;
      let type = { kind: 'SCALAR', name: 'Int' };
      for (let i = 0; i < depth; i++) type = ref('LIST', ref('NON_NULL', type));
      a.type = b.type = type;
      const graph = schemaFromIntrospection(data);
      observe('shared', depth);
      const expected = '['.repeat(depth) + 'Int' + '!]'.repeat(depth);
      for (const field of rootType(graph, 'query').fields)
        assert.equal(print(field.type), expected);
      observe('finite', expected);
      const cycle = ref('LIST', type);
      cycle.ofType = ref('NON_NULL', cycle);
      for (const [bad, message] of [
        [cycle, /Cyclic/],
        [ref('LIST', null), /missing the wrapped type/],
        [ref('NON_NULL', ref('NON_NULL', type)), /Non-null/],
        [{ kind: 'OBJECT' }, /missing a named type/],
        [{ kind: 'OBJECT', name: depth % 2 ? '1id' : 'Bad-name' }, /Invalid GraphQL name/],
      ]) {
        a.type = bad;
        assert.throws(() => schemaFromIntrospection(data), message);
      }
      observe('malformed', true);
    },
  });

  const coordinates = [
    ['Item', 'type'],
    ['Query.find', 'field'],
    ['Query.find(filter:)', 'argument'],
    ['@tag', 'directive'],
    ['@tag(n:)', 'directiveArgument'],
    ['Color.RED', 'enumValue'],
    ['Filter.n', 'inputField'],
    ['Missing', null],
    ['Query.bad', null],
    ['Query.find(bad:)', null],
    ['@tag(bad:)', null],
    ['@bad', null],
    ['Filter.bad', null],
    ['Color.BAD', null],
    ['Int.x', 'coordinateContainerKind'],
    ['Filter.n(a:)', 'coordinateContainerKind'],
    ['Missing.x', 'coordinateMissingContainer'],
    ['@bad(arg:)', 'coordinateMissingContainer'],
    ['Query.absent(arg:)', 'coordinateMissingContainer'],
  ];
  property({
    name: 'schema coordinate identity',
    states: ['resolved', 'absent', 'container'],
    ...matrix({ entry: coordinates, structural: [true, false] }),
    draws: 0,
    predicate({ entry: [text, kind], structural }, observe) {
      const root = structural ? { ...schema } : schema;
      const parsed = parseSchemaCoordinate(text);
      assert.equal(print(parsed), text);
      const resolve = () => resolveCoordinate(root, parsed);
      if (kind?.startsWith('coordinate')) {
        observe('container', kind);
        assert.throws(resolve, e => e.code === kind);
        return;
      }
      const result = resolve();
      observe(kind ? 'resolved' : 'absent', result?.path ?? null);
      if (!kind) return assert.equal(result, null);
      const path = text.match(/\w+/g);
      assert.deepEqual(result.path, path);
      assert.equal(result.kind, kind);
      assert.equal(result.value.name, path.at(-1));
      if (!structural) assert.equal(resolve().value, result.value);
    },
  });

  // @ref LLP 0007#schema-pointer
  const steps = [
    'find',
    'id',
    'url',
    'unknown',
    '__typename',
    '__schema',
    '__type',
    ':Item',
    ':Miss',
    ':Int',
    ':',
    'leave',
  ];
  property({
    name: 'schema pointer traversal',
    states: ['field', 'condition', 'leave', 'overlap'],
    examples: [
      ['find', ':Item', 'id', 'leave', 'url', 'leave', 'leave', 'leave', '__schema'],
      ['unknown', ':', ':Int', ':Miss', 'leave'],
      ['__type', '__typename', 'leave'],
      ['find', '__typename', 'leave', ':Item', '__schema'],
    ],
    arbitrary: fc.array(fc.constantFrom(...steps), { maxLength: 24 }),
    predicate(actions, observe) {
      const result = {
        Query: { find: 'Match', __schema: '__Schema', __type: '__Type' },
        Item: { id: 'ID', url: 'Link' },
        __Schema: {},
        __Type: {},
        Match: {},
      };
      const pointer = createSchemaPointer(schema, 'query');
      const sibling = createSchemaPointer(schema, { typeCondition: 'Query' });
      const stack = [];
      let current = 'Query';
      for (const action of actions) {
        if (action === 'leave') {
          if (stack.length) current = stack.pop();
          assert.equal(pointer.leave()?.name, current);
          observe('leave', current ?? null);
        } else {
          stack.push(current);
          if (action.startsWith(':')) {
            const target = action.slice(1) || null;
            if (target) current = target === 'Item' ? 'Item' : undefined;
            assert.equal(pointer.selectCondition(target)?.name, current);
            observe('condition', target);
          } else {
            const parent = schema.types.get(current);
            const selected = pointer.selectField(action);
            assert.equal(selected, getField(schema, parent, action));
            current =
              action === '__typename' && result[current] ? 'String' : result[current]?.[action];
            observe('field', [action, current ?? null]);
            if (selected) {
              assert.equal(unwrapType(selected.type), current);
              assert.equal(outputType(schema, selected.type), schema.types.get(current));
            }
          }
        }
        assert.equal(pointer.current, schema.types.get(current));
        assert.equal(sibling.current.name, 'Query');
      }
      const types = schema.types;
      const field = getField(schema, sibling.current, 'find');
      assert.equal(inputType(schema, field.arguments[0].type), types.get('Filter'));
      for (const name of ['Item', 'Match', 'Other', 'Filter', 'Node', 'Int', 'Color', 'Unknown']) {
        const type = types.get(name);
        const objects = {
          Item: ['Item'],
          Other: ['Other'],
          Node: ['Item'],
          Match: ['Other', 'Item'],
        };
        assert.equal(isCompositeType(type), name in objects);
        assert.equal(isInputType(type), ['Filter', 'Int', 'Color'].includes(name));
        assert.equal(isOutputType(type), !['Filter', 'Unknown'].includes(name));
        if (!objects[name]) continue;
        assert.deepEqual(names(possibleTypes(schema, name)), objects[name]);
        for (const other in objects)
          assert.equal(
            typesOverlap(schema, type, types.get(other)),
            objects[name].some(x => objects[other].includes(x)),
          );
      }
      observe('overlap', true);
    },
  });

  // @ref LLP 0007#schema-validation
  const faults = [
    ['type Empty', 'fieldsDefined'],
    ['type Query { another: Int }', 'typeNamesUnique'],
    ['input Bad @oneOf { a: Int! b: Int = 1 }', 'oneOfFieldNullable'],
    ['input Bad { __field: Int! @deprecated x: Query y: Int = "x" }', 'inputFieldInputType'],
    ['input Bad { x: Bad! }', 'inputObjectUnbreakableCycle'],
    [
      'interface Face { f(x:Int):Int } type Bad implements Face { f(x:String,y:Int!):String }',
      'implArgInvariant',
    ],
    [
      'directive @only(n: Int!) on QUERY type Bad { f: Int @only @only }',
      'appliedDirectiveArguments',
    ],
    ['type Bad { x(a:Int,a:Int): Int x: Int }', 'argNamesUnique'],
    ['type Bad { f: Missing }', 'fieldOutputType'],
    ['type Bad { f: Int @unknown }', 'directivesDefined'],
    ['enum Bad { X X }', 'enumValuesUnique'],
    ['union Bad = Query | Query', 'unionMembersUnique'],
    ['directive @bad(n:Int= "oops") on FIELD', 'argDefaultCompatible'],
  ];
  property({
    name: 'schema rule subsets',
    states: ['violation', 'selected', 'complete'],
    examples: faults.map(([s, rule]) => ({ s, rule, extra: [] })),
    arbitrary: fc
      .record({
        edit: fc.constantFrom(...faults),
        extra: fc.array(fc.constantFrom(...schemaValidationRules), { maxLength: 12 }),
      })
      .map(({ edit: [s, rule], extra }) => ({ s, rule, extra })),
    draws: 24,
    predicate({ s, rule, extra }, observe) {
      const graph = api.schemaFromSDL('type Query { x: Int } ' + s);
      const rules = [rule, ...extra, rule];
      const subset = validateSchema(graph, rules);
      const all = validateSchema(graph);
      observe(
        'violation',
        all.map(e => e.code),
      );
      assert.ok(
        all.some(e => e.code === rule),
        rule + ' for ' + s + ' got ' + all.map(e => e.code),
      );
      observe(
        'selected',
        subset.map(e => e.code),
      );
      assert.deepEqual(
        subset,
        all.filter(e => rules.includes(e.code)),
      );
      assert.deepEqual(validateSchema(graph, []), []);
      assert.deepEqual(validateSchema(graph, [...schemaValidationRules].reverse()), all);
      observe('complete', all.length);
      assert.equal(validateSchema(graph), all);
    },
  });
}
