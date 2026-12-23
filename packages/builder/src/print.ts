import { printSchema } from '@gqqql/schema/internal';
import type { BuilderBundle } from './types';

/** Returns the bundle's schema as GraphQL SDL. */
export function printSDL(bundle: Pick<BuilderBundle<unknown>, 'schema'>): string {
  return printSchema(bundle.schema);
}
