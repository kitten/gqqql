import { schemaForUse } from '@gqqql/schema/internal';
import { validate as validateGraph } from './validate';

export {
  singletonListVariableUsages, specifiedRules, strictVariableUsages,
  type InputPosition, type RuleContext, type ValidationDocument, type ValidationOptions, type ValidationRule,
} from './validate';

export const validate: typeof validateGraph = (schema, document, options) =>
  validateGraph(schemaForUse(schema), document, options);
