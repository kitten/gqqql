import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import typescript from '@rollup/plugin-typescript';
import cjsCheck from 'rollup-plugin-cjs-check';
import { dts } from 'rollup-plugin-dts';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const tsconfig = './tsconfig.json';
const declarationOptions = { customConditions: [], rootDir: "./src", preserveSymlinks: false };
const entries = [...new Map(Object.values(manifest.exports).map(conditions => [conditions['gqqql-source'], conditions])).values()].map(conditions => ({
  input: conditions['gqqql-source'],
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
  if (warning.plugin === 'typescript' && /^TS\d+$/.test(warning.pluginCode ?? '')) {
    throw Object.assign(new Error(warning.message), warning);
  }
  warn(warning);
};

function declarations({ input, esmTypes, cjsTypes }) {
  return {
    input,
    external: externalFor(input),
    onwarn,
    plugins: [dts({ tsconfig, compilerOptions: declarationOptions, respectExternal: true })],
    output: [
      { file: esmTypes, format: 'es' },
      { file: cjsTypes, format: 'es' },
    ],
  };
}

const shim = manifest.name === '@gqqql/graphql-js';
const execution = manifest.name === '@gqqql/execution';
const projectorSources = ['/src/projector.ts', '/src/resolver-values.ts'];
const projectorModule = id => projectorSources.some(source => id.endsWith(source));
const checkProjectorChunk = {
  name: 'execution-projector-chunk',
  generateBundle(_options, bundle) {
    const chunks = Object.values(bundle).filter(item => item.type === 'chunk');
    const projector = chunks.find(chunk => chunk.name === 'projector');
    const modules = Object.keys(projector?.modules ?? {});
    if (!projector || modules.length !== projectorSources.length || !modules.every(projectorModule) ||
      !chunks.some(chunk => chunk.isEntry && chunk.imports.includes(projector.fileName)) ||
      projector.dynamicImports.length || projector.imports.some(file => bundle[file]?.type === 'chunk')) {
      this.error('The execution projector and resolver value checks must share a private chunk with no local runtime imports.');
    }
  },
};

function runtimeOutput(file, format) {
  const output = format === 'cjs'
    ? { format, exports: 'named', sourcemap: true, plugins: [cjsCheck()] }
    : { format, sourcemap: true };
  if (!execution) return { ...output, file };
  return {
    ...output,
    plugins: [...(output.plugins ?? []), checkProjectorChunk],
    dir: posix.dirname(file),
    entryFileNames: posix.basename(file),
    chunkFileNames: format === 'cjs' ? '_chunks/[name]-[hash].cjs' : '_chunks/[name]-[hash].js',
    onlyExplicitManualChunks: true,
    manualChunks(id) {
      if (projectorModule(id)) return 'projector';
      if (id.endsWith('/src/operation-recipe.ts')) return 'operation-recipe';
    },
  };
}

const shimEntries = Object.fromEntries(entries.map(entry =>
  [entry.cjs.slice('./dist/'.length, -'.cjs'.length), entry.input]));
const builds = shim ? [{
  input: shimEntries,
  external: externalFor(),
  onwarn,
  plugins: [
    typescript({ tsconfig, customConditions: [], rootDir: "./src", noEmit: false, declaration: false, sourceMap: true }),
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
    plugins: [typescript({
      tsconfig,
      customConditions: [],
      rootDir: "./src",
      noEmit: false,
      declaration: false,
      sourceMap: true,
      ...(execution && { isolatedModules: false, verbatimModuleSyntax: false, preserveConstEnums: false }),
    })],
    output: [runtimeOutput(esm, 'es'), runtimeOutput(cjs, 'cjs')],
}));

const typeBuilds = shim ? [{
  input: shimEntries,
  external: externalFor(),
  onwarn,
  plugins: [
    dts({ tsconfig, compilerOptions: declarationOptions, respectExternal: true }),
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
