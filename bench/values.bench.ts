import { parseType, parseValue } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { bench, expect } from 'vitest';
import { compileInputCoercion } from '@gqqql/values';
import { matrixOptions } from './execution-preflight.js';

const schema = schemaFromSDL(parseSchema('type Query { value: Int }'));
const plan = compileInputCoercion(schema, parseType('[Int!]!'));
const names = Array.from({ length: 192 }, (_, i) => 'v' + i);
const variables = Object.freeze(Object.fromEntries(names.map((name, i) => [name, i])));
const literal = parseValue('[' + names.map(name => '$' + name).join(' ') + ']');
expect(plan.coerceLiteral(literal, variables)).toEqual({ ok: true, value: names.map((_, i) => i) });

bench('coerce a list of 192 variable references', () => { plan.coerceLiteral(literal, variables); }, matrixOptions);
