// @ref LLP 0017#control-surface
import { fragmentArgumentsOption, resolveFeatures } from '@gqqql/ast/internal';
import type { FeatureSettings, SchemaDocument } from '@gqqql/ast';
import {
  execute,
  executeIncrementally,
  plan,
  type ExecutionRequest,
  type GraphQLResult,
  type IncrementalExecutionOptions,
  type IncrementalExecutionResult,
  type PromiseOrValue,
} from '@gqqql/execution';
import { subscribeWithEventSchema } from '@gqqql/execution/internal';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { compileEnumValues, type EnumValues } from '@gqqql/values';
import { createRunner, type RunnerOptions } from './runner';
import { createWebSocketRunner, type WebSocketOptions } from './websocket';
import {
  extendSchema,
  validateSchema,
  type IntrospectionResult,
  type Schema,
  type SchemaConfig,
} from '@gqqql/schema';
import {
  bindSchemaProfile,
  ownsSchema,
  profileSchemaFromConfig,
  profileSchemaFromSDL,
  schemaProfile,
  withoutIncrementalDirectives,
} from '@gqqql/schema/internal';
import { profileSchemaFromIntrospection } from '@gqqql/schema/internal/introspection';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { validate, type ValidationDocument, type ValidationOptions } from '@gqqql/validation';

export type { FeatureSettings } from '@gqqql/ast';
export type { IncrementalExecutionOptions } from '@gqqql/execution';
export { responseErrorCause } from '@gqqql/errors';
export {
  markSafeError,
  BatchRequestError,
  type RunHost,
  type ContextFactory,
  type OperationBody,
  type HTTPOptions,
  type RunnerOptions,
  type Runner,
  type RunnerPhase,
  type OperationResult,
  type OperationContext,
  type OperationPhase,
  type RunnerSecurityPolicy,
  type CoordinateOverrides,
  type Deadlines,
  type DepthLimits,
  type DepthPolicy,
  type HTTPPolicy,
  type IntrospectionMode,
  type IntrospectionPolicy,
  type Limits,
} from './runner';
export {
  graphqlTransportWs,
  type WebSocketOptions,
  type GraphQLWebSocket,
  type WebSocketConnection,
} from './websocket';

/** The runtime returned by `createGraphQL`. */
export type GraphQLRuntime = ReturnType<typeof createGraphQL>;
/** Pagination, bulk ID and cost settings for one schema field. */
export type FieldPolicy = NonNullable<Schema['fieldPolicies']>[string];

/** Creates a runtime that uses the same feature settings from parsing through execution. */
export function createGraphQL(options?: { readonly features?: FeatureSettings }) {
  const features = resolveFeatures(options?.features);
  const imports = new WeakMap<Schema, Schema>();

  function bind(schema: Schema): Schema {
    const existing = schemaProfile(schema);
    if (existing) {
      if (
        existing !== features &&
        (existing.fragmentArguments !== features.fragmentArguments ||
          existing.oneOf !== features.oneOf ||
          existing.incrementalDelivery !== features.incrementalDelivery)
      ) {
        throw new TypeError('The schema was built with a different feature profile.');
      }
      return schema;
    }
    if (!ownsSchema(schema)) return bindSchemaProfile(schema, features);

    let bound = imports.get(schema);
    if (!bound) {
      bound = bindSchemaProfile(schema, features);
      imports.set(schema, bound);
    }
    return bound;
  }

  function boundRequest<Context>(request: ExecutionRequest<Context>): ExecutionRequest<Context> {
    const schema = bind(request.schema);
    return schema === request.schema ? request : { ...request, schema };
  }

  function executeOrdinary<Context>(request: ExecutionRequest<Context>) {
    return execute(boundRequest(request));
  }

  function executeIncrementallyBound<Context>(
    request: ExecutionRequest<Context>,
    options: IncrementalExecutionOptions & { readonly inline: true },
  ): PromiseOrValue<GraphQLResult>;
  function executeIncrementallyBound<Context>(
    request: ExecutionRequest<Context>,
    options?: IncrementalExecutionOptions,
  ): PromiseOrValue<IncrementalExecutionResult>;
  function executeIncrementallyBound<Context>(
    request: ExecutionRequest<Context>,
    options?: IncrementalExecutionOptions,
  ): PromiseOrValue<IncrementalExecutionResult> {
    return executeIncrementally(boundRequest(request), options);
  }

  return {
    features: {
      [fragmentArgumentsOption]: features.fragmentArguments,
      oneOf: features.oneOf,
      incrementalDelivery: features.incrementalDelivery,
    },
    parse: features.fragmentArguments ? parseWithFragmentArguments : parse,
    parseSchema,
    schemaFromSDL(
      input: string | SchemaDocument,
      options?: { readonly fieldPolicies?: Schema['fieldPolicies'] },
    ) {
      return profileSchemaFromSDL(
        typeof input === 'string' ? parseSchema(input) : input,
        features,
        options?.fieldPolicies,
      );
    },
    schemaFromConfig(config: SchemaConfig) {
      return profileSchemaFromConfig(config, features);
    },
    schemaFromIntrospection(input: IntrospectionResult) {
      return profileSchemaFromIntrospection(input, features);
    },
    extendSchema(schema: Schema, input: string | SchemaDocument) {
      return extendSchema(
        bind(schema),
        typeof input === 'string' ? parseSchemaExtension(input) : input,
      );
    },
    validateSchema(schema: Schema) {
      return validateSchema(bind(schema));
    },
    validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions) {
      return validate(bind(schema), document, options);
    },
    plan(schema: Schema, document: ValidationDocument, operationName?: string | null) {
      return plan(bind(schema), document, operationName);
    },
    compileEnumValues(schema: Schema, values: EnumValues) {
      return compileEnumValues(bind(schema), values);
    },
    execute: executeOrdinary,
    executeIncrementally: executeIncrementallyBound,
    subscribe<Context>(request: ExecutionRequest<Context>) {
      const bound = boundRequest(request);
      const schema = withoutIncrementalDirectives(bound.schema);
      return subscribeWithEventSchema(
        schema === bound.schema ? bound : { ...bound, schema },
        bound.schema,
      );
    },
    createRunner<Context = unknown, M = undefined>(
      options: RunnerOptions<Context, M>,
    ): ReturnType<typeof createRunner<Context, M>> {
      return createRunner<Context, M>({ ...options, schema: bind(options.schema) });
    },
    createWebSocketRunner<Context = unknown, M = undefined>(options: WebSocketOptions<Context, M>) {
      return createWebSocketRunner({ ...options, schema: bind(options.schema) });
    },
  } as const;
}
