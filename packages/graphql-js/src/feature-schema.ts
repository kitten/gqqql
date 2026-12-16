// @ref LLP 0017#profile-boundaries
import {
  fragmentArgumentsOption,
  requiresFragmentArguments,
  resolveFeatures,
} from '@gqqql/ast/internal';
import {
  schemaProfile,
  withIncrementalDirectives,
  withSchemaProfile,
  type Schema,
} from '@gqqql/schema/internal';
import type { NativeDocument } from './language/index';

const fragmentSchemas = new WeakMap<Schema, Schema>();
const incrementalFragmentSchemas = new WeakMap<Schema, Schema>();

export function compatibilitySchema(
  schema: Schema,
  document: NativeDocument,
  incremental = false,
): Schema {
  if (schemaProfile(schema)) return schema;
  if (!requiresFragmentArguments(document)) {
    return incremental ? withIncrementalDirectives(schema) : schema;
  }

  const profiles = incremental ? incrementalFragmentSchemas : fragmentSchemas;
  let variant = profiles.get(schema);
  if (!variant) {
    variant = incremental
      ? withSchemaProfile(
          withIncrementalDirectives(schema),
          resolveFeatures({
            [fragmentArgumentsOption]: true,
            incrementalDelivery: true,
          }),
        )
      : withSchemaProfile(schema, resolveFeatures({ [fragmentArgumentsOption]: true }));
    profiles.set(schema, variant);
  }
  return variant;
}
