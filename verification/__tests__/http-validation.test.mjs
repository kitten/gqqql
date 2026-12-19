import { createFetchHandler } from '@gqqql/runtime/fetch';
import { readFileSync } from 'node:fs';
import { getOperation } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { createRunner } from '@gqqql/runtime/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';

const kit = import.meta.resolve('@0no-co/graphql-tla/package.json');
const { vectors, rules, schemas } = JSON.parse(readFileSync(new URL('./kit/validate/vectors.json', kit), 'utf8'));

test.each(Object.keys(rules))('HTTP rejects a pinned invalid vector for %s', async rule => {
  const vector = vectors.find(item => item.rule === rule &&
    item.expected?.valid === false && Object.hasOwn(item.violations ?? {}, rule));
  expect(vector).toBeDefined();
  const run = createFetchHandler(createRunner({ schema: schemaFromSDL(parseSchema(schemas[vector.schema])) }));
  let operation;
  if (rule !== 'ExecutableDefinitions') {
    const document = parse(vector.document);
    const named = document.definitions.find(node => node.operation && node.name);
    operation = getOperation(document, named?.name);
  }
  const streaming = operation?.operation === 'subscription';
  const result = await run(new Request('http://example.test/graphql', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: streaming ? 'text/event-stream' : 'application/graphql-response+json',
    },
    body: JSON.stringify({ query: vector.document, operationName: operation?.name ?? undefined }),
  }));
  if (streaming) {
    expect(result.status).toBe(200);
    const frames = await result.text();
    expect(frames).toMatch(/^event: next\ndata: {"errors":/);
    expect(frames).toMatch(/\nevent: complete\n/);
  } else {
    expect(result.status).toBe(rule === 'ExecutableDefinitions' ? 400 : 422);
    expect(await result.json()).toEqual({ errors: expect.arrayContaining([expect.objectContaining({ message: expect.any(String) })]) });
  }
});
