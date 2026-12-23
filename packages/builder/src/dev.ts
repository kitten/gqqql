import { printSDL } from './print';
import type { BuilderBundle } from './types';
/** Passes the target path and the bundle's SDL to the supplied writer. */
export function saveSDL(
  bundle: Pick<BuilderBundle<unknown>, 'schema'>,
  options: {
    readonly path: string;
    readonly write: (path: string, sdl: string) => void | PromiseLike<void>;
  },
): void | PromiseLike<void> {
  return options.write(options.path, printSDL(bundle));
}
