// @ref LLP 0007#schema-model
import { expect, it } from 'vitest';
import { resolveFeatures } from '@gqqql/ast/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { profileSchemaFromSDL } from '../build';

it.each([
  ['type Query @oneOf {n(arg: Int @defer): Int @stream}', 'defer'],
  ['type Query @oneOf {n: Int @stream}', 'stream'],
  ['input I @oneOf {n: Int @defer} type Query {n:Int}', 'defer'],
  ['enum E @oneOf {V @stream} type Query {n:Int}', 'stream'],
  ['interface I @oneOf {n(a: Int @stream): Int @defer} type Query {n:Int}', 'stream'],
  ['directive @oneOf(a: Int @defer) on FIELD_DEFINITION type Query {n:Int}', 'oneOf'],
  ['type Query {n:Int} type Query @oneOf {n(a: Int @defer): Int @stream}', 'defer'],
  [
    'directive @x on FIELD_DEFINITION directive @x(a: Int @stream) on FIELD_DEFINITION type Query {n:Int}',
    'stream',
  ],
  ['schema @oneOf {query:Query} type Query {n(a: Int @stream): Int}', 'oneOf'],
])('preserves general SDL child-first disabled feature errors for %s', (sdl, disabled) => {
  expect(() => profileSchemaFromSDL(parseSchema(sdl), resolveFeatures({ oneOf: false }))).toThrow(
    'The @' + disabled + ' directive is disabled.',
  );
});
