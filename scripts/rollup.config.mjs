import { readFileSync, rmSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import typescript from '@rollup/plugin-typescript';
import cjsCheck from 'rollup-plugin-cjs-check';
import { dts } from 'rollup-plugin-dts';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const tsconfig = './tsconfig.json';
const declarationOptions = { stripInternal: true, customConditions: [], rootDir: './src', preserveSymlinks: false };
const outputPath = path => {
  const file = posix.relative('dist', path);
  if (!file || file.startsWith('../')) throw new Error('Export targets must be files under dist/: ' + path);
  return file;
};
const byName = new Map();
for (const conditions of Object.values(manifest.exports)) {
  if (typeof conditions['gqqql-source'] !== 'string') continue;
  const entry = {
    input: conditions['gqqql-source'],
    esm: outputPath(conditions.import.default),
    cjs: outputPath(conditions.require.default),
    esmTypes: outputPath(conditions.import.types),
    cjsTypes: outputPath(conditions.require.types),
  };
  const name = entry.cjs.replace(/\.cjs$/, '');
  if (byName.has(name) && JSON.stringify(byName.get(name)) !== JSON.stringify(entry)) {
    throw new Error('Conflicting export targets: ' + name);
  }
  byName.set(name, entry);
}
const entries = [...byName.values()];
const inputs = Object.fromEntries([...byName].map(([name, entry]) => [name, entry.input]));
const dependencies = Object.keys({
  ...manifest.dependencies,
  ...manifest.optionalDependencies,
  ...manifest.peerDependencies,
});
const nodeAdapter = manifest.name === '@gqqql/runtime' ? resolve('src/node.ts') : undefined;
const external = (id, importer) =>
  (id.startsWith('node:') && nodeAdapter !== undefined && importer === nodeAdapter) ||
  dependencies.some(name => id === name || id.startsWith(name + '/'));
const onwarn = (warning, warn) => {
  if (warning.code === 'UNRESOLVED_IMPORT' ||
      warning.plugin === 'dts' && warning.message.includes('private shared type exports with no public re-export')) {
    throw new Error(warning.message);
  }
  if (warning.plugin === 'typescript' && /^TS\d+$/.test(warning.pluginCode ?? '')) {
    throw Object.assign(new Error(warning.message), warning);
  }
  warn(warning);
};
const relativeImport = (from, to) => {
  const path = posix.relative(posix.dirname(from), to);
  return path.startsWith('.') ? path : './' + path;
};
const reachable = (bundle, chunk, predicate, dynamic = false, seen = new Set()) => {
  if (seen.has(chunk.fileName)) return false;
  seen.add(chunk.fileName);
  return predicate(chunk) || (dynamic ? [...chunk.imports, ...chunk.dynamicImports] : chunk.imports).some(name =>
    bundle[name]?.type === 'chunk' && reachable(bundle, bundle[name], predicate, dynamic, seen));
};
const execution = manifest.name === '@gqqql/execution';
const shim = manifest.name === '@gqqql/graphql-js';
function groupByDirectory(inputs) {
  const groups = Object.groupBy(Object.entries(inputs), ([, file]) => posix.dirname(file));
  return Object.fromEntries(Object.values(groups).flat());
}
const sharedDeclarations = shim || execution || manifest.name === '@gqqql/builder';
const projectorSources = ['/src/projector.ts', '/src/resolver-values.ts'];
const projectorModule = id => projectorSources.some(source => id.endsWith(source));
const checkBoundaries = {
  name: 'package-chunk-boundaries',
  generateBundle(_options, bundle) {
    const chunks = Object.values(bundle).filter(item => item.type === 'chunk');
    if (execution) {
      const projector = chunks.find(chunk => chunk.name === 'projector');
      const modules = Object.keys(projector?.modules ?? {});
      if (!projector || modules.length !== projectorSources.length || !modules.every(projectorModule) ||
        !chunks.some(chunk => chunk.isEntry && reachable(bundle, chunk, item => item === projector)) ||
        projector.dynamicImports.length || projector.imports.some(file => bundle[file]?.type === 'chunk')) {
        this.error('The execution projector and resolver value checks must share a private chunk with no local runtime imports.');
      }
    }
    if (nodeAdapter) for (const chunk of chunks) {
      if (chunk.isEntry && chunk.facadeModuleId !== nodeAdapter && reachable(bundle, chunk,
        item => [...item.imports, ...item.dynamicImports].some(id => id.startsWith('node:')), true)) {
        this.error('Only the runtime/node entrypoint may load Node builtins.');
      }
    }
  },
};
function runtimeOutput(format) {
  return {
    dir: 'dist', format, sourcemap: true,
    ...(format === 'cjs' && { exports: 'named' }),
    entryFileNames: chunk => byName.get(chunk.name)[format === 'cjs' ? 'cjs' : 'esm'],
    chunkFileNames: format === 'cjs' ? '_chunks/[name]-[hash].cjs' : '_chunks/[name]-[hash].js',
    plugins: [...(format === 'cjs' ? [cjsCheck()] : []), checkBoundaries],
    ...(execution && {
      onlyExplicitManualChunks: true,
      manualChunks(id) {
        if (projectorModule(id)) return 'projector';
        if (id.endsWith('/src/operation-recipe.ts')) return 'operation-recipe';
      },
    }),
  };
}
const shimRuntimeIdentity = {
  name: 'shim-module-identity',
  generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk' || !chunk.isEntry) continue;
      const entry = byName.get(chunk.name);
      this.emitFile({
        type: 'asset', fileName: entry.esm,
        source: 'import implementation from ' + JSON.stringify(relativeImport(entry.esm, entry.cjs)) + ';\n' +
          chunk.exports.map(name => name === 'default' ? 'export default implementation.default;' :
            'export const ' + name + ' = implementation.' + name + ';').join('\n') + '\n',
      });
    }
  },
};
const declarationIdentity = {
  name: 'declaration-module-identity',
  generateBundle() {
    for (const entry of entries) this.emitFile({
      type: 'asset', fileName: entry.esmTypes,
      source: 'export * from ' + JSON.stringify(relativeImport(entry.esmTypes, entry.cjs)) + ';\n',
    });
  },
};

export default [{
  input: inputs,
  preserveEntrySignatures: 'strict',
  external, onwarn,
  plugins: [{ name: 'clean-output', buildStart() { rmSync('dist', { recursive: true, force: true }); } }, typescript({
    tsconfig, customConditions: [], rootDir: './src',
    noEmit: false, declaration: false, sourceMap: true,
    ...(execution && { isolatedModules: false, verbatimModuleSyntax: false, preserveConstEnums: false }),
  }), ...(shim ? [shimRuntimeIdentity] : [])],
  output: shim ? runtimeOutput('cjs') : [runtimeOutput('es'), runtimeOutput('cjs')],
}, {
  input: shim ? groupByDirectory(inputs) : inputs,
  preserveEntrySignatures: 'strict',
  external, onwarn,
  plugins: [dts({ tsconfig, compilerOptions: declarationOptions, respectExternal: true }),
    ...(sharedDeclarations ? [declarationIdentity] : [])],
  output: (sharedDeclarations ? ['cjsTypes'] : ['esmTypes', 'cjsTypes']).map(types => ({
    dir: 'dist', format: 'es',
    entryFileNames: chunk => byName.get(chunk.name)[types],
    chunkFileNames: types === 'cjsTypes' ? '_chunks/[name]-[hash].d.cts' : '_chunks/[name]-[hash].d.ts',
  })),
}];
