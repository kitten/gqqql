// @ref LLP 0007#introspection-and-coordinates
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createBuilder, Kind } from '@gqqql/builder';
import { createGraphQL } from '@gqqql/runtime';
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

  // @ref LLP 0017#profile-boundaries
  property({
    name: 'schema construction bound imports',
    states: ['disabled', 'bound', 'mapped'],
    ...matrix({
      origin: ['config', 'introspection'],
      marked: [false, true],
      incrementalDelivery: [true, false],
    }),
    draws: 0,
    async predicate({ origin, marked, incrementalDelivery }, observe) {
      const declaration =
        'enum Shade { BLUE RED } input Pick ' +
        (marked ? '@oneOf' : '') +
        ' { blue: Int red: Int } type Query { echo(shade: Shade = BLUE): Shade }';
      const doc = api.parseSchema(declaration);
      const data =
        origin === 'introspection'
          ? materializeIntrospection(api.schemaFromSDL(doc), { oneOf: true })
          : undefined;
      const build = runtime =>
        origin === 'config'
          ? runtime.schemaFromConfig({ types: doc.definitions, roots: { query: 'Query' } })
          : runtime.schemaFromIntrospection(data);
      const off = createGraphQL({ features: { oneOf: false, incrementalDelivery } });
      if (origin === 'introspection') {
        // NOTE(@kitten): An exported definition alone requires the feature, even on an unmarked input.
        assert.throws(() => build(off), /@oneOf.*disabled/);
        data.__schema.directives = data.__schema.directives.filter(d => d.name !== 'oneOf');
      }
      if (marked) assert.throws(() => build(off), /@oneOf.*disabled/);
      else assert.deepEqual(off.validateSchema(build(off)), []);
      observe('disabled', marked);
      const runtime = createGraphQL({ features: { oneOf: true, incrementalDelivery } });
      const graph = build(runtime);
      assert.equal(graph.types.get('Pick').isOneOf, marked);
      assert.equal(graph.directives.has('stream'), incrementalDelivery);
      assert.deepEqual(runtime.validateSchema(graph), []);
      assert.throws(() => off.validateSchema(graph), /different feature profile/);
      const document = runtime.parse('{ a: echo b: echo(shade: RED) }');
      const foreign = { ...graph };
      const imported = runtime.plan(foreign, document).schema;
      observe('bound', imported.roots.query);
      assert.notEqual(imported, foreign);
      assert.notEqual(imported, runtime.plan(foreign, document).schema);
      assert.equal(imported.roots.query, 'Query');
      const values = new Map([['BLUE', 'internal']]);
      const enumValues = runtime.compileEnumValues(imported, new Map([['Shade', values]]));
      values.clear();
      const seen = [];
      const result = await runtime.execute({
        schema: imported,
        document,
        enumValues,
        plainResolvers: {
          'Query.echo': (_, { shade }) => {
            seen.push(shade);
            return shade;
          },
        },
      });
      observe('mapped', seen);
      assert.deepEqual(seen, ['internal', 'RED']);
      assert.deepEqual({ ...result.data }, { a: 'BLUE', b: 'RED' });
    },
  });

  // @ref LLP 0019#builder-composition-and-native-bundle
  property({
    name: 'schema construction declared ancestors',
    states: ['complete', 'missing', 'cycle'],
    examples: [
      { width: 3, reverse: false },
      { width: 6, reverse: true },
    ],
    arbitrary: fc.record({ width: fc.integer({ min: 3, max: 9 }), reverse: fc.boolean() }),
    draws: 8,
    predicate({ width, reverse }, observe) {
      const t = createBuilder();
      const query = t.object(t.objectRef()('Query'), { fields: f => ({ ready: f.boolean() }) });
      const refs = Array.from({ length: width }, (_, i) => t.interfaceRef()('I' + i));
      const fields = f => ({ value: f.int() });
      const define = (ref, interfaces) =>
        t.interface(ref, { interfaces, fields, resolveType: () => 'Item' });
      const chain = refs.map((ref, i) => define(ref, refs.slice(0, i)));
      const extra = t.interfaceRef()('Other');
      const other = define(extra, []);
      const build = interfaces => {
        const item = t.object(t.objectRef()('Item'), { interfaces, fields });
        return t.schema({ query, types: [item, ...chain, other] }).schema;
      };
      const graph = build(reverse ? [...refs].reverse() : refs);
      observe('complete', width);
      for (let i = 0; i < width; i++)
        assert.deepEqual(names(possibleTypes(graph, 'I' + i)), ['Item']);
      const missing = reverse ? width - 2 : 0;
      observe('missing', missing);
      const partial = refs.filter((_, i) => i !== missing);
      const reason = new RegExp('Item must also implement I' + missing + '\\.');
      assert.throws(() => build(partial), reason);
      assert.throws(() => build([...partial, extra]), reason);
      const cycle = refs.map((ref, i) => define(ref, [refs[(i + 1) % width]]));
      observe('cycle', width);
      assert.throws(
        () => t.schema({ query, types: cycle }),
        /Interface inheritance contains a cycle/,
      );
    },
  });

  property({
    name: 'schema construction root and member requirements',
    states: ['distinct', 'populated'],
    ...matrix({ kind: ['object', 'interface', 'input', 'union'] }),
    draws: 0,
    predicate({ kind }, observe) {
      const t = createBuilder();
      const query = t.object(t.objectRef()('Query'), { fields: f => ({ ready: f.boolean() }) });
      observe('distinct', kind);
      assert.throws(
        () => t.schema({ query, mutation: query, types: [] }),
        /root operation types must be different/,
      );
      const ref = t[kind + 'Ref']()('Empty');
      const empty = t[kind](ref, kind === 'union' ? { types: [] } : { fields: () => ({}) });
      observe('populated', kind);
      assert.throws(
        () => t.schema({ query, types: [empty] }),
        kind === 'union'
          ? /Empty must define at least one union member/
          : /Empty must define at least one field/,
      );
    },
  });

  const mismatches = {
    missing: /Item\.value must implement Node\.value/,
    result: /must return an interface subtype/,
    argument: /must preserve its interface argument type/,
    required: /must be optional/,
    deprecated: /must preserve interface deprecation/,
  };
  property({
    name: 'schema construction interface obligations',
    states: ['rejected', 'subtype'],
    ...matrix({ fault: Object.keys(mismatches), required: [true, false] }),
    draws: 0,
    predicate({ fault, required }, observe) {
      const t = createBuilder();
      const query = t.object(t.objectRef()('Query'), { fields: f => ({ ready: f.boolean() }) });
      const Node = t.interfaceRef()('Node');
      const arg = t.arg({ type: t.int, nonNull: required });
      const node = t.interface(Node, {
        fields: f => ({ value: f.int({ args: { n: arg } }) }),
        resolveType: () => 'Item',
      });
      const build = change => {
        const item = t.object(t.objectRef()('Item'), {
          interfaces: [Node],
          fields: f =>
            change === 'missing'
              ? { other: f.int() }
              : {
                  value: f.field({
                    type: change === 'result' ? t.string : t.int,
                    nonNull: true,
                    args: {
                      n: change === 'argument' ? t.arg({ type: t.string }) : arg,
                      extra: t.arg({ type: t.int, nonNull: change === 'required' }),
                    },
                    deprecationReason: change === 'deprecated' ? 'removed' : undefined,
                  }),
                },
        });
        return t.schema({ query, types: [node, item] }).schema;
      };
      observe('rejected', fault);
      assert.throws(() => build(fault), mismatches[fault]);
      const graph = build(null);
      const result = print(getField(graph, graph.types.get('Item'), 'value').type);
      observe('subtype', result);
      assert.equal(result, 'Int!');
    },
  });

  property({
    name: 'schema construction recursive inputs',
    states: ['finite', 'invalid', 'coordinate'],
    ...matrix({ location: ['argument', 'field'], bad: ['1.5', '2147483648'] }),
    draws: 0,
    predicate({ location, bad }, observe) {
      const t = createBuilder();
      const Loop = t.inputRef()('Loop');
      const build = (mode, value) => {
        const number = { type: t.int, defaultLiteral: { kind: Kind.Int, value } };
        const input = t.input(Loop, {
          fields: f => ({
            next: f.field({
              type: mode === 'required' ? t.nonNull(Loop) : Loop,
              ...(mode === 'default' && { defaultLiteral: { kind: Kind.Object, fields: [] } }),
            }),
            ...(location === 'field' && { n: f.field(number) }),
          }),
        });
        const query = t.object(t.objectRef()('Query'), {
          fields: f => ({
            value: f.int({ args: location === 'argument' ? { n: t.arg(number) } : {} }),
          }),
        });
        return t.schema({ query, types: [input] }).schema;
      };
      const valid = build('nullable', '1');
      observe('finite', valid.types.has('Loop'));
      assert.deepEqual(validateSchema(valid), []);
      observe('invalid', location);
      assert.throws(() => build('required', '1'), /Loop has no finite input value/);
      assert.throws(() => build('default', '1'), /defaults contain a cycle at Loop\.next/);
      observe('coordinate', bad);
      assert.throws(
        () => build('nullable', bad),
        location === 'field'
          ? /Loop\.n: incompatible defaultLiteral/
          : /Query\.value\(n:\): incompatible defaultLiteral/,
      );
    },
  });
}
