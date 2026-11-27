import { readFileSync } from 'node:fs';
import typescript from '@rollup/plugin-typescript';
import cjsCheck from 'rollup-plugin-cjs-check';
import { dts } from 'rollup-plugin-dts';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const entries = Object.values(manifest.exports).map(conditions => ({
  input: conditions.source,
  esm: conditions.import.default,
  cjs: conditions.require.default,
  esmTypes: conditions.import.types,
  cjsTypes: conditions.require.types,
}));
const dependencies = Object.keys({
  ...manifest.dependencies,
  ...manifest.optionalDependencies,
  ...manifest.peerDependencies,
});
const externalFor = input => id =>
  (manifest.name === '@gqqql/runner' && input === './src/node.ts' && id.startsWith('node:')) ||
  dependencies.some(name => id === name || id.startsWith(name + '/'));
const onwarn = (warning, warn) => {
  if (warning.code === 'UNRESOLVED_IMPORT') throw new Error(warning.message);
  warn(warning);
};

export default entries.flatMap(({ input, esm, cjs, esmTypes, cjsTypes }) => [
  {
    input,
    external: externalFor(input),
    onwarn,
    plugins: [typescript({ noEmit: false, declaration: false, sourceMap: true })],
    output: [
      { file: esm, format: 'es', sourcemap: true },
      { file: cjs, format: 'cjs', exports: 'named', sourcemap: true, plugins: [cjsCheck()] },
    ],
  },
  {
    input,
    external: externalFor(input),
    onwarn,
    plugins: [dts({ respectExternal: true })],
    output: [
      { file: esmTypes, format: 'es' },
      { file: cjsTypes, format: 'es' },
    ],
  },
]);
