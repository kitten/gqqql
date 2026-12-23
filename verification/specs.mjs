// @ref LLP 0022#model-runner
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { propertyId } from './model-inventory.mjs';
import { runMutantChecker } from './mutant-checker.mjs';
import { assertHandwrittenMutation, verifyCounterexample } from './mutant-trace.mjs';
import { assertMutantConfig, assertPass } from './model-evidence.mjs';

const args = process.argv.slice(2);
if (args.length > 1 || args.some(arg => !arg || arg.startsWith('-'))) {
  console.error('Usage: node specs.mjs [model-filter]');
  process.exit(1);
}
const { runChecker } = await import('@0no-co/graphql-tla/checker');
const packages = fileURLToPath(new URL('../packages/', import.meta.url));
const { compileSource, generatedHeader, checkGenerated } = await import('./model-artifacts.mjs');
const oracle = new URL('specs/', import.meta.resolve('@0no-co/graphql-tla/package.json'));
const propertySection = /^(INVARIANTS?|PROPERT(?:Y|IES))$/;
const configSection = /^(?:INIT|NEXT|SPECIFICATION|CONSTANTS?|STATE_CONSTRAINTS?|CONSTRAINTS?|ACTION_CONSTRAINTS?|SYMMETRY|VIEW|CHECK_DEADLOCK|ALIAS|POSTCONDITION|PERIODIC|REWARD)$/;
const filter = args[0]?.toLowerCase();
if (filter) console.log(`Partial model check (filter: ${args[0]})`);
const selected = name => !filter || name.toLowerCase().includes(filter);

function readConfig(text) {
  const properties = new Map();
  const rest = [];
  let keyword;
  for (const line of text.split('\n')) {
    const tokens = line.replace(/\\\*.*$/, '').trim().split(/\s+/).filter(Boolean);
    if (propertySection.test(tokens[0])) {
      keyword = tokens.shift();
    } else if (configSection.test(tokens[0])) {
      keyword = undefined;
    }
    if (keyword) {
      for (const name of tokens) {
        properties.set(name, keyword.startsWith('INVARIANT') ? 'INVARIANT' : 'PROPERTY');
      }
    } else {
      rest.push(line);
    }
  }
  return { properties, rest };
}

async function checkDirectory(directory) {
  const files = readdirSync(directory).sort();
  const checks = files.includes('oracle.checks.mjs')
    ? (await import(pathToFileURL(join(directory, 'oracle.checks.mjs')).href)).default(oracle)
    : {};
  const models = new Map();
  const generatedBySource = new Map();

  for (const file of files.filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))) {
    const path = join(directory, file);
    const model = { ...compileSource(path, readFileSync(path, 'utf8')), source: file };
    generatedBySource.set(file, model);
    models.set(model.module, model);
  }
  for (const file of files.filter(file => file.endsWith('.tla'))) {
    const config = join(directory, file.replace(/\.tla$/, '.cfg'));
    if (readFileSync(join(directory, file), 'utf8').startsWith(generatedHeader)) {
      if (!models.has(file)) throw new Error(`${file}: generated module has no source`);
      continue;
    }
    if (!existsSync(config)) continue;
    models.set(file, { module: file, source: file, config: readFileSync(config, 'utf8') });
  }

  for (const cfg of files.filter(file => file.endsWith('.cfg'))) {
    const module = cfg.replace(/\.cfg$/, '.tla');
    if (!models.has(module)) throw new Error(`${cfg}: missing model ${module}`);
  }
  for (const module of Object.keys(checks)) {
    if (!models.has(module)) throw new Error(`No configured model for ${module}`);
  }

  const mutants = [];
  for (const file of files.filter(file => file.endsWith('.mutants.mjs'))) {
    const { default: definitions } = await import(pathToFileURL(join(directory, file)).href);
    for (const mutant of definitions) {
      const target = mutant.file ?? file.replace(/\.mutants\.mjs$/, '.ts');
      const sourceModel = generatedBySource.get(target);
      const module = mutant.module ?? sourceModel?.module ?? target;
      if (!models.has(module)) throw new Error(`${file}: no configured model for ${module}`);
      mutants.push({ ...mutant, target, module, sourceModel });
    }
  }

  let checked = 0;
  for (const model of models.values()) {
    if (!selected(model.source) && !selected(model.module)) continue;
    const cfg = model.module.replace(/\.tla$/, '.cfg');
    if (model.tla !== undefined) {
      checkGenerated(join(directory, model.module), model.tla);
      checkGenerated(join(directory, cfg), model.config);
    }
    await checkModel(directory, model, checks[model.module], mutants.filter(mutant => mutant.module === model.module));
    checked++;
  }
  return checked;
}

function propertyNames(properties, names = [...properties.keys()]) {
  return names.filter(name => properties.get(name) === 'PROPERTY');
}

