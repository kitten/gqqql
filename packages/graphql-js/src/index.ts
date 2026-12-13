// @ref LLP 0011#scope-decided
import { fragmentArgumentsOption } from '@gqqql/ast';
import { schemaProfile } from '@gqqql/schema';
import { prepareLiteralCoercion } from '@gqqql/values/internal';
import { GraphQLError } from './error';
import { execute, executeSync, type ExecutionArgs, type ExecutionResult } from './execution';
import { parse, type Source } from './language/index';
import { validate } from './validation';
import { toNativeSchema, validateSchema } from './schema/index';
import { literalValidation, scalarHooks, validatedLiteralHooks } from './schema/scalar-hooks';

export * from './error';
export * from './execution';
export * from './language/index';
export * from './schema/index';
export * from './validation';
export { astFromValue, getArgumentValues, getDirectiveValues, getVariableValues, typeFromAST, valueFromAST, valueFromASTUntyped, type VariableValues } from './value';

export const version = '17.1.0';
export const versionInfo = Object.freeze({ major: 17, minor: 1, patch: 0, preReleaseTag: null });

export interface GraphQLArgs extends Omit<ExecutionArgs, 'document'> {
  source: string | Source;
}

function prepare(args: GraphQLArgs): ExecutionArgs | ExecutionResult {
  const schemaErrors = validateSchema(args.schema);
  if (schemaErrors.length) return { errors: schemaErrors };
  try {
    const options = schemaProfile(toNativeSchema(args.schema))?.fragmentArguments
      ? { [fragmentArgumentsOption]: true } : undefined;
    const document = parse(args.source, options);
    const hooks = scalarHooks(args.schema);
    const literals = hooks.size ? prepareLiteralCoercion(hooks) : undefined;
    const errors = validate(args.schema, document, undefined, literals && { [literalValidation]: literals });
    return errors.length ? { errors } : { ...args, document, [validatedLiteralHooks]: literals?.scalars };
  } catch (cause) {
    if (cause instanceof GraphQLError) return { errors: [cause] };
    throw cause;
  }
}

export async function graphql(args: GraphQLArgs): Promise<ExecutionResult> {
  const result = prepare(args);
  return 'document' in result ? execute(result) : result;
}

export function graphqlSync(args: GraphQLArgs): ExecutionResult {
  const result = prepare(args);
  return 'document' in result ? executeSync(result) : result;
}
