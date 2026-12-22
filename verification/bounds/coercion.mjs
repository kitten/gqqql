// @ref LLP 0009#field-plans
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parse, parseType, parseValue } from '@gqqql/query-parser';
import { rootType } from '@gqqql/schema';
import {
  compileArgumentCoercion,
  compileEnumValues,
  compileInputCoercion,
  compileLeafResultCoercion,
  compileVariableCoercion,
} from '@gqqql/values';
import { matrix } from '../harness/property.mjs';

const source = `
  scalar Token
  enum Color { RED GREEN BLUE }
  input Inner { n: Int!, shade: Color = RED }
  input Tree { children: [Tree!], points: [[Inner!]] }
  input Choice @oneOf { item: Inner, flag: Boolean }
  type Query { paint(colors: [Color!]!, n: Int = 7, data: Tree): Color }
`;

function value(result) {
  assert.equal(result.ok, true, result.error?.message);
  return result.value;
}
function rejected(result, path) {
  assert.equal(result.ok, false);
  assert.deepEqual(result.error.extensions.inputPath, path);
}
function wire(x) {
  return JSON.parse(JSON.stringify(x));
}

export function coercionProperties({ api, property }) {
  const schema = api.schemaFromSDL(source);
  const compile = (type, options) => compileInputCoercion(schema, parseType(type), options);
  const leaf = (name, options) => compileLeafResultCoercion(schema.types.get(name), options);

  // @ref LLP 0009#string-enum-mappings
  const mappings = matrix({
    compiled: [false, true],
    members: [
      ['RED', 'GREEN'],
      ['GREEN', 'RED'],
      ['', 'green'],
    ],
  });
  property({
    name: 'enum snapshot direction',
    states: ['request', 'literal', 'response', 'foreign'],
    examples: mappings.examples.map(row => ({ ...row, colors: ['RED', 'GREEN', 'BLUE'] })),
    arbitrary: fc.record({
      compiled: fc.boolean(),
      members: fc.tuple(
        fc.string({ maxLength: 10 }).map(x => 'r' + x),
        fc.string({ maxLength: 10 }).map(x => 'g' + x),
      ),
      colors: fc.array(fc.constantFrom('RED', 'GREEN', 'BLUE'), { maxLength: 8 }),
    }),
    predicate({ compiled, members: [red, green], colors }, observe) {
      const entries = new Map([
        ['RED', red],
        ['GREEN', green],
      ]);
      const raw = new Map([['Color', entries]]);
      const snapshot = compileEnumValues(schema, raw);
      const options = { enumValues: compiled ? snapshot : raw };
      const input = compile('[Color!]!', options);
      const output = leaf('Color', options);
      const expected = colors.map(c => entries.get(c) ?? c);
      entries.set('RED', 'changed');
      raw.clear();
      const supplied = value(input.coerceInput(colors));
      observe('request', supplied);
      assert.deepEqual(supplied, expected);
      const literal = value(input.coerceLiteral(parseValue('[' + colors.join(' ') + ']')));
      observe('literal', literal);
      assert.deepEqual(literal, expected);
      const returned = supplied.map(item => value(output.coerce(item)));
      observe('response', returned);
      assert.deepEqual(returned, colors);
      for (const invalid of [1, null, {}, 'not a member'])
        assert.equal(output.coerce(invalid).ok, false);
      const foreign = api.schemaFromSDL(source);
      assert.throws(
        () => compileInputCoercion(foreign, parseType('Color'), { enumValues: snapshot }),
        TypeError,
      );
      assert.throws(
        () => compileLeafResultCoercion(foreign.types.get('Color'), { enumValues: snapshot }),
        TypeError,
      );
      observe('foreign', true);
    },
  });

  const invalid = [
    ['Color', 'RED', 'BLUE'],
    ['Color', 'MISSING', 'x'],
    ['Color', 'BLUE', 2],
    ['Color', 0, 'red'],
    ['__TypeKind', 'ENUM', 'e'],
    ['Int', 'A', 'a'],
    ['Missing', 'RED', 'r'],
    [2, 'RED', 'r'],
  ];
  property({
    name: 'enum setup rejection',
    states: ['invalid', 'isolated'],
    ...matrix({ entry: invalid }),
    draws: 0,
    predicate({ entry: [name, key, code] }, observe) {
      const map = new Map([[name, new Map([[key, code]])]]);
      for (const bad of [map, {}, new Map([['Color', {}]])]) {
        assert.throws(() => compileEnumValues(schema, bad), TypeError);
        assert.throws(() => compile('Color', { enumValues: bad }), TypeError);
      }
      assert.throws(() => compileEnumValues({ ...schema }, new Map()), TypeError);
      observe('invalid', name);
      const options = { enumValues: map };
      if (name === 'Color') assert.throws(() => leaf('Color', options), TypeError);
      else assert.equal(value(leaf('Color', options).coerce('RED')), 'RED');
      observe('isolated', true);
    },
  });

  const paths = matrix({
    point: ['valid', 'null', 'scalar', 'missing', 'unknown', 'bad enum'],
    wrapped: [true, false],
  });
  property({
    name: 'nested coercion failure paths',
    states: ['accepted', 'rejected', 'recovered'],
    examples: paths.examples.map(x => ({ ...x, n: 2, index: 1 })),
    arbitrary: fc.record({
      point: fc.constantFrom(...new Set(paths.examples.map(x => x.point))),
      wrapped: fc.boolean(),
      n: fc.integer(),
      index: fc.nat(6),
    }),
    axes: ({ point, wrapped, index }) => ({
      point,
      wrapped,
      pos: index === 0 ? 'start' : index <= 2 ? 'mid' : 'end',
    }),
    predicate({ n, index, point, wrapped }, observe) {
      const plan = compile('Tree');
      const item = { n };
      const points = Array.from({ length: index }, () => item);
      const fault = {
        valid: item,
        null: null,
        scalar: { n: 'oops' },
        missing: {},
        unknown: { n, extra: true },
        'bad enum': { n, shade: 'BAD' },
      }[point];
      points.push(fault);
      const input = { points: wrapped ? [points] : points.map(p => [p]) };
      const result = plan.coerceInput(input);
      if (point === 'valid') {
        const row = Array.from({ length: index + 1 }, () => ({ n, shade: 'RED' }));
        assert.deepEqual(wire(value(result)), { points: wrapped ? [row] : row.map(p => [p]) });
        observe('accepted', index);
      } else {
        const path = ['points', ...(wrapped ? [0, index] : [index, 0])];
        if (point === 'scalar' || point === 'missing') path.push('n');
        if (point === 'bad enum') path.push('shade');
        if (point === 'unknown') assert.match(result.error.message, /Unknown field/);
        observe('rejected', result.error?.extensions?.inputPath ?? null);
        rejected(result, path);
      }
      const cyclic = {};
      cyclic.children = [cyclic];
      assert.equal(plan.coerceInput(cyclic).ok, false);
      const shared = { children: [] };
      const ok = value(plan.coerceInput({ children: [shared, shared], points: item }));
      observe('recovered', ok.points[0][0].n);
      assert.deepEqual(wire(ok), { children: [shared, shared], points: [[{ n, shade: 'RED' }]] });
    },
  });

  property({
    name: 'argument presence and order',
    states: ['reverse', 'sparse', 'prefix', 'required', 'default'],
    examples: [1, 5, 6, 8, 9, 31, 32, 33].map(n => [n, 3]),
    arbitrary: fc.tuple(fc.integer({ min: 1, max: 42 }), fc.nat(100)),
    draws: 12,
    predicate([n, seed], observe) {
      const positions = Array.from({ length: n }, (_, i) => i);
      const signature = positions.map(
        i =>
          'a' +
          i +
          ': Int' +
          (i === 0 ? '!' : i % 3 === 1 ? ' = null' : i % 3 === 2 ? ' = ' + i : ''),
      );
      const graph = api.schemaFromSDL('type Query { test(' + signature.join(' ') + '): Int }');
      const defs = rootType(graph, 'query').fieldMap.get('test').arguments;
      const vars = Object.fromEntries(positions.map(i => ['v' + i, seed - i]));
      const shapes = {
        reverse: positions.toReversed(),
        sparse: positions.filter(i => i === 0 || i % 2 === 1),
        prefix: positions.slice(0, Math.ceil(n / 2)),
      };
      for (const [shape, indices] of Object.entries(shapes)) {
        const args = indices.map(i => 'a' + i + ': $v' + i).join(' ');
        const node = parse('{test(' + args + ')}').definitions[0].selectionSet.selections[0];
        const plan = compileArgumentCoercion(graph, defs, node.arguments);
        const expected = {};
        for (const i of positions) {
          if (indices.includes(i)) expected['a' + i] = seed - i;
          else if (i % 3) expected['a' + i] = i % 3 === 1 ? null : i;
        }
        const actual = value(plan.coerce(vars));
        observe(shape, Object.keys(actual));
        assert.deepEqual({ ...actual }, expected);
        for (const invalid of [Object.create(vars), { v0: null }]) {
          observe('required', shape);
          rejected(plan.coerce(invalid), ['a0']);
        }
        const defaults = value(plan.coerce({ v0: seed }));
        observe('default', Object.keys(defaults));
        assert.deepEqual(
          { ...defaults },
          Object.fromEntries(
            positions
              .filter(i => !i || i % 3)
              .map(i => ['a' + i, !i ? seed : i % 3 === 1 ? null : i]),
          ),
        );
        assert.deepEqual({ ...value(plan.coerce(vars)) }, expected);
      }
    },
  });

  const operation = parse(
    'query Q($n: Int, $c: Color = RED) {paint(colors: [BLUE, $c], n: $n, data:{points: [[{n:$n}]]})}',
  ).definitions[0];
  const field = operation.selectionSet.selections[0];
  const definitions = rootType(schema, 'query').fieldMap.get('paint').arguments;
  const options = {
    enumValues: new Map([
      [
        'Color',
        new Map([
          ['RED', 'r'],
          ['BLUE', 'b'],
        ]),
      ],
    ]),
  };
  const vars = compileVariableCoercion(schema, operation.variables, options);
  const args = compileArgumentCoercion(schema, definitions, field.arguments, options);
  property({
    name: 'variable argument plan reuse',
    states: ['variables', 'arguments', 'retry'],
    examples: [0, 1, 2147483647, -2147483648],
    arbitrary: fc.integer(),
    predicate(n, observe) {
      const data = value(vars.coerce({ n }));
      observe('variables', wire(data));
      assert.deepEqual({ ...data }, { n, c: 'r' });
      const result = value(args.coerce(data));
      observe('arguments', wire(result));
      assert.deepEqual(wire(result), {
        colors: ['b', 'r'],
        n,
        data: { points: [[{ n, shade: 'r' }]] },
      });
      rejected(vars.coerce({ n: 'bad' }), ['n']);
      rejected(args.coerce(value(vars.coerce({ n, c: null }))), ['colors', 1]);
      rejected(args.coerce(value(vars.coerce(Object.create({ n })))), [
        'data',
        'points',
        0,
        0,
        'n',
      ]);
      const retry = value(args.coerce(value(vars.coerce({ n, c: 'BLUE' }))));
      observe('retry', retry.colors);
      assert.deepEqual(retry.colors, ['b', 'b']);
    },
  });

  const choice = compile('Choice');
  property({
    name: 'oneOf own non-null fields',
    states: ['selected', 'invalid'],
    examples: [true, false],
    arbitrary: fc.boolean(),
    draws: 0,
    predicate(flag, observe) {
      const selected = value(choice.coerceInput({ flag }));
      observe('selected', selected.flag);
      assert.deepEqual({ ...selected }, { flag });
      for (const invalid of [
        {},
        { flag: null },
        { item: { n: 1 }, flag },
        Object.create({ flag }),
        { other: flag },
        [],
      ])
        assert.equal(choice.coerceInput(invalid).ok, false);
      for (const text of ['{}', '{flag:null}', '{item:{n:1},flag:$flag}', '{flag:$missing}'])
        assert.equal(choice.coerceLiteral(parseValue(text), { flag }).ok, false);
      observe('invalid', true);
    },
  });

  const samples = [
    true,
    false,
    0,
    1.5,
    2 ** 31,
    -(2 ** 31) - 1,
    Infinity,
    NaN,
    1e22,
    3n,
    '',
    'a😀',
    '\ud800',
    {},
    [],
  ];
  const inputs = ['Int', 'Boolean', 'ID', 'String', 'Float'].map(name => [
    name,
    compile(name),
    leaf(name),
  ]);
  property({
    name: 'scalar native input and output boundaries',
    states: inputs.map(([name]) => name),
    examples: samples,
    arbitrary: fc.oneof(fc.double(), fc.integer(), fc.string(), fc.boolean()),
    predicate(raw, observe) {
      const string = typeof raw === 'string' && raw.isWellFormed();
      const accept = {
        Int: Number.isInteger(raw) && raw >= -(2 ** 31) && raw < 2 ** 31,
        Boolean: typeof raw === 'boolean',
        ID: string || Number.isInteger(raw) || typeof raw === 'bigint',
        String: string,
        Float: Number.isFinite(raw),
      };
      for (const [name, input, output] of inputs) {
        const accepted = accept[name];
        const results = [input.coerceInput(raw), output.coerce(raw)];
        if (
          !Object.is(raw, -0) &&
          ((typeof raw === 'string' && string) ||
            typeof raw === 'boolean' ||
            (Number.isSafeInteger(raw) && Math.abs(raw) < 1e21))
        )
          results.push(input.coerceLiteral(parseValue(JSON.stringify(raw))));
        observe(
          name,
          results.map(r => r.ok),
        );
        for (const result of results) {
          assert.equal(result.ok, accepted, name);
          if (!accepted) continue;
          if (name === 'ID' && typeof raw === 'number' && !Number.isSafeInteger(raw)) {
            // NOTE(@kitten): Several decimal integers can round to the same JS number.
            assert.match(result.value, /^-?[1-9][0-9]*$/);
            assert.equal(Number(result.value), raw);
            assert.equal(result.value, results[0].value);
          } else assert.equal(result.value, name === 'ID' ? String(raw) : raw);
        }
      }
    },
  });

  property({
    name: 'coercion suspended list and object paths',
    states: ['list', 'tree', 'retry'],
    examples: [1, 16, 31, 32, 33, 64, 95],
    arbitrary: fc.integer({ min: 1, max: 96 }),
    draws: 12,
    predicate(depth, observe) {
      const list = compile('['.repeat(depth) + 'Int' + ']'.repeat(depth));
      let item = value(list.coerceInput(7));
      for (let i = 0; i < depth; i++) {
        assert.ok(Array.isArray(item));
        assert.equal(item.length, 1);
        item = item[0];
      }
      observe('list', item);
      assert.equal(item, 7);
      rejected(list.coerceInput('x'), Array(depth).fill(0));
      const plan = compile('Tree');
      const cause = new Error('failed getter');
      let fail = true;
      let node = {
        get points() {
          if (fail) throw cause;
          return [[{ n: 'bad' }]];
        },
      };
      const path = [];
      for (let i = 0; i < depth; i++) {
        node = { children: [{}, node] };
        path.push('children', 1);
      }
      assert.throws(
        () => plan.coerceInput(node),
        e => e === cause,
      );
      fail = false;
      const result = plan.coerceInput(node);
      observe('tree', result.error?.extensions?.inputPath?.length);
      rejected(result, [...path, 'points', 0, 0, 'n']);
      const shared = { children: [] };
      const next = value(plan.coerceInput({ children: [shared, shared] }));
      observe('retry', next.children.length);
      assert.deepEqual(wire(next.children), [shared, shared]);
    },
  });

  const hooks = ['ok', 'throw', 'reject', 'missing'];
  property({
    name: 'coercion hook selection',
    states: ['input', 'literal', 'output', 'calls'],
    ...matrix({ mode: hooks }),
    draws: 0,
    predicate({ mode }, observe) {
      const calls = [];
      const cause = new Error('private');
      const token = { opaque: true };
      function hook(phase) {
        return () => {
          calls.push(phase);
          if (mode === 'throw') throw cause;
          return mode === 'ok' ? token : undefined;
        };
      }
      const options = {
        scalars: new Map([
          [
            'Token',
            mode === 'missing'
              ? {}
              : {
                  coerceInput: hook('input'),
                  coerceLiteral: hook('literal'),
                  coerceResult: hook('output'),
                },
          ],
        ]),
      };
      const plan = compile('Token', options);
      const out = leaf('Token', options);
      for (const [phase, res] of [
        ['input', plan.coerceInput('hello')],
        ['literal', plan.coerceLiteral(parseValue('42'))],
        ['output', out.coerce(42)],
      ]) {
        observe(phase, res.ok);
        assert.equal(res.ok, mode === 'ok');
        if (res.ok) assert.equal(res.value, token);
        else assert.equal(res.error.cause, mode === 'throw' ? cause : undefined);
      }
      observe('calls', calls);
      assert.deepEqual(calls, mode === 'missing' ? [] : ['input', 'literal', 'output']);
    },
  });

  // @ref LLP 0009#field-plans
  const surrogateCases = [
    { text: 'plain', valid: true },
    { text: '\ud83d\ude00', valid: true },
    { text: 'a\ud83d\ude00b', valid: true },
    { text: '\ud800', valid: false },
    { text: 'a\ud800', valid: false },
    { text: '\ud800a', valid: false },
    { text: '\ud800\ud800', valid: false },
    { text: '\udc00', valid: false },
    { text: 'a\udc00b', valid: false },
    { text: '\udc00\ud800', valid: false },
  ];
  property({
    name: 'string surrogate well-formedness',
    states: ['validString', 'invalidString', 'validID', 'invalidID'],
    ...matrix({ sample: surrogateCases }),
    draws: 0,
    predicate({ sample: { text, valid } }, observe) {
      const strIn = compile('String');
      const strOut = leaf('String');
      const idIn = compile('ID');
      const idOut = leaf('ID');
      const si = strIn.coerceInput(text);
      const so = strOut.coerce(text);
      const ii = idIn.coerceInput(text);
      const io = idOut.coerce(text);
      assert.equal(si.ok, valid);
      assert.equal(so.ok, valid);
      assert.equal(ii.ok, valid);
      assert.equal(io.ok, valid);
      if (valid) {
        assert.equal(si.value, text);
        assert.equal(so.value, text);
        assert.equal(ii.value, text);
        assert.equal(io.value, text);
        observe('validString', text.length);
        observe('validID', text.length);
      } else {
        observe('invalidString', text.length);
        observe('invalidID', text.length);
      }
    },
  });
}
