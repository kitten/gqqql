// @ref LLP 0023#checking-the-index
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseConfig, parseModule } from 'tla-ts-artifacts';
import ts from 'typescript';
import { checkGenerated, compileSource, generatedHeader } from './model-artifacts.mjs';

const read = file => readFileSync(file, 'utf8');
const standard = new Set(['Integers', 'Naturals', 'Sequences', 'FiniteSets', 'TLC']);
const installed = ['Mutation.tla', 'Subscription.tla'];
const configFile = module => module.replace(/\.tla$/, '.cfg');

export function propertyId(module, kind, name) {
  return `${module} ${kind} ${name}`;
}

function configured(text) {
  const { invariants, properties } = parseConfig(text);
  return [
    ...invariants.map(name => ({ name, kind: 'INVARIANT' })),
    ...properties.map(name => ({ name, kind: 'PROPERTY' })),
  ];
}

function annotations(file, text, ast) {
  const lines = text.split(/\r?\n/);
  const links = new Map();
  const pending = new Map();
  for (const [i, line] of lines.entries()) {
    if (!/[@]ref LLP 0023\b/.test(line)) continue;
    const match = file.endsWith('.ts')
      ? /^\s*\/\* [@]ref LLP 0023#([a-z0-9-]+) \*\/\s*$/.exec(line)
      : /^\s*\\\* [@]ref LLP 0023#([a-z0-9-]+)\s*$/.exec(line);
    if (!match) throw new Error(`${file}:${i + 1}: malformed rule reference`);
    pending.set(i + 1, match[1]);
  }

  function record(index, name) {
    if (links.has(name)) throw new Error(`${file}: duplicate definition for ${name}`);
    links.set(name, pending.get(index));
  }

  if (file.endsWith('.ts')) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
    for (const node of source.statements) {
      if (!node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      const index = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
      if (ts.isFunctionDeclaration(node)) record(index, node.name.text);
      else if (ts.isVariableStatement(node) && node.declarationList.declarations.length === 1) {
        record(index, node.declarationList.declarations[0].name.getText(source));
      } else continue;
      pending.delete(index);
    }
  } else if (file.endsWith('.cfg')) {
    for (const index of pending.keys()) {
      const group = configured(lines[index] ?? '');
      for (const { name } of group) record(index, name);
      if (group.length) pending.delete(index);
    }
  } else {
    for (const def of ast.definitions) {
      const index = def.location.line - 1;
      record(index, def.name);
      pending.delete(index);
    }
  }
  for (const [line, rule] of pending) throw new Error(`${file}:${line}: detached link to ${rule}`);
  return links;
}

function loadModule(module, text, source, editable) {
  const ast = parseModule(text);
  if (module !== ast.name + '.tla') throw new Error(`${module}: declares MODULE ${ast.name}`);
  const links = source ? annotations(source, editable, ast) : new Map();
  return { module, ast, source, editable, generated: text.startsWith(generatedHeader), links, used: new Set() };
}

function localModules(directory, files) {
  const modules = new Map();
  for (const file of files.filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
    const path = join(directory, file);
    const text = read(path);
    const { module, tla, config } = compileSource(path, text);
    if (modules.has(module)) throw new Error(`${module}: multiple editable sources`);
    checkGenerated(join(directory, module), tla);
    checkGenerated(join(directory, configFile(module)), config);
    modules.set(module, loadModule(module, tla, file, text));
  }
  for (const module of files.filter(f => f.endsWith('.tla'))) {
    if (modules.has(module)) continue;
    const text = read(join(directory, module));
    if (text.startsWith(generatedHeader)) throw new Error(`${module}: no editable source`);
    modules.set(module, loadModule(module, text, module, text));
  }
  return modules;
}

function* qualifiedReferences(node) {
  if (!node || typeof node !== 'object') return;
  const symbol = node.kind === 'Identifier' ? node.name : node.operator;
  if (typeof symbol === 'string' && symbol.includes('!')) yield symbol;
  for (const child of Object.values(node)) yield* qualifiedReferences(child);
}

function dependencies(model, modules) {
  const loaded = new Set();
  const loading = new Set();
  function visit(current) {
    if (loaded.has(current)) return;
    if (loading.has(current)) throw new Error(`${current.module}: circular module import`);
    loading.add(current);
    const { ast, module } = current;
    function lookup(name) {
      const dependency = modules.get(name + '.tla');
      if (!dependency) throw new Error(`${module}: missing import ${name}`);
      visit(dependency);
      return dependency;
    }
    for (const name of ast.extends) if (!standard.has(name)) lookup(name);
    const instances = new Map(ast.instances.map(i => [i.name, lookup(i.module)]));
    if (current.source) {
      for (const ref of new Set(qualifiedReferences(ast.definitions))) {
        const [alias, name] = ref.split('!');
        const target = instances.get(alias);
        if (!target || !target.ast.definitions.some(d => !d.isLocal && d.name === name)) {
          throw new Error(`${module}: missing imported operator ${ref}`);
        }
      }
    }
    loading.delete(current);
    loaded.add(current);
  }
  visit(model);
  return loaded;
}

function definition(model, modules, name) {
  const owners = new Set();
  function visit(current) {
    if (current.ast.definitions.some(d =>
      d.name === name && d.kind === 'Operator' && !d.params.length && !d.isLocal
    )) owners.add(current);
    for (const parent of current.ast.extends) {
      if (!standard.has(parent)) visit(modules.get(parent + '.tla'));
    }
  }
  visit(model);
  if (owners.size !== 1) throw new Error(`${model.module}: expected one visible definition of ${name}, found ${owners.size}`);
  return [...owners][0];
}

