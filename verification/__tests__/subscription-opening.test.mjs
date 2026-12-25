// @ref LLP 0009#subscription-source-failures
// @ref LLP 0011#subscription-boundary
import { setImmediate as turn } from 'node:timers/promises';
import { responseErrorCause } from '@gqqql/errors';
import {
  buildSchema,
  createSourceEventStream,
  parse,
  subscribe,
  validateSubscriptionArgs,
} from '@gqqql/graphql-js';
import { createGraphQL } from '@gqqql/runtime';
import { expect, test, vi } from 'vitest';
import { deferredPromise } from '../helpers/deferred';

const api = createGraphQL();
const sdl = 'type Query { a: Int } type Subscription { tick: Int }';
const query = 'subscription { tick }';
const native = { schema: api.schemaFromSDL(sdl), document: api.parse(query) };
const shim = { schema: buildSchema(sdl), document: parse(query) };

test.each(['native', 'shim', 'split'])(
  '%s abort settles before source resolution and owns late cleanup',
  async mode => {
    const controller = new AbortController();
    controller.signal.addEventListener('abort', event => event.stopImmediatePropagation());
    const late = deferredPromise();
    const root = { tick: vi.fn(() => late.promise) };
    const args = { ...shim, rootValue: root, abortSignal: controller.signal };
    const opening = mode === 'native'
      ? api.subscribe({ ...native, root, signal: controller.signal })
      : mode === 'shim'
        ? subscribe(args)
        : createSourceEventStream(validateSubscriptionArgs(args));
    expect(root.tick).toHaveBeenCalledOnce();
    const cause = new Error('disconnected');
    controller.abort(cause);
    const result = await Promise.race([opening, turn(null)]);
    expect(result).toMatchObject({ errors: [{ message: 'Subscription was aborted.' }] });
    expect(result).not.toHaveProperty('data');
    const [error] = result.errors;
    expect(error.path).toBeUndefined();
    expect(mode === 'native' ? responseErrorCause(error) : error.originalError).toBe(cause);

    const next = vi.fn();
    const close = vi.fn().mockRejectedValue(new Error('cleanup'));
    const iterator = vi.fn(() => ({ next, return: close }));
    late.resolve({ [Symbol.asyncIterator]: iterator });
    await turn();
    expect(iterator).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(next).not.toHaveBeenCalled();
  },
);
