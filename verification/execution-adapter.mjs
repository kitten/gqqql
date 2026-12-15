import { Kind } from '@gqqql/ast';
import { requiresFragmentArguments, resolveFeatures } from '@gqqql/ast/internal';
import { isSyntaxError } from '@gqqql/errors';
import { execute, fieldFailure, subscribe } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { withSchemaProfile } from '@gqqql/schema/internal';
import { errorMessage } from './parser-adapter.mjs';
import { fieldResolvers, schemaFor } from './schema-adapter.mjs';

export const executionCapabilities = Object.freeze([
  'execution', 'idle', 'deferred-items', 'mutation', 'subscription', 'subscription-stream',
  'parent-values', 'invalid-results', 'uncoercible-results', 'scalar-results', 'custom-scalar-results',
  'fragment-arguments',
]);

const leafValues = new Map([['Int', 1], ['Float', 1.5], ['Boolean', true]]);
const invalidLeaves = new Map([['Int', 1.2], ['Float', Infinity]]);
const done = { done: true };
const documents = new Map();
const scalarHooks = new WeakMap();
const fragmentSchemas = new WeakMap();
const fragmentProfile = resolveFeatures({ fragmentArguments: true });

function executionDocument(source) {
  let document = documents.get(source);
  if (document) return document;
  try {
    document = parse(source);
  } catch (error) {
    if (!isSyntaxError(error)) throw error;
    document = parseWithFragmentArguments(source);
  }
  documents.set(source, document);
  return document;
}

export function executionSchema(source, document, proposal = requiresFragmentArguments(document)) {
  const schema = schemaFor(source);
  if (!proposal) return schema;
  let optedIn = fragmentSchemas.get(schema);
  if (!optedIn) {
    optedIn = withSchemaProfile(schema, fragmentProfile);
    fragmentSchemas.set(schema, optedIn);
  }
  return optedIn;
}

function customScalars(schema) {
  let scalars = scalarHooks.get(schema);
  if (!scalars) {
    scalars = new Map();
    for (const type of schema.types.values()) {
      if (type.kind !== Kind.ScalarType || ['Int', 'Float', 'Boolean', 'String', 'ID'].includes(type.name)) continue;
      scalars.set(type.name, {
        coerceResult(value) {
          if (typeof value !== 'string') throw new TypeError('Expected a string for ' + type.name + '.');
          return value;
        },
      });
    }
    scalarHooks.set(schema, scalars);
  }
  return scalars;
}

function typeSDL(type) {
  if (type.kind === Kind.NonNullType) return typeSDL(type.type) + '!';
  if (type.kind === Kind.ListType) return '[' + typeSDL(type.type) + ']';
  return type.name;
}

function controlledSource(onCancel) {
  let reader;
  let closed = false;
  return {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (closed) return Promise.resolve(done);
      return new Promise((resolve, reject) => { reader = { resolve, reject }; });
    },
    return() {
      if (!closed) {
        closed = true;
        reader?.resolve(done);
        reader = undefined;
        onCancel();
      }
      return Promise.resolve(done);
    },
    advance(action, token, message) {
      if (!reader) throw new Error('Expected a pending source read.');
      const { resolve, reject } = reader;
      reader = undefined;
      if (action === 'emit') resolve({ done: false, value: { token } });
      else {
        closed = true;
        if (action === 'fail') reject(new Error(message));
        else resolve(done);
      }
    },
  };
}

class Execution {
  pending = new Map();
  callCount = 0;
  settles = 0;
  ended = false;
  controller = new AbortController();

  constructor(message, send, runtime) {
    this.message = message;
    this.runtime = runtime;
    this.send = send;
    this.document = executionDocument(message.document);
    this.schema = executionSchema(message.schema, this.document);
  }

  emit(type, fields) {
    if (!this.ended) this.send({ type, id: this.message.id, ...fields });
  }

  call(path, type, parent) {
    const call = ++this.callCount;
    const { promise, resolve } = Promise.withResolvers();
    this.pending.set(call, { path, type, resolve });
    this.emit('call', { call, path, returnType: typeSDL(type), after: this.settles, ...parent });
    return promise;
  }