function inventoryModel(model, config, options, modules, inventory) {
  const { module } = model;
  if (inventory.has(module)) throw new Error(`${module}: duplicate configured module`);
  const loaded = dependencies(model, modules);
  const settings = options.scenarios ?? { default: '' };
  const scenarios = Object.keys(settings);
  if (!scenarios.length) throw new Error(`${module}: no scenarios`);
  for (const [scenario, extra] of Object.entries(settings)) {
    if (!/^[\w-]+$/.test(scenario) || typeof extra !== 'string' || configured(extra).length) {
      throw new Error(`${module}: invalid scenario settings for ${scenario}`);
    }
  }

  const properties = new Map();
  for (const { kind, name } of configured(config)) {
    const id = propertyId(module, kind, name);
    if (properties.has(name)) throw new Error(`${id}: duplicate configured property`);
    const owner = definition(model, modules, name);
    const rule = owner.links.get(name);
    if (!rule) throw new Error(`${id}: missing rule link in ${owner.source ?? configFile(module)}`);
    owner.used.add(name);
    properties.set(name, {
      id, module, kind, name, rule, definition: owner.module,
      source: owner.source ?? configFile(module), scenarios, mutants: [],
    });
  }
  if (!properties.size) throw new Error(`${module}: no configured properties`);
  const sources = [...loaded].map(({ module, source, generated }) => ({
    module, source: source ?? module, installed: !source, generated,
  }));
  inventory.set(module, {
    module, config: configFile(module), sources, settings, scenarios, properties, installed: !model.source,
  });
  return loaded;
}

function checkLinks(model) {
  for (const [name, rule] of model.links) {
    if (rule && !model.used.has(name)) {
      throw new Error(`${model.module}: unconfigured definition ${name} links to ${rule}`);
    }
  }
}

async function scanDirectory(directory, oracle, inventory) {
  const files = readdirSync(directory).sort();
  const readDefault = async file => (await import(pathToFileURL(join(directory, file)).href)).default;
  const checks = files.includes('oracle.checks.mjs') ? (await readDefault('oracle.checks.mjs'))(oracle) : {};
  const local = localModules(directory, files);
  const drivers = new Map();
  const bySource = new Map([...local.values()].map(model => [model.source, model]));

  for (const cfg of files.filter(file => file.endsWith('.cfg'))) {
    const module = cfg.replace(/\.cfg$/, '.tla');
    const model = local.get(module);
    if (!model) throw new Error(`${cfg}: missing model ${module}`);
    const options = checks[module] ?? {};
    const modules = new Map(local);
    for (const name of options.imports ?? []) {
      const file = name + '.tla';
      if (modules.has(file)) throw new Error(`${module}: duplicate import ${file}`);
      modules.set(file, loadModule(file, read(new URL(file, oracle))));
    }
    const loaded = inventoryModel(model, read(join(directory, cfg)), options, modules, inventory);
    for (const imported of options.imports ?? []) {
      if (!loaded.has(modules.get(imported + '.tla'))) throw new Error(`${module}: unused import ${imported}`);
    }
    drivers.set(module, loaded);
  }
  for (const module of Object.keys(checks)) {
    if (!drivers.has(module)) throw new Error(`${module}: options without a configuration`);
  }

  for (const file of files.filter(f => f.endsWith('.mutants.mjs'))) {
    for (const mutant of await readDefault(file)) {
      const target = mutant.file ?? file.replace(/\.mutants\.mjs$/, '.ts');
      const source = bySource.get(target);
      const module = mutant.module ?? source?.module ?? target;
      if (!source || !drivers.get(module)?.has(source)) {
        throw new Error(`${file}: ${target} is not an editable dependency of ${module}`);
      }
      const property = inventory.get(module).properties.get(mutant.property);
      if (!property) throw new Error(`${module}: unknown mutant property ${mutant.property}`);
      const { scenarios, mutants, id } = property;
      if (mutant.scenario === undefined && scenarios.length > 1) {
        throw new Error(`${id}: ${mutant.name} needs a scenario from ${scenarios.join(', ')}`);
      }
      const scenario = mutant.scenario === undefined ? scenarios[0] : mutant.scenario;
      if (!scenarios.includes(scenario)) throw new Error(`${id}: unknown mutant scenario ${scenario}`);
      if (!mutant.find || !source.editable.includes(mutant.find)) throw new Error(`${id}: missing mutation target text in ${target}`);
      mutants.push({ name: mutant.name, scenario, target });
    }
  }
  for (const module of drivers.keys()) {
    for (const { id, mutants } of inventory.get(module).properties.values()) {
      if (!mutants.length) throw new Error(`${id}: missing mutant`);
    }
  }
  for (const model of local.values()) {
    checkLinks(model);
    if (![...drivers.values()].some(deps => deps.has(model))) throw new Error(`${model.module}: unused module`);
  }
}

export async function modelInventory(root, oracle = new URL('specs/', import.meta.resolve('@0no-co/graphql-tla/package.json'))) {
  const inventory = new Map();
  const packages = join(root, 'packages');
  for (const entry of readdirSync(packages, { withFileTypes: true })) {
    const directory = join(packages, entry.name, 'tla');
    if (entry.isDirectory() && existsSync(directory)) await scanDirectory(directory, oracle, inventory);
  }
  const directory = join(root, 'verification/tla');
  for (const file of readdirSync(directory).filter(f => f.endsWith('.cfg'))) {
    if (!installed.some(module => configFile(module) === file)) throw new Error(`${file}: unknown installed configuration`);
  }
  for (const module of installed) {
    const config = read(join(directory, configFile(module)));
    const model = loadModule(module, read(new URL(module, oracle)));
    model.links = annotations(configFile(module), config);
    inventoryModel(model, config, {}, new Map(), inventory);
    checkLinks(model);
  }
  return inventory;
}
