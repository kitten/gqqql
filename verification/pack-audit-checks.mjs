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

export function assertPackedVersions(original, packed, versions, channel) {
  const stable = /^\d+\.\d+\.\d+$/;
  const canary = /^0\.0\.0-canary-\d{14}-[a-f0-9]{7}$/;
  if (channel === 'latest') {
    assert(stable.test(original.version), original.name + ': expected a stable version or the development placeholder');
  } else if (channel === 'canary') {
    assert(
      stable.test(original.version) || canary.test(original.version),
      original.name + ': expected a canary snapshot, a stable version, or the development placeholder',
    );
  }
  assert.equal(packed.version, original.version, original.name);
  for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    const dependencies = original[section] ?? {};
    const resolved = packed[section] ?? {};
    assert.deepEqual(Object.keys(resolved).sort(), Object.keys(dependencies).sort(), original.name + ': ' + section);
    for (const [name, range] of Object.entries(dependencies)) {
      if (name.startsWith('@gqqql/')) {
        assert.equal(range, 'workspace:*');
        assert(versions.has(name), 'Unknown workspace dependency ' + name);
        assert.equal(resolved[name], versions.get(name), original.name + ': ' + name);
      } else assert(!resolved[name].startsWith('workspace:'), original.name + ': unresolved workspace range');
    }
  }
}
