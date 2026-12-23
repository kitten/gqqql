// @ref LLP 0009#operation-recipes
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { getSelection, createLoader, lazy, orderResults } from '@gqqql/execution';
import { matrix } from '../harness/property.mjs';

export function viewProperties({ api, property }) {
  // @ref LLP 0009#resolver-selections
  const schema = api.schemaFromSDL(`
    type Query { hits: [Hit] }
    union Hit = A | B
    type A { id: Int child: Child left: Int }
    type B { id: Int child: Child right: Int }
    type Child { x: Int y: Int }
  `);
  const forms = matrix({ alias: [true, false], show: [false, true], promised: [false, true] });
  property({
    name: 'operation resolver views',
    states: ['dispatch', 'concrete', 'union', 'previous'],
    examples: forms.examples.map(row => [row, [true, false]]),
    arbitrary: fc.tuple(forms.arbitrary, fc.array(fc.boolean(), { minLength: 1, maxLength: 6 })),
    axes: ([{ alias, show, promised }, types]) => ({
      alias,
      show,
      promised,
      mix: types.every(Boolean) ? 'allA' : types.some(Boolean) ? 'mixed' : 'allB',
      len: types.length === 1 ? '1' : types.length <= 3 ? 'small' : 'wide',
    }),
    draws: 16,
    async predicate([{ alias, show, promised }, types], observe) {
      const second = alias ? 'other' : 'pair';
      const document = api.parse(`query Read($show:Boolean!){ hits {
        tag:__typename
        ... on A { id z:left pair:child { x } ${second}:child @include(if:$show) { y } }
        ...BFields
      } } fragment BFields on B { id z:right pair:child { y } }`);
      const requests = [];
      for (const included of [show, !show, show]) {
        const rows = types.map((a, id) => ({ a, id, left: 1, right: 2, child: { x: 3, y: 4 } }));
        const result = await api.execute({
          schema,
          document,
          variables: { show: included },
          resolvers: {
            'Query.hits': (_, args, ctx, field) => {
              requests.push([included, getSelection(field), field]);
              return rows;
            },
          },
          abstractResolvers: {
            Hit: row => (promised ? Promise.resolve(row.a ? 'A' : 'B') : row.a ? 'A' : 'B'),
          },
        });
        observe('dispatch', result.errors?.length ?? 0);
        assert.equal(result.errors, undefined);
        const expected = types.map((a, id) =>
          a
            ? {
                tag: 'A',
                id,
                z: 1,
                pair: { x: 3, ...(included && !alias && { y: 4 }) },
                ...(included && alias && { other: { y: 4 } }),
              }
            : { tag: 'B', id, z: 2, pair: { y: 4 } },
        );
        assert.deepEqual(JSON.parse(JSON.stringify(result.data.hits)), expected);
      }
      observe('previous', requests.length);
      assert.equal(requests.length, 3);
      for (const [included, view, field] of requests) {
        assert.equal(field.coordinate, 'Query.hits');
        assert.equal(field.responseKey, 'hits');
        assert.equal(field.children.sets.length, 1);
        assert.equal(field.namedReturnType.name, 'Hit');
        assert.equal(field.variables.show, included);
        assert.deepEqual(field.path(), ['hits']);
        const a = view.forType('A');
        const b = view.forType('B');
        observe('concrete', a.names());
        assert.deepEqual(a.names(), ['__typename', 'id', 'left', 'child']);
        assert.deepEqual(b.names(), ['__typename', 'id', 'right', 'child']);
        assert.deepEqual(a.at('child').names(), included ? ['x', 'y'] : ['x']);
        assert.deepEqual(b.at('child').names(), ['y']);
        assert.equal(a.has('child', 'y'), included);
        assert.deepEqual(b.forType('A').names(), []);
        assert.deepEqual(view.forType('Missing').names(), []);
        observe('union', view.names());
        assert.deepEqual(view.names(), ['__typename', 'id', 'left', 'child', 'right']);
        assert.equal(view.has('pair'), false);
        assert.equal(view.at(), view);
        assert.deepEqual(view.at('child').names(), ['x', 'y']);
        assert.deepEqual(
          [...view].map(([name]) => name),
          view.names(),
        );
        assert.equal(new Map(view).get('child'), view.at('child'));
        assert.equal(view.has('child', 'x'), true);
        assert.deepEqual(view.at('child', 'none').names(), []);
      }
    },
  });

  // @ref LLP 0009#projector-module
  const columns = api.schemaFromSDL(`
    enum State { A B }
    type Query { rows: [Row] }
    type Row { value:String id:ID state:State! states:[[State]] ok:Boolean amount:Float number:Int }
  `);
  const keys = ['value', '__typename', 'id', 'ok', 'number', 'amount', 'states'];
  const modes = ['plain', 'promise', 'method', 'invalid'];
  property({
    name: 'operation projected mappings',
    states: ['cold', 'warm', 'rows', 'paths', 'order'],
    examples: [1, 7, 8, 9, 19, 20, 21, 25].flatMap((n, i) => modes.map(mode => [n, i, mode, 3])),
    arbitrary: fc.tuple(
      fc.integer({ min: 1, max: 30 }),
      fc.nat(6),
      fc.constantFrom(...modes),
      fc.integer({ min: 1, max: 5 }),
    ),
    axes: ([width, offset, mode, count]) => ({
      band: width <= 7 ? 'narrow' : width <= 20 ? 'mid' : 'wide',
      offset,
      mode,
      count: count === 1 ? '1' : count <= 3 ? 'small' : 'multi',
    }),
    draws: 20,
    async predicate([width, offset, mode, count], observe) {
      const names = Array.from({ length: width }, (_, i) => keys[(offset + i) % keys.length]);
      const fields = names.map((key, i) => 'a' + i + ':' + key).join(' ');
      const document = api.parse('{ rows { ' + fields + ' state } }');
      for (const [pass, binding] of ['A', 'mapped', 'B', 'A'].entries()) {
        const mapped =
          binding === 'mapped'
            ? [['A', 'mapped']]
            : [
                ['A', 'B'],
                ['B', 'A'],
              ];
        const enumValues = binding === 'A' ? undefined : new Map([['State', new Map(mapped)]]);
        const rows = [];
        const expected = [];
        for (let i = 0; i < count; i++) {
          const row = {
            value: i % 2 ? 'text' : null,
            id: i,
            ok: !!i,
            number: i,
            amount: i + 0.5,
            states: [[binding, null], [], null],
            state: binding,
          };
          const wire = {
            ...row,
            __typename: 'Row',
            id: String(i),
            states: [['A', null], [], null],
            state: 'A',
          };
          const last = i === count - 1 && pass === 2;
          if (last) {
            if (mode === 'method') row.state = () => binding;
            if (mode === 'promise') row.state = Promise.resolve(binding);
            if (mode === 'invalid') row.state = 'unknown';
          }
          rows.push(row);
          const projected = Object.fromEntries(names.map((name, j) => ['a' + j, wire[name]]));
          expected.push(last && mode === 'invalid' ? null : { ...projected, state: 'A' });
        }
        const result = await api.execute({ schema: columns, document, root: { rows }, enumValues });
        observe(pass ? 'warm' : 'cold', binding);
        const paths = result.errors?.map(e => e.path) ?? [];
        observe('paths', paths);
        assert.deepEqual(
          paths,
          pass === 2 && mode === 'invalid' ? [['rows', count - 1, 'state']] : [],
        );
        const output = result.data.rows;
        observe('rows', output.length);
        assert.deepEqual(JSON.parse(JSON.stringify(output)), expected);
        observe('order', width);
        for (const [i, row] of output.entries()) {
          if (row) assert.deepEqual(Object.keys(row), Object.keys(expected[i]));
        }
      }
    },
  });

  // @ref LLP 0009#loader-scopes-and-loadable-objects
  const nodes = api.schemaFromSDL('type Query { nodes:[Node] } type Node { n:Int next:Node }');
  const routes = matrix({ mode: ['uncached', 'cached', 'bare'], promised: [false, true] });
  property({
    name: 'operation loader waves',
    states: ['keys', 'data', 'lifetime'],
    examples: routes.examples.map(route => [route, [2, 1, 2, 3]]),
    arbitrary: fc.tuple(routes.arbitrary, fc.array(fc.nat(4), { minLength: 1, maxLength: 10 })),
    axes: ([{ mode, promised }, ids]) => ({
      mode,
      promised,
      dups: new Set(ids).size < ids.length,
      len: ids.length === 1 ? '1' : ids.length <= 4 ? 'small' : 'wide',
    }),
    draws: 24,
    async predicate([{ mode, promised }, ids], observe) {
      const seen = [];
      const cache = mode === 'cached';
      const cacheKey = key => key.id;
      const batch = (keys, ctx) => {
        seen.push(keys.map(cacheKey));
        const rows = [...keys].reverse().map(({ id }) => ({ id, value: ctx + id }));
        const ordered = orderResults(keys, rows, row => row, { cacheKey });
        return promised ? Promise.resolve(ordered) : ordered;
      };
      const loader = createLoader({ cache, cacheKey, batch });
      const shared = new Map(ids.map(id => [id, { id }]));
      const document = api.parse('{ nodes { n copy:n next { n } } }');
      const root = { nodes: ids.map(id => ({ id, next: { id } })) };
      const unique = [...new Set(ids)];
      for (const context of [0, 10]) {
        seen.length = 0;
        const result = await api.execute({
          schema: nodes,
          document,
          root,
          context,
          plainResolvers: {
            'Node.n': ({ id }) =>
              mode === 'bare'
                ? lazy(batch, shared.get(id), row => row.value)
                : loader.load({ id }, row => row.value),
          },
        });
        observe('keys', seen.slice());
        assert.deepEqual(seen, cache ? [unique] : [unique, unique]);
        observe('lifetime', context);
        assert.equal(result.errors, undefined);
        const values = ids.map(id => context + id);
        observe('data', values);
        assert.deepEqual(
          JSON.parse(JSON.stringify(result.data.nodes)),
          values.map(n => ({ n, copy: n, next: { n } })),
        );
      }
    },
  });
}
