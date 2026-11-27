import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import typescript from '@rollup/plugin-typescript';
import cjsCheck from 'rollup-plugin-cjs-check';
import { dts } from 'rollup-plugin-dts';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const entries = [...new Map(Object.values(manifest.exports).map(conditions => [conditions.source, conditions])).values()].map(conditions => ({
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

function declarations({ input, esmTypes, cjsTypes }) {
  return {
    input,
    external: externalFor(input),
    onwarn,
    plugins: [dts({ respectExternal: true })],
    output: [
      { file: esmTypes, format: 'es' },
      { file: cjsTypes, format: 'es' },
    ],
  };
}

const shim = manifest.name === '@gqqql/graphql-js';
const shimEntries = Object.fromEntries(entries.map(entry =>
  [entry.cjs.slice('./dist/'.length, -'.cjs'.length), entry.input]));
const builds = shim ? [{
  input: shimEntries,
  external: externalFor(),
  onwarn,
  plugins: [
    typescript({ noEmit: false, declaration: false, sourceMap: true }),
    {
      name: 'shim-module-identity',
      generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk' || !chunk.isEntry) continue;
          const module = JSON.stringify('./' + posix.basename(chunk.fileName));
          this.emitFile({
            type: 'asset',
            fileName: chunk.fileName.replace(/\.cjs$/, '.js'),
            source: 'import implementation from ' + module + ';\n' +
              chunk.exports.map(name => 'export const ' + name + ' = implementation.' + name + ';').join('\n') + '\n',
          });
        }
      },
    },
  ],
  output: { dir: 'dist', entryFileNames: '[name].cjs', chunkFileNames: '_chunks/[name]-[hash].cjs',
    format: 'cjs', exports: 'named', sourcemap: true, plugins: [cjsCheck()] },
}] : entries.map(({ input, esm, cjs }) => ({
    input,
    external: externalFor(input),
    onwarn,
    plugins: [typescript({ noEmit: false, declaration: false, sourceMap: true })],
    output: [
      { file: esm, format: 'es', sourcemap: true },
      { file: cjs, format: 'cjs', exports: 'named', sourcemap: true, plugins: [cjsCheck()] },
    ],
}));

const typeBuilds = shim ? [{
  input: shimEntries,
  external: externalFor(),
  onwarn,
  plugins: [
    dts({ respectExternal: true }),
    {
      name: 'shim-declaration-identity',
      generateBundle() {
        for (const entry of entries) {
          this.emitFile({
            type: 'asset',
            fileName: entry.esmTypes.slice('./dist/'.length),
            source: 'export * from ' + JSON.stringify('./' + posix.basename(entry.cjs)) + ';\n',
          });
        }
      },
    },
  ],
  output: { dir: 'dist', entryFileNames: '[name].d.cts', chunkFileNames: '_chunks/[name]-[hash].d.cts', format: 'es' },
}] : entries.map(declarations);

export default [...builds, ...typeBuilds];
