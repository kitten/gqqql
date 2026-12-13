// @ref LLP 0001#packed-package-boundary
import assert from 'node:assert/strict';
import { posix } from 'node:path';

export function assertRelativeTargets(packageName, name, source, present) {
  const declaration = /\.d\.[cm]?ts$/.test(name);
  const imports = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"](\.[^'"]+)['"]/g;
  for (const match of source.matchAll(imports)) {
    const relative = posix.normalize(posix.join(posix.dirname(name), match[1]));
    const target = declaration
      ? relative.replace(/\.(cjs|mjs|js)$/, (_, extension) => '.d.' + ({ cjs: 'cts', mjs: 'mts', js: 'ts' })[extension]) : relative;
    assert(present.has(target), `${packageName}: missing relative ${declaration ? 'declaration' : 'chunk'} ${target} from ${name}`);
  }
}
