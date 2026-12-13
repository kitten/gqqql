import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

export const buildTestSchema = (source: string) => schemaFromSDL(parseSchema(source));
