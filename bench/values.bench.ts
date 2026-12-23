import { parse, parseType, parseValue } from '@gqqql/query-parser';
import { rootType, schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { bench, expect } from 'vitest';
import { compileInputCoercion } from '@gqqql/values';
import { compileVariableArguments } from '@gqqql/values/internal';
import { matrixOptions } from './execution-preflight.js';

const schema = schemaFromSDL(parseSchema('type Query { value: Int }'));
const plan = compileInputCoercion(schema, parseType('[Int!]!'));
const names = Array.from({ length: 192 }, (_, i) => 'v' + i);
const variables = Object.freeze(Object.fromEntries(names.map((name, i) => [name, i])));
const literal = parseValue('[' + names.map(name => '$' + name).join(' ') + ']');
expect(plan.coerceLiteral(literal, variables)).toEqual({ ok: true, value: names.map((_, i) => i) });

bench('coerce a list of 192 variable references', () => { plan.coerceLiteral(literal, variables); }, matrixOptions);

for (const width of [1, 4, 128]) {
  const keys = Array.from({ length: width }, (_, i) => 'a' + i);
  const graph = schemaFromSDL(parseSchema('type Query { echo(' + keys.map(key => key + ':Int').join(' ') + '):Int }'));
  const definitions = rootType(graph, 'query')!.fieldMap.get('echo')!.arguments;
  for (const order of ['ordered', 'reversed', 'missing']) {
    const supplied = order === 'ordered' ? keys : [...keys].reverse();
    if (order === 'missing') supplied[0] = 'unknown';
    const selection = parse('{ echo(' + supplied.map(key => key + ':$v' + key).join(' ') + ') }')
      .definitions[0].selectionSet.selections[0];
    if (!('arguments' in selection)) throw new Error('Expected a field');
    const run = () => compileVariableArguments(graph, definitions, selection.arguments);
    expect(run()).toEqual(order === 'missing' ? undefined : keys.map(key => [key, 'v' + key, false, undefined]));
    bench('compile ' + width + ' ' + order + ' scalar variable arguments', () => { run(); }, matrixOptions);
  }
}
