// @ref LLP 0022#inspecting-a-streambatch-trace
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelInventory, propertyId } from './model-inventory.mjs';
import { runChecker } from '@0no-co/graphql-tla/checker';
import { assertPass } from './model-evidence.mjs';
import { witnessCases } from './model-witness-cases.mjs';

function load({ module, directory, configs = directory, settings = '' }) {
  const cfg = module.replace(/\.tla$/, '.cfg');
  const source = readFileSync(new URL(module, directory), 'utf8');
  const config = readFileSync(new URL(cfg, configs), 'utf8') + '\n' + settings + '\n';
  const properties = new Map();
  const base = [];
  for (const line of config.split('\n')) {
    const text = line.replace(/\\\*.*$/, '').trim();
    if (!text) continue;
    const [key, ...names] = text.split(/\s+/);
    if (/^(INVARIANTS?|PROPERT(?:Y|IES))$/.test(key)) {
      assert.ok(names.length, 'Expected one-line property list');
      for (const name of names) {
        assert.ok(!properties.has(name), 'Duplicate property ' + name);
        properties.set(name, key.startsWith('INVARIANT') ? 'INVARIANT' : 'PROPERTY');
      }
    } else {
      assert.match(text, /^(SPECIFICATION Spec|CHECK_DEADLOCK (TRUE|FALSE)|CONSTANTS? .+)$/);
      base.push(text);
    }
  }
  assert.ok(base.includes('SPECIFICATION Spec'));
  assert.match(source, /\n====\s*$/);
  const enabled = [...properties.keys()].filter(name => properties.get(name) === 'PROPERTY');
  return { module, cfg, source, config, base, properties, enabled };
}

function instrument(model, probe) {
  const { name, property, kind, type, trigger } = probe;
  assert.equal(model.properties.get(property), kind, `${kind} ${property} is not configured`);
  const formula = {
    state: `~(${trigger})`,
    action: `[][~(${trigger})]_${probe.variables}`,
    temporal: `[]<>~(${trigger})`,
  }[type];
  assert.ok(formula);
  const source = model.source.replace(/====\s*$/, () => `No${name} == ${formula}\n====\n`);
  const config = [...model.base, `${type === 'state' ? 'INVARIANT' : 'PROPERTY'} No${name}`, ''].join('\n');
  return { source, config };
}

export function inspectTrace({ name, type, inspect, disabled }, { status, output }) {
  assert.ok(!disabled, 'An excluded control cannot supply a witness');
  const temporal = type === 'temporal';
  const diagnostic = {
    state: `Invariant No${name} is violated.`,
    action: `Action property No${name} is violated.`,
    temporal: `Temporal property No${name} was violated.`,
  }[type];
  assert.equal(status, type === 'state' ? 12 : 13, 'Expected a probe violation');
  assert.deepEqual(output.match(/^Error:.*$/gm), [
    'Error: ' + diagnostic,
    temporal ? 'Error: The following behavior constitutes a counter-example:' : 'Error: The behavior up to this point is:',
  ]);
  const states = [];
  let stuttering = false;
  for (const block of output.split(/^State /m).slice(1)) {
    assert.ok(!stuttering, 'Unexpected state after stuttering');
    const [header, ...lines] = block.split('\n');
    const number = states.length + 1;
    if (header === number + ': Stuttering') {
      stuttering = true;
      continue;
    }
    const match = /^(\d+): <(.+?)(?: line \d+, .+)?>$/.exec(header);
    assert.equal(Number(match?.[1]), number, 'Missing or out-of-order state');
    const state = { action: match[2] };
    for (const line of lines) {
      const field = /^\/\\ (\w+) = (.+)$/.exec(line);
      if (field) state[field[1]] = field[2];
    }
    states.push(state);
  }
  assert.equal(states[0]?.action, 'Initial predicate', 'Missing initial state');
  assert.equal(stuttering, temporal, 'Expected a terminal stutter only for temporal evidence');
  if (temporal) {
    assert.match(output, /^Checking temporal properties for the complete state space/m);
    assert.match(output, /^State \d+: Stuttering\nFinished checking temporal properties/m);
  }
  inspect(states);
  return states.map(state => state.action);
}

async function run(checker, directory, model, input) {
  mkdirSync(directory);
  const cwd = realpathSync(directory);
  const source = join(cwd, model.module);
  const config = join(cwd, model.cfg);
  writeFileSync(source, input.source);
  writeFileSync(config, input.config);
  const result = await checker(['-workers', '1', '-config', model.cfg, model.module], { cwd });
  writeFileSync(join(cwd, 'output.txt'), result.output);
  assert.equal(result.output.match(/^Parsing file (.+)$/m)?.[1], source, 'Wrong model copy');
  assert.equal(readFileSync(source, 'utf8'), input.source, 'Changed model copy');
  assert.equal(readFileSync(config, 'utf8'), input.config, 'Changed scenario configuration');
  return result;
}

export async function runWitnesses(root, checker = runChecker) {
  const inventory = await modelInventory(fileURLToPath(new URL('../', import.meta.url)));
  const evidence = [];
  for (const entry of witnessCases) {
    const { module, scenario, probes } = entry;
    const label = `${module} (${scenario})`;
    const directory = join(root, module + '-' + scenario);
    mkdirSync(directory);
    const registered = inventory.get(module);
    assert.equal(registered?.settings[scenario], entry.settings ?? '', 'Unknown or changed scenario ' + label);
    const model = load(entry);
    const clean = await run(checker, join(directory, 'clean'), model, model);
    const count = assertPass(clean, label, module, model.enabled);
    for (const probe of probes) {
      const { name, property, kind, type, disabled } = probe;
      try {
        const paired = registered.properties.get(property);
        const id = propertyId(module, kind, property);
        assert.equal(paired?.id, id, 'Unknown witness target ' + id);
        const result = await run(checker, join(directory, name), model, instrument(model, probe));
        const record = { id, rule: paired.rule, module, scenario, kind, property, type, name, states: count };
        if (disabled) {
          const enabled = type === 'temporal' ? ['No' + name] : [];
          assert.equal(assertPass(result, name, module, enabled), count, 'Control changed the search');
          evidence.push({ ...record, control: true });
        } else {
          evidence.push({ ...record, actions: inspectTrace(probe, result) });
        }
      } catch (cause) {
        throw new Error(`${label} ${kind} ${property} (${name}): ${cause.message}`, { cause });
      }
    }
  }
  assert.ok(evidence.some(record => !record.control), 'No positive witnesses');
  return evidence;
}
