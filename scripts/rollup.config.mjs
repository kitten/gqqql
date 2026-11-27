import { readFileSync } from 'node:fs';
import typescript from '@rollup/plugin-typescript';
import cjsCheck from 'rollup-plugin-cjs-check';
import { dts } from 'rollup-plugin-dts';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const entries = Object.entries(manifest.exports).map(([entry, conditions]) => ({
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
const external = id => dependencies.some(name => id === name || id.startsWith(name + '/'));

export default entries.flatMap(({ input, esm, cjs, esmTypes, cjsTypes }) => [
  {
    input,
    external,
    plugins: [typescript({ noEmit: false, declaration: false, sourceMap: true })],
    output: [
      { file: esm, format: 'es', sourcemap: true },
      { file: cjs, format: 'cjs', exports: 'named', sourcemap: true, plugins: [cjsCheck()] },
    ],
  },
  {
    input,
    external,
    plugins: [dts({ respectExternal: true })],
    output: [
      { file: esmTypes, format: 'es' },
      { file: cjsTypes, format: 'es' },
    ],
  },
]);
