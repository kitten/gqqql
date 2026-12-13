import { printSchema } from '@gqqql/schema/internal';
import type { BuilderBundle } from './types';
export function saveSDL(
  bundle: Pick<BuilderBundle<unknown>, 'schema'>,
  options: {
    readonly path: string;
    readonly write: (path: string, sdl: string) => void | PromiseLike<void>;
  },
): void | PromiseLike<void> {
  return options.write(options.path, printSchema(bundle.schema));
}
