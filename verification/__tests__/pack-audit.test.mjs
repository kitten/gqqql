// @ref LLP 0001#packed-package-boundary
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { assertPackedVersions, assertRelativeTargets } from '../pack-audit-checks.mjs';

for (const [extension, reference, target] of [
  ['ts', 'js', 'ts'], ['cts', 'cjs', 'cts'], ['mts', 'mjs', 'mts'],
]) {
  test(`packed .d.${extension} references require .d.${target}, even when runtime exists`, () => {
    const name = `package/dist/index.d.${extension}`;
    const source = `export { value } from './helper.${reference}';`;
    const runtimeOnly = new Set([`package/dist/helper.${reference}`]);
    assert.throws(() => assertRelativeTargets('@gqqql/fixture', name, source, runtimeOnly), /missing relative declaration/);
    const wrongFormat = new Set([...runtimeOnly, `package/dist/helper.d.${target === 'ts' ? 'cts' : 'ts'}`]);
    assert.throws(() => assertRelativeTargets('@gqqql/fixture', name, source, wrongFormat), /missing relative declaration/);
    assertRelativeTargets('@gqqql/fixture', name, source, new Set([`package/dist/helper.d.${target}`]));
  });
}

for (const source of ["import './missing-side-effect.js';", "import('./missing-side-effect.js');", "require('./missing-side-effect.js');"]) {
  test('packed runtime checks relative import: ' + source, () => {
    assert.throws(() => assertRelativeTargets('@gqqql/fixture', 'package/dist/index.js', source, new Set()), /missing relative chunk/);
    assertRelativeTargets('@gqqql/fixture', 'package/dist/index.js', source, new Set(['package/dist/missing-side-effect.js']));
    assert.throws(() => assertRelativeTargets('@gqqql/fixture', 'package/dist/index.js', source, new Set(['package/dist/missing-side-effect.d.ts'])), /missing relative chunk/);
  });
}

test('packed declaration side-effect imports also require declarations', () => {
  const source = "import './side-effect.js';";
  assert.throws(() => assertRelativeTargets('@gqqql/fixture', 'package/dist/index.d.ts', source, new Set(['package/dist/side-effect.js'])), /missing relative declaration/);
  assertRelativeTargets('@gqqql/fixture', 'package/dist/index.d.ts', source, new Set(['package/dist/side-effect.d.ts']));
});

test('permits development versions only outside the publication gate', () => {
  const development = { name: '@gqqql/example', version: '0.0.0' };
  assertPackedVersions(development, development, new Map());
  assert.throws(() => assertPackedVersions(development, development, new Map(), true), /prepare a version/);
  for (const version of ['0.0.0-canary-20261214-abcdef0', '0.1.0']) {
    const prepared = { ...development, version };
    assertPackedVersions(prepared, prepared, new Map(), true);
  }
});

test('audits the prepared release versions including mixed workspace versions', () => {
  const original = { name: '@gqqql/example', version: '1.0.0', dependencies: { '@gqqql/ast': 'workspace:*' } };
  const versions = new Map([['@gqqql/ast', '0.1.0-canary.1']]);
  const packed = { version: original.version, dependencies: Object.fromEntries(versions) };
  assertPackedVersions(original, packed, versions);
  for (const wrong of [{ version: '0.0.0' }, { dependencies: {} }, { dependencies: { '@gqqql/ast': '1.0.0' } }]) {
    assert.throws(() => assertPackedVersions(original, { ...packed, ...wrong }, versions));
  }
});
