// @ref LLP 0016#decisions
import type { Document } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { beforeEach, expect, test, vi } from 'vitest';
import { createRunner } from '../src';

vi.mock('@gqqql/validation', async importOriginal => {
  const original = await importOriginal<typeof import('@gqqql/validation')>();
  return { ...original, validate: vi.fn(original.validate) };
});

const schema = schemaFromSDL(parseSchema('type Query { hello: String }'));
const query = '{ hello }';
const input = { query };
const host = { context: undefined };

beforeEach(() => {
  vi.mocked(validate).mockClear();
});

test('a successful standard stamp is reused only for the exact schema', async () => {
  const parseCache = new Map<string, Document>();
  const run = createRunner({ schema, parseCache });
  expect((await run.runOperation(input, host)).phase).toBe('execution');
  expect((await run.runOperation(input, host)).phase).toBe('execution');
  expect(validate).toHaveBeenCalledTimes(1);
  const document = parseCache.values().next().value!;
  expect(Object.isFrozen(document)).toBe(true);
  expect(Object.isFrozen(document.definitions[0])).toBe(true);

  const replacement = schemaFromSDL(parseSchema('type Query { other: String }'));
  const changed = createRunner({ schema: replacement, parseCache });
  expect((await changed.runOperation(input, host)).phase).toBe('validation');
  expect(validate).toHaveBeenLastCalledWith(replacement, document);
});

test('a stamp cannot satisfy different or stateful validation rules', async () => {
  const parseCache = new Map<string, Document>();
  await createRunner({ schema, parseCache }).runOperation(input, host);
  let deny = false;
  const configured = createRunner({
    schema, parseCache,
    validationRules: [context => {
      if (deny) context.report('Denied');
      return {};
    }],
  });
  expect((await configured.runOperation(input, host)).phase).toBe('execution');
  deny = true;
  expect((await configured.runOperation(input, host)).result).toEqual({ errors: [{ message: 'Denied' }] });
  expect(validate).toHaveBeenCalledTimes(5);
});

test('a foreign AST supplied by the host is validated on every hit', async () => {
  const parseCache = new Map<string, Document>([['2:' + query, parse(query)]]);
  const run = createRunner({ schema, parseCache });
  expect((await run.runOperation(input, host)).phase).toBe('execution');
  expect((await run.runOperation(input, host)).phase).toBe('execution');
  expect(validate).toHaveBeenCalledTimes(2);

  parseCache.set('2:' + query, parse('{ missing }'));
  expect((await run.runOperation(input, host)).phase).toBe('validation');
});
