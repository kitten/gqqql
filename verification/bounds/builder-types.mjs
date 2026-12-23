// @ref LLP 0019#builder-composition-and-native-bundle
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createBuilder, printSDL } from '@gqqql/builder';
import { saveSDL } from '@gqqql/builder/dev';
import { execute, subscribe } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';
import { matrix } from '../harness/property.mjs';

export function builderTypeProperties({ property }) {
  // @ref LLP 0019#inputs-and-defaults
  const inputs = matrix({
    oneOf: [false, true],
    nonNull: [false, true],
    hasDefault: [false, true],
    deprecated: [false, true],
  });
  property({
    name: 'builder input constraints',
    states: ['required', 'choice', 'constructed', 'argument'],
    examples: inputs.examples.map(row => [row, 0]),
    arbitrary: fc.tuple(inputs.arbitrary, fc.integer({ min: -100, max: 100 })),
    draws: 16,
    predicate([{ oneOf, nonNull, hasDefault, deprecated }, n], observe) {
      const t = createBuilder();
      const options = {
        nonNull,
        ...(hasDefault && { default: n }),
        ...(deprecated && { deprecationReason: 'old' }),
      };
      const Input = t.inputRef()('Input');
      const input = () => t.input(Input, { oneOf, fields: f => ({ x: f.int(options) }) });
      const field = () =>
        t.object(t.objectRef()('Query'), {
          fields: f => ({ x: f.int({ args: { x: t.arg({ type: t.int, ...options }) } }) }),
        });
      if (deprecated && nonNull && !hasDefault) {
        observe('required', true);
        assert.throws(input, /Input.x: required inputs cannot be deprecated/);
        assert.throws(field, /Argument x: required inputs cannot be deprecated/);
        return;
      }
      const query = field();
      observe('argument', nonNull);
      if (oneOf && (nonNull || hasDefault)) {
        observe('choice', nonNull);
        assert.throws(input, /OneOf fields must be nullable without defaults/);
        return;
      }
      const rendered = parseSchema(printSDL(t.schema({ query, types: [input()] })));
      const [object, arg] = ['Input', 'Query'].map(
        name => rendered.definitions.find(d => d.name === name).fields[0],
      );
      observe('constructed', object.name);
      assert.deepEqual(object, arg.arguments[0]);
      assert.equal(object.defaultValue?.value, hasDefault ? String(n) : undefined);
      assert.equal(object.directives.length, Number(deprecated));
    },
  });

  // @ref LLP 0019#definitions-and-root-roles
  property({
    name: 'builder repeated fragments',
    states: ['merged', 'routed', 'duplicate', 'copy'],
    examples: [2, 3, 5],
    arbitrary: fc.integer({ min: 2, max: 8 }),
    draws: 6,
    async predicate(count, observe) {
      const t = createBuilder();
      const Query = t.objectRef()('Query');
      const fields = Array.from({ length: count }, (_, i) => 'n' + i);
      const defs = fields.map((name, i) =>
        t.object(Query, { fields: f => ({ [name]: f.int({ resolve: () => i }) }) }),
      );
      const args = { query: defs[0], types: defs.slice(1) };
      const bundle = t.schema(args);
      const result = await execute({ ...bundle, document: parse('{ ' + fields.join(' ') + ' }') });
      observe('merged', Object.keys(result.data));
      assert.deepEqual(Object.keys(result.data), fields);
      observe('routed', Object.values(result.data));
      assert.deepEqual(
        Object.values(result.data),
        fields.map((_, i) => i),
      );
      const Input = t.inputRef()('Input');
      const parts = fields.map(name => t.input(Input, { fields: f => ({ [name]: f.int() }) }));
      observe('duplicate', parts.length);
      assert.throws(
        () => t.schema({ ...args, types: [...args.types, ...parts] }),
        /Duplicate input definition/,
      );
      const name = fields[count - 1];
      observe('copy', name);
      assert.throws(
        () => t.input(Input, { fields: f => ({ [name]: { ...f.int() } }) }),
        /original input field/,
      );
      assert.throws(
        () => t.object(Query, { fields: f => ({ [name]: { ...f.int() } }) }),
        /original output field/,
      );
      assert.throws(
        () =>
          t.object(Query, {
            fields: f => ({ x: f.int({ args: { [name]: { ...t.arg({ type: t.int }) } } }) }),
          }),
        /original input field/,
      );
    },
  });

  // @ref LLP 0019#development-sdl-saving
  const completions = ['sync', 'promise', 'thenable', 'throw', 'reject'];
  property({
    name: 'builder writer',
    states: ['schema', 'return', 'failure', 'writes'],
    examples: completions.map((mode, i) => ({ mode, path: 'schema.graphql', i })),
    arbitrary: fc.record({
      mode: fc.constantFrom(...completions),
      path: fc.string({ maxLength: 24 }),
      i: fc.nat(500),
    }),
    async predicate({ mode, path, i }, observe) {
      const t = createBuilder();
      const Color = t.enumRef()('Color');
      const color = t.enum(Color, {
        values: ['RED', { name: 'BLUE', description: 'Cool', deprecationReason: 'Use RED' }],
      });
      const Filter = t.inputRef()('Filter');
      const filter = t.input(Filter, {
        fields: f => ({ name: f.string({ deprecationReason: 'Old' }) }),
      });
      const URL = t.scalarRef()('URL');
      const url = t.scalar(URL, {
        coerceResult: value => value,
        specifiedByURL: 'https://test.invalid/' + i,
      });
      const query = t.object(t.objectRef()('Query'), {
        fields: f => ({
          ['link' + i]: f.field({
            type: URL,
            args: {
              filter: t.arg({ type: Filter }),
              color: t.arg({ type: Color, default: 'RED' }),
            },
            resolve: () => 'ok',
          }),
        }),
      });
      const bundle = t.schema({ query, types: [color, filter, url] });
      const sdl = printSDL(bundle);
      observe('schema', i);
      const expected =
        'type Query { link' +
        i +
        '(filter: Filter, color: Color = RED): URL } ' +
        'enum Color { RED """Cool""" BLUE @deprecated(reason: "Use RED") } ' +
        'input Filter { name: String @deprecated(reason: "Old") } ' +
        'scalar URL @specifiedBy(url: "https://test.invalid/' +
        i +
        '")';
      assert.deepEqual(parseSchema(sdl), parseSchema(expected));
      const calls = [];
      const error = new Error('failed writer');
      const completion =
        mode === 'promise'
          ? Promise.resolve()
          : mode === 'thenable'
            ? {
                then(resolve) {
                  resolve();
                },
              }
            : mode === 'reject'
              ? Promise.reject(error)
              : undefined;
      completion?.catch?.(() => {});
      function write(...args) {
        calls.push(args);
        if (mode === 'throw') throw error;
        return completion;
      }
      const save = () => saveSDL(bundle, { path, write });
      if (mode === 'throw') {
        observe('failure', mode);
        assert.throws(save, reason => reason === error);
      } else {
        const result = save();
        observe('return', mode);
        assert.equal(result, completion);
        if (mode === 'reject') await assert.rejects(result, reason => reason === error);
        else await result;
      }
      observe('writes', calls.length);
      assert.deepEqual(calls, [[path, sdl]]);
    },
  });

  // @ref LLP 0019#context-bound-loader-handles-and-loadable-objects
  const kinds = ['direct', 'promised', 'rows'];
  const document = parse('{ users { id label friend { id } } labels }');
  property({
    name: 'builder loadable recall',
    states: ['registration', 'dispatch', 'completion'],
    examples: matrix({ mode: kinds, explicit: [true, false] }).examples.map(row => ({
      ...row,
      keys: [2, 1, 2],
    })),
    arbitrary: fc.record({
      mode: fc.constantFrom(...kinds),
      explicit: fc.boolean(),
      keys: fc.array(fc.nat(4), { minLength: 1, maxLength: 8 }),
    }),
    async predicate({ mode, explicit, keys }, observe) {
      const t = createBuilder();
      const context = { calls: [] };
      const loader = t.loader({
        batch(ids, ctx) {
          ctx.calls.push([...ids]);
          const rows = ids.map(id => ({ id, label: 'user' + id, friend: id }));
          if (mode === 'rows') return rows.map(row => Promise.resolve(row));
          return mode === 'promised' ? Promise.resolve(rows) : rows;
        },
      });
      const user = t.objectRef('User', loader);
      const isKey = value => typeof value === 'number';
      const base = t.loadableObject(user, {
        ...(explicit && { isKey }),
        fields: f => ({ id: f.id({ nonNull: true }) }),
      });
      const extension = t.loadableObject(base, {
        fields: f => ({ label: f.string(), friend: f.field({ type: user }) }),
      });
      const query = t.object(t.objectRef()('Query'), {
        fields: f => ({
          users: f.field({ type: [user] }),
          labels: f.field({
            type: [t.string],
            resolve: () => keys.map(key => loader.load(key, row => row.label)),
          }),
        }),
      });
      const root = { users: [{ id: keys[0], label: 'full', friend: keys[0] }, ...keys] };
      const bundle = t.schema({ query, types: [base, extension], root });
      observe('registration', context.calls.length);
      assert.deepEqual(context.calls, []);
      if (explicit) assert.equal(bundle.objectLoaders.User.isKey, isKey);
      const labels = keys.map(key => 'user' + key);
      const users = root.users.map((value, index) => {
        const id = String(index ? value : keys[0]);
        return { id, label: index ? labels[index - 1] : 'full', friend: { id } };
      });
      for (let i = 1; i <= 2; i++) {
        const result = execute({ ...bundle, context, document });
        if (mode === 'direct') assert.equal(result.then, undefined);
        const wire = JSON.parse(JSON.stringify(await result));
        observe('dispatch', context.calls);
        assert.deepEqual(context.calls, Array(i).fill([...new Set(keys)]));
        observe('completion', wire);
        assert.deepEqual(wire, { data: { users, labels } });
      }
    },
  });

  // @ref LLP 0019#subscription-fields-without-continuation-calls
  property({
    name: 'builder abstract subscriptions',
    states: ['routing', 'delivered', 'closed'],
    examples: matrix({ explicit: [true, false], count: [1, 3] }).examples,
    arbitrary: fc.record({ explicit: fc.boolean(), count: fc.integer({ min: 1, max: 6 }) }),
    async predicate({ explicit, count }, observe) {
      const t = createBuilder();
      const query = t.object(t.objectRef()('Query'), { fields: f => ({ ok: f.boolean() }) });
      const Node = t.interfaceRef()('Node');
      const node = t.interface(Node, { fields: f => ({ id: f.id() }), resolveType: () => 'Item' });
      const Item = t.objectRef()('Item');
      const item = t.object(Item, {
        interfaces: [Node],
        fields: f => ({ id: f.id({ nonNull: true }) }),
      });
      const route = () => 'Item';
      const Result = t.unionRef()('Result');
      const union = t.union(Result, { types: [Item], ...(explicit && { resolveType: route }) });
      let closed = 0;
      async function* events() {
        try {
          for (let id = 0; id < count; id++) yield { changed: { __typename: 'Item', id } };
        } finally {
          closed++;
        }
      }
      const subscription = t.subscription(t.objectRef()('Subscription'), {
        fields: f => ({ changed: f.subscription(events, { type: Result }) }),
      });
      const bundle = t.schema({ query, subscription, types: [node, item, union] });
      observe('routing', Object.keys(bundle.abstractResolvers));
      assert.equal(bundle.abstractResolvers.Result, explicit ? route : undefined);
      assert.equal(bundle.subscribeResolvers['Subscription.changed'], events);
      const stream = await subscribe({
        ...bundle,
        document: parse('subscription { changed { ...on Node { id } } }'),
      });
      const results = [];
      for await (const event of stream) results.push(JSON.parse(JSON.stringify(event)));
      observe('delivered', results);
      assert.deepEqual(
        results,
        Array.from({ length: count }, (_, id) => ({ data: { changed: { id: String(id) } } })),
      );
      observe('closed', closed);
      assert.equal(closed, 1);
    },
  });

  // @ref LLP 0019#definitions-and-root-roles
  const conflicts = [
    'none',
    'same coordinate',
    'new ref',
    'missing',
    'wrong role',
    'copied',
    'profile',
  ];
  property({
    name: 'builder declaration composition',
    states: ['rejected', 'original', 'merged', 'mutation'],
    examples: matrix({ conflict: conflicts, recalled: [true, false] }).examples.map(row => ({
      ...row,
      n: 1,
      order: [1, 0, 0],
    })),
    arbitrary: fc.record({
      conflict: fc.constantFrom(...conflicts),
      recalled: fc.boolean(),
      n: fc.nat(500),
      order: fc.array(fc.nat(1), { maxLength: 6 }),
    }),
    async predicate({ conflict, recalled, n, order }, observe) {
      const t = createBuilder();
      const User = t.objectRef()('User' + n);
      const query = t.object(t.objectRef()('Query'), {
        fields: f => ({ user: f.field({ type: User, resolve: () => ({ a: 1, b: 2 }) }) }),
      });
      const mutation = t.object(t.objectRef()('Mutation'), {
        fields: f => ({ increment: f.int({ resolve: () => n + 1 }) }),
      });
      const base = t.object(User, { fields: f => ({ a: f.int() }) });
      let built = 0;
      const extension = {
        fields(f) {
          built++;
          return { [conflict === 'same coordinate' ? 'a' : 'b']: f.int() };
        },
      };
      const assemble = () => {
        if (conflict === 'missing') return t.schema({ query, types: [] });
        if (conflict === 'wrong role') return t.subscription(base, extension);
        if (conflict === 'copied') return t.schema({ query, types: [{ ...base }] });
        if (conflict === 'profile')
          return createBuilder({ features: { oneOf: false } }).object(base, extension);
        const target = conflict === 'new ref' ? t.objectRef()('User' + n) : recalled ? base : User;
        const extra = t.object(target, extension);
        const types = [base, extra];
        return t.schema({ query, mutation, types: [...order.map(i => types[i]), base, extra] });
      };
      const rejection = {
        'same coordinate': /Duplicate field/,
        'new ref': /Conflicting refs/,
        missing: /missing from schema/,
        'wrong role': /change definition roles/,
        copied: /original builder definition/,
        profile: /feature profiles/,
      }[conflict];
      if (rejection) {
        observe('rejected', conflict);
        assert.throws(assemble, rejection);
        assert.equal(built, Number(conflict === 'same coordinate' || conflict === 'new ref'));
      } else {
        const bundle = assemble();
        observe('merged', built);
        assert.equal(built, 1);
        const result = await execute({ ...bundle, document: parse('{ user { a b } }') });
        assert.deepEqual(JSON.parse(JSON.stringify(result)), { data: { user: { a: 1, b: 2 } } });
        const write = await execute({ ...bundle, document: parse('mutation { increment }') });
        observe('mutation', write.data?.increment);
        assert.equal(write.data?.increment, n + 1);
      }
      const sdl = printSDL(t.schema({ query, types: [base] }));
      observe('original', sdl.includes('b: Int'));
      assert.equal(sdl.includes('b: Int'), false);
    },
  });

  // @ref LLP 0019#inputs-and-defaults
  const invalid = {
    empty: [() => [], /exactly one/],
    tuple: [t => [t.int, t.string], /exactly one/],
    scalar: [() => 17, /Invalid type use/],
    cycle: [
      () => {
        const list = [];
        list.push(list);
        return list;
      },
      /cycle/,
    ],
  };
  property({
    name: 'builder malformed types',
    states: ['input', 'output'],
    ...matrix({ invalidType: Object.keys(invalid), depth: [0, 1, 2, 5] }),
    predicate({ invalidType, depth }, observe) {
      const t = createBuilder();
      const [make, failure] = invalid[invalidType];
      let type = make(t);
      for (let i = 0; i < depth; i++) type = [type];
      observe('input', depth);
      assert.throws(() => t.arg({ type }), failure);
      observe('output', depth);
      assert.throws(
        () =>
          t.object(t.objectRef()('Query'), {
            fields: f => ({ bad: f.field({ type }) }),
          }),
        failure,
      );
    },
  });

  const invalidEnums = [
    [[], /non-empty/],
    [['true'], /Invalid enum value/],
    [['false'], /Invalid enum value/],
    [['null'], /Invalid enum value/],
    [['A', { name: 'A' }], /Invalid enum value/],
    [[{ name: 'A', value: 0 }], /Mapped enum/],
    [['__private'], /Invalid schema name/],
    [[''], /Invalid schema name/],
    [['2D'], /Invalid schema name/],
    [['A-B'], /Invalid schema name/],
    [[{ name: 'A', description: 42 }], /Expected a string/],
  ];
  property({
    name: 'builder enum ownership',
    states: ['invalid', 'identity'],
    examples: invalidEnums.map((_, index) => ({ index, suffix: 0 })),
    arbitrary: fc.record({ index: fc.nat(invalidEnums.length - 1), suffix: fc.nat(99) }),
    predicate({ index, suffix }, observe) {
      const t = createBuilder();
      const Color = t.enumRef()('Color' + suffix);
      const [values, reason] = invalidEnums[index];
      observe('invalid', index);
      assert.throws(() => t.enum(Color, { values }), reason);
      const valid = { values: ['RED'], description: 'Colors' };
      const color = t.enum(Color, valid);
      observe('identity', suffix);
      assert.throws(() => t.enum(color, valid), /Cannot recall enum/);
      assert.throws(() => t.enum({ ...color }, valid), /original builder definition/);
      assert.throws(() => t.enum({ ...Color }, valid), /builder ref/);
      assert.throws(() => t.enum(Color, color), /type configuration/);
    },
  });
}
