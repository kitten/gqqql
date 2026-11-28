// @ref LLP 0017#boundaries-and-migration
import { fragmentArgumentsOption, requiresFragmentArguments, resolveFeatures } from '@gqqql/ast';
import { profileSchemaFromSDL, schemaProfile, withIncrementalDirectives, type Schema } from '@gqqql/schema';
import type { NativeDocument } from './language/index';

const profileKey = Symbol.for('gqqql.schema.featureProfile');
const fragmentSchemas = new WeakMap<Schema, Schema>();
const incrementalFragmentSchemas = new WeakMap<Schema, Schema>();

export function compatibilitySchema(schema: Schema, document: NativeDocument, incremental = false): Schema {
  if (schemaProfile(schema)) return schema;
  if (!requiresFragmentArguments(document)) return incremental ? withIncrementalDirectives(schema) : schema;

  const profiles = incremental ? incrementalFragmentSchemas : fragmentSchemas;
  let variant = profiles.get(schema);
  if (!variant) {
    variant = incremental
      ? profileSchemaFromSDL(schema.source, resolveFeatures({
        [fragmentArgumentsOption]: true, incrementalDelivery: true,
      }))
      : Object.freeze({ ...schema, [profileKey]: resolveFeatures({ [fragmentArgumentsOption]: true }) });
    profiles.set(schema, variant);
  }
  return variant;
}
