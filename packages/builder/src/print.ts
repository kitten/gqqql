import { printSchema } from '@gqqql/schema/internal';
import type { BuilderBundle } from './types';

export function printSDL(bundle: Pick<BuilderBundle<unknown>, 'schema'>): string {
  return printSchema(bundle.schema);
}
