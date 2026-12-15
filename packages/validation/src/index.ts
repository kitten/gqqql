import { schemaForUse, type Schema } from '@gqqql/schema/internal';
import { validate as validateGraph, type ValidationDocument, type ValidationOptions as InternalOptions, type ValidationRule } from './validate';

export {
  singletonListVariableUsages, specifiedRules, strictVariableUsages,
  type Frame, type InputPosition, type RuleContext, type ValidationDocument, type ValidationRule,
} from './validate';

export type ValidationOptions = Pick<InternalOptions, 'maxErrors' | 'scalars'> & (
  | { readonly rules?: readonly ValidationRule[]; readonly additionalRules?: never }
  | { readonly rules?: never; readonly additionalRules?: readonly ValidationRule[] }
);

export const validate = (
  schema: Schema, document: ValidationDocument, options?: ValidationOptions,
) => validateGraph(schemaForUse(schema), document, options);
