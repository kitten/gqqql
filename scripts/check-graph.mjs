// @ref LLP 0003#dependency-graph
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const layers = [
  ['ast'],
  ['errors'],
  ['query-parser', 'schema-parser', 'printer', 'visitor'],
  ['schema'],
  ['values'],
  ['validation'],
  ['execution'],
  ['builder'],
  ['graphql-js'],
  ['runtime'],
];
const layerByName = new Map(
  layers.flatMap((names, layer) => names.map(name => [`@gqqql/${name}`, layer])),
);
const root = new URL('../', import.meta.url);
const testHelpers = fileURLToPath(new URL('verification/helpers/', root));
const directories = readdirSync(new URL('packages/', root), { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => `packages/${entry.name}`);
const errors = [];
const sections = ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies'];

function checkImports(directory, files, manifest) {
  const dependencies = {
    ...manifest.dependencies,
    ...manifest.optionalDependencies,
    ...manifest.peerDependencies,
  };
  const used = new Set();
  const source = fileURLToPath(new URL(`${directory}/src/`, root));
  const owner = dirname(source);
  for (const file of files) {
    if (!file.isFile() || !/\.[cm]?[jt]sx?$/.test(file.name)) continue;
    const path = resolve(file.parentPath, file.name);
    const location = relative(fileURLToPath(root), path).split(sep).join('/');
    const test = relative(source, path).split(sep).includes('__tests__');
    if (/\.test(?:-d)?\.ts$/.test(file.name)) {
      const module = file.name.split('.')[0] + '.ts';
      if (!file.parentPath.endsWith(sep + '__tests__') || !existsSync(resolve(file.parentPath, '..', module))) {
        errors.push(`${location}: put the suite in __tests__ beside ${module}`);
      }
    }
    if (file.name.endsWith('.bench.ts')) errors.push(`${location}: put Vitest benchmarks in bench/`);
    const declared = test ? { ...dependencies, ...manifest.devDependencies } : dependencies;
    const text = readFileSync(path, 'utf8');
    if (manifest.name === '@gqqql/builder' && !test) {
      const syntax = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      const checkSchemaAccess = node => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier?.text === '@gqqql/schema/internal') {
          const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
          if (ts.isExportDeclaration(node) && !bindings || bindings &&
              (ts.isNamespaceImport(bindings) || ts.isNamespaceExport(bindings) ||
              bindings.elements?.some(item => (item.propertyName ?? item.name).text === 'typeRef'))) {
            errors.push(`${location}: builder must not access schema/internal typeRef, including aliases/namespaces`);
          }
        }
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword &&
            node.arguments[0]?.text === '@gqqql/schema/internal') {
          errors.push(`${location}: builder must use named schema/internal imports without typeRef`);
        }
        ts.forEachChild(node, checkSchemaAccess);
      };
      checkSchemaAccess(syntax);
    }
    const { importedFiles } = ts.preProcessFile(text, true, true);
    for (const { fileName: specifier } of importedFiles) {
      if (specifier.startsWith('.')) {
        const target = resolve(dirname(path), specifier);
        if (!target.startsWith(owner + sep) && !(test && target.startsWith(testHelpers))) {
          errors.push(`${location}: use a declared package dependency for ${specifier}`);
        }
      }
      if (manifest.name === '@gqqql/builder' && !test &&
          (specifier === '@gqqql/schema' || /^@gqqql\/(?:query-parser|schema-parser)(?:\/|$)/.test(specifier))) {
        errors.push(`${location}: builder must use schema/internal and construct AST without parsers`);
      }
      if (specifier.startsWith('@gqqql/')) {
        const name = specifier.split('/').slice(0, 2).join('/');
        if (!test || !Object.hasOwn(dependencies, name)) used.add(name);
        if (name !== manifest.name && !Object.hasOwn(declared, name)) {
          errors.push(`${location}: undeclared workspace dependency ${name}`);
        }
      }
    }
  }
  for (const name of Object.keys({ ...dependencies, ...manifest.devDependencies })) {
    if (!name.startsWith('@gqqql/')) continue;
    if (!used.has(name)) errors.push(`${directory}: unused workspace dependency ${name}`);
    if (sections.filter(section => manifest[section]?.[name]).length > 1) {
      errors.push(`${directory}: duplicate workspace dependency ${name}`);
    }
  }
}

for (const directory of ['.', 'bench', 'verification', ...directories]) {
  const manifest = JSON.parse(readFileSync(new URL(`${directory}/package.json`, root), 'utf8'));
  const isLibrary = directory.startsWith('packages/');
  const sourceLayer = layerByName.get(manifest.name);
  if (isLibrary) {
    const expected = `@gqqql/${directory.slice('packages/'.length)}`;
    if (manifest.name !== expected || sourceLayer === undefined) {
      errors.push(`${directory}: expected ${expected} on a declared layer`);
    }
    const files = readdirSync(new URL(`${directory}/src/`, root), { recursive: true, withFileTypes: true });
    checkImports(directory, files, manifest);
  }

  for (const section of sections) {
    for (const [dependency, version] of Object.entries(manifest[section] ?? {})) {
      const target = version.match(/^(?:npm:|workspace:)((?:@[^/]+\/)?[^@]+)@/)?.[1] ?? dependency;
      if (dependency === 'graphql' || target === 'graphql') {
        if (directory !== 'bench' && !(directory === 'packages/graphql-js' && section === 'devDependencies')) {
          errors.push(`${directory}: ${section} cannot declare ${dependency}`);
        }
      }
      if (!isLibrary || !target.startsWith('@gqqql/')) continue;
      const targetLayer = layerByName.get(target);
      if (targetLayer === undefined || targetLayer >= sourceLayer) {
        errors.push(`${manifest.name}: ${target} must be on a lower layer`);
      }
    }
  }
}

for (const name of layers.flat()) {
  if (!directories.includes(`packages/${name}`)) errors.push(`Missing package ${name}`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Library package layers and source imports, and workspace GraphQL dependency restrictions passed.');
}
