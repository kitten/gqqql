import { schemaForUse } from '@gqqql/schema/internal';
import { validate as validateGraph } from './validate';

export * from './validate';

export const validate: typeof validateGraph = (schema, document, options) =>
  validateGraph(schemaForUse(schema), document, options);