  settle({ call, outcome }) {
    const entry = this.pending.get(call);
    if (!entry) throw new Error('Unknown resolver call ' + call + '.');
    this.pending.delete(call);
    this.settles++;
    entry.resolve(this.value(outcome, entry.path, entry.type));
  }

  value(outcome, path, type) {
    const nullable = type.kind === Kind.NonNullType ? type.type : type;
    const named = this.schema.types.get(nullable.name);
    switch (outcome.kind) {
      case 'leaf':
        return Object.hasOwn(outcome, 'value') ? outcome.value :
          nullable.kind === Kind.ListType ? 1 :
          named?.kind === Kind.EnumType ? named.values[0].name : leafValues.get(nullable.name) ?? 'v';
      case 'object': return { __typename: outcome.type, token: outcome.token };
      case 'list':
        if (nullable.kind !== Kind.ListType) throw new Error('List outcome on a non-list type.');
        return Array.from({ length: outcome.length }, (_, index) => this.call([...path, index], nullable.type));
      case 'null': return null;
      case 'error': return fieldFailure(new Error('The resolver failed.'));
      case 'uncoercible': {
        if (named?.kind === Kind.EnumType) {
          let invalid = 'INVALID';
          while (named.valueMap.has(invalid)) invalid += '_';
          return invalid;
        }
        return invalidLeaves.get(nullable.name) ?? {};
      }
      default: throw new Error('Unknown resolver outcome.');
    }
  }

  async run() {
    const { operationType, variables, initialValue, stream, event } = this.message;
    const request = {
      schema: this.schema,
      document: this.document,
      variables,
      root: { token: initialValue },
      signal: this.controller.signal,
      scalars: customScalars(this.schema),
      resolvers: fieldResolvers(this.schema, (parent, _args, _context, field) =>
        this.call(field.path(), field.definition.type, { parent: parent?.token ?? null })),
    };

    if (operationType !== 'subscription') {
      try {
        this.emit('response', { response: await (this.runtime ? this.runtime.execute(request, this.message.document) : execute(request)) });
      } catch (error) {
        this.emit('no-response', { message: errorMessage(error) });
      }
      return;
    }

    this.source = stream ? controlledSource(() => this.emit('source-cancelled')) :
      (async function* () { yield { token: event }; })();
    const subscription = { ...request, subscribeResolvers: fieldResolvers(this.schema, () => this.source) };
    const result = await (this.runtime ? this.runtime.subscribe(subscription, this.message.document) : subscribe(subscription));
    if (!(Symbol.asyncIterator in result)) {
      this.emit('response', { response: result });
      return;
    }
    this.iterator = result;
    try {
      for await (const response of result) {
        this.emit('response', { response });
        if (!stream) break;
      }
      if (stream) this.emit('done');
    } catch (error) {
      this.emit('stream-error', { message: errorMessage(error) });
    }
  }

  end() {
    this.ended = true;
    this.controller.abort();
    this.pending.clear();
  }
}

export function executionActor(send, runtime) {
  const runs = new Map();
  return async message => {
    const { id, type } = message;
    let run = runs.get(id);
    if (type === 'execute') {
      if (run) throw new Error('Duplicate execution ' + id + '.');
      run = new Execution(message, send, runtime);
      runs.set(id, run);
      void run.run().catch(error => run.emit('error', { message: errorMessage(error) }));
    } else {
      if (!run) throw new Error('Unknown execution ' + id + '.');
      switch (type) {
        case 'settle': run.settle(message); break;
        case 'source':
          if (run.iterator) run.source.advance(message.action, message.token, message.message);
          break;
        case 'cancel': await run.iterator?.return(); break;
        case 'end':
          run.end();
          runs.delete(id);
          return;
        default: throw new Error('Unknown execution message.');
      }
    }
    await new Promise(resolve => setImmediate(resolve));
    run.emit('idle');
  };
}
