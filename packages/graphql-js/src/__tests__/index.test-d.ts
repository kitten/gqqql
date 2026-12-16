import {
  type FieldNode,
  type DocumentNode,
  QueryDocumentKeys,
} from '@gqqql/graphql-js/language/ast.js';
import { visit } from '@gqqql/graphql-js/language/visitor';
import { GraphQLError as DeepError } from '@gqqql/graphql-js/error/GraphQLError.js';
import { KnownDirectivesRule } from '@gqqql/graphql-js/validation/rules/KnownDirectivesRule';
import { specifiedRules } from '@gqqql/graphql-js/validation/specifiedRules.js';
import { executeSync } from '@gqqql/graphql-js/execution/execute.js';
import { expectTypeOf } from 'vitest';
import type {
  ExecutionArgs as UpstreamExecutionArgs,
  ExecutionResult as UpstreamExecutionResult,
} from 'graphql';
import {
  GraphQLError,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLString,
  buildSchema,
  execute,
  parse,
  subscribe,
  validate,
  type ExecutionArgs,
  type ExecutionResult,
  type GraphQLFieldResolver,
  type GraphQLResolveInfo,
} from '../index';

type RequestParameters<T> = Pick<
  T,
  Extract<keyof T, 'operationName' | 'rootValue' | 'contextValue' | 'variableValues' | 'document'>
>;
expectTypeOf<RequestParameters<UpstreamExecutionArgs>>().toExtend<
  RequestParameters<ExecutionArgs>
>();
expectTypeOf<RequestParameters<ExecutionArgs>>().toExtend<
  RequestParameters<UpstreamExecutionArgs>
>();
expectTypeOf<Pick<ExecutionResult, 'data' | 'extensions'>>().toExtend<
  Pick<UpstreamExecutionResult, 'data' | 'extensions'>
>();

const userField: GraphQLFieldResolver<{ name: string }, { suffix: string }> = (
  source,
  _args,
  context,
  info,
) => {
  expectTypeOf(info).toEqualTypeOf<GraphQLResolveInfo>();
  return source.name + context.suffix;
};
const User = new GraphQLObjectType<{ name: string }, { suffix: string }>({
  name: 'User',
  fields: () => ({ name: { type: GraphQLString, resolve: userField } }),
});
expectTypeOf(User.getFields().name.resolve).toExtend<typeof userField | undefined>();

const args = {
  schema: buildSchema('type Query { output: String }'),
  document: parse('{ output }'),
};
expectTypeOf(validate(args.schema, args.document)).toEqualTypeOf<readonly GraphQLError[]>();
expectTypeOf<Awaited<ReturnType<typeof execute>>>().toEqualTypeOf<ExecutionResult>();
expectTypeOf<Awaited<ReturnType<typeof subscribe>>>().toExtend<
  ExecutionResult | AsyncIterable<ExecutionResult>
>();

type ResolverInputs = { config: { ids: string[]; filter: { limit: number } } };
const readInputs: GraphQLFieldResolver<unknown, { count: number }, ResolverInputs> = (
  _source,
  args,
  context,
) => {
  expectTypeOf(args.config.ids).toEqualTypeOf<readonly string[]>();
  expectTypeOf(args.config.filter).toEqualTypeOf<{ readonly limit: number }>();
  // @ts-expect-error
  args.config = { ids: [], filter: { limit: 0 } };
  // @ts-expect-error
  args.config.ids.push('other');
  // @ts-expect-error
  args.config.filter.limit++;
  context.count++;
  return [...args.config.ids];
};
expectTypeOf(readInputs).toBeFunction();

new GraphQLScalarType({
  name: 'ReadInputs',
  parseLiteral(_literal, variables) {
    if (variables) {
      // @ts-expect-error
      variables.input = 1;
    }
    return null;
  },
});

const document: DocumentNode = parse('{ output }', {
  experimentalFragmentArguments: true,
  noLocation: false,
  allowEmptySelectionSets: true,
});
visit(
  document,
  {
    enter: {
      Field(node) {
        expectTypeOf(node).toEqualTypeOf<FieldNode>();
      },
    },
    leave: {
      Field(node) {
        expectTypeOf(node).toEqualTypeOf<FieldNode>();
      },
    },
  },
  QueryDocumentKeys,
);
expectTypeOf(DeepError).toEqualTypeOf<typeof GraphQLError>();
validate(
  args.schema,
  document,
  specifiedRules.filter(rule => rule !== KnownDirectivesRule),
  {
    hideSuggestions: true,
    allowEmptySelectionSets: false,
  },
);
executeSync({
  ...args,
  enableEarlyExecution: true,
  hideSuggestions: true,
  options: { maxCoercionErrors: 10 },
});