async function checkModel(directory, model, options = {}, mutants) {
  const { properties, rest } = readConfig(model.config);
  if (!properties.size) throw new Error(`${model.module}: no configured properties`);
  const scenarios = Object.entries(options.scenarios ?? { default: '' });
  if (!scenarios.length) throw new Error(`${model.module}: no scenarios`);
  const scratch = mkdtempSync(join(tmpdir(), 'gqqql-spec-'));
  const cfg = 'Check.cfg';
  const previous = process.env.TLA_CHECKER;
  const breadth = model.module === 'BreadthConformance.tla' && process.env.TLA_BREADTH_CHECKER;
  if (breadth) process.env.TLA_CHECKER = breadth;
  try {
    cpSync(directory, scratch, { recursive: true });
    for (const name of options.imports ?? []) {
      symlinkSync(fileURLToPath(new URL(`${name}.tla`, oracle)), join(scratch, `${name}.tla`));
    }
    async function run(scenario, enabled, label, { checker = runChecker, replay = false } = {}) {
      writeFileSync(join(scratch, cfg), [
        ...rest.map(line => replay ? line.replace(/^SPECIFICATION Spec$/, 'SPECIFICATION ReplaySpec') : line),
        scenario,
        ...enabled.map(name => `${properties.get(name)} ${name}`),
        '',
      ].join('\n'));
      const trace = process.env.TLA_PROGRESS === '1';
      if (trace) console.log('Checking ' + label);
      const start = performance.now();
      const result = await checker(['-workers', '1', '-config', cfg, model.module], { cwd: scratch, stack: options.stack });
      if (trace) console.log(label + ': checker exit ' + result.status + ' in ' + Math.round(performance.now() - start) + ' ms');
      return result;
    }

    async function check(scenario, enabled, label) {
      assertPass(await run(scenario, enabled, label), label, model.module, propertyNames(properties, enabled));
    }

    const names = [...properties.keys()];
    for (const [name, scenario] of scenarios) {
      await check(scenario, names, `${model.module} (${name})`);
    }
    const caught = new Set();
    for (const mutant of mutants) {
      if (!properties.has(mutant.property)) throw new Error(`${model.module}: unknown property ${mutant.property}`);
      const scenario = mutant.scenario === undefined && scenarios.length === 1
        ? scenarios[0]
        : scenarios.find(([name]) => name === mutant.scenario);
      if (!scenario) throw new Error(`${mutant.name}: unknown scenario ${mutant.scenario}`);

      const target = join(scratch, mutant.target);
      if ((options.imports ?? []).some(name => mutant.target === `${name}.tla`)) {
        throw new Error(`${mutant.name}: mutation target is an installed oracle module`);
      }
      if (!mutant.sourceModel && !/^\w+\.tla$/.test(mutant.target)) {
        throw new Error(`${mutant.name}: expected a model source as mutation target`);
      }
      const original = readFileSync(target, 'utf8');
      if (!original.includes(mutant.find)) throw new Error(`${mutant.name}: mutation target text is missing`);
      const changed = original.replace(mutant.find, mutant.replace);
      const generated = target.endsWith('.ts') ? compileSource(target, changed) : undefined;
      if (generated) assertMutantConfig(mutant.sourceModel, generated, mutant.name);
      else assertHandwrittenMutation(original, changed, names, mutant.name);
      const changedFile = generated ? join(scratch, generated.module) : target;
      const originalModel = readFileSync(changedFile, 'utf8');
      writeFileSync(changedFile, generated?.tla ?? changed);
      const identity = {
        module: model.module,
        kind: properties.get(mutant.property),
        property: mutant.property,
        scenario: scenario[0],
      };
      const id = propertyId(identity.module, identity.kind, identity.property);
      const label = `${id} (${identity.scenario}): ${mutant.name}`;
      try {
        await verifyCounterexample(scratch, identity, replay =>
          run(scenario[1], [mutant.property], replay ? label + ' replay' : label, { checker: runMutantChecker, replay }),
        );
      } catch (error) {
        throw new Error(`${label}: ${error.message}`, { cause: error });
      }
      await check(scenario[1], names.filter(name => name !== mutant.property), `${mutant.name} without ${mutant.property}`);
      writeFileSync(changedFile, originalModel);
      caught.add(mutant.property);
    }
    const missing = names.filter(property => !caught.has(property));
    if (missing.length) throw new Error(`${model.module}: no mutant for ${missing.join(', ')}`);
    console.log(`${model.module}: ${scenarios.length} configurations passed, ${mutants.length} mutants isolated across ${caught.size} properties.`);
  } finally {
    if (breadth) {
      if (previous === undefined) delete process.env.TLA_CHECKER;
      else process.env.TLA_CHECKER = previous;
    }
    rmSync(scratch, { recursive: true, force: true });
  }
}

let checked = 0;
for (const entry of readdirSync(packages, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const directory = join(packages, entry.name, 'tla');
  if (existsSync(directory)) checked += await checkDirectory(directory);
}
for (const name of ['Mutation', 'Subscription']) {
  if (!selected(name)) continue;
  const scratch = mkdtempSync(join(tmpdir(), 'gqqql-oracle-'));
  const module = `${name}.tla`;
  try {
    symlinkSync(fileURLToPath(new URL(module, oracle)), join(scratch, module));
    const config = readFileSync(new URL(`./tla/${name}.cfg`, import.meta.url), 'utf8');
    writeFileSync(join(scratch, `${name}.cfg`), config);
    const { properties } = readConfig(config);
    const result = await runChecker(['-workers', '1', module], { cwd: scratch });
    const states = assertPass(result, `Pinned ${name}`, module, propertyNames(properties));
    console.log(`Pinned ${name}: ${states} distinct states found.`);
    checked++;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
if (!checked) throw new Error('No gqqql TLA+ models selected.');
