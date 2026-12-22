// @ref LLP 0023#checking-the-index
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelInventory, propertyId } from './model-inventory.mjs';

function readIndex(text) {
  const scenarios = new Map();
  const targets = new Map();
  const rules = new Set();
  let section, rule, paired, fence;
  function finish() {
    if (rule && !paired) throw new Error(`${rule}: unpaired rule`);
    rule = paired = undefined;
  }

  for (const line of text.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (fence) continue;
    if (line.startsWith('## ')) {
      finish();
      section = line.slice(3);
    } else if (section === 'Rules' && line.startsWith('### ')) {
      finish();
      if (!/^### [A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/.test(line)) throw new Error(`Invalid rule heading: ${line}`);
      rule = line.slice(4).toLowerCase().replaceAll(' ', '-');
      if (rules.has(rule)) throw new Error(`${rule}: duplicate rule`);
      rules.add(rule);
    } else if (line.startsWith('- ') && (section === 'Rules' || section === 'Scenarios')) {
      if (section === 'Scenarios') {
        const match = /^- `(\w+\.tla)` ([\w-]+(?: [\w-]+)*)$/.exec(line);
        if (!match) throw new Error(`Invalid scenario list: ${line}`);
        const [, module, names] = match;
        if (scenarios.has(module)) throw new Error(`${module}: duplicate scenario list`);
        scenarios.set(module, names.split(' '));
        continue;
      }
      if (!rule) throw new Error(`Missing rule heading for ${line}`);
      if (line === '- prose-only' && !paired) {
        paired = 'prose-only';
        continue;
      }
      const match = /^- `(\w+\.tla) (INVARIANT|PROPERTY) (\w+(?: \w+)*)`$/.exec(line);
      if (!match || paired === 'prose-only') throw new Error(`${rule}: invalid pairing ${line}`);
      paired = 'model';
      const [, module, kind, names] = match;
      for (const name of names.split(' ')) {
        const id = propertyId(module, kind, name);
        if (targets.has(id)) throw new Error(`${id}: duplicate ownership by ${targets.get(id)} and ${rule}`);
        targets.set(id, rule);
      }
    }
  }
  finish();
  if (!targets.size) throw new Error('Empty model property index');
  return { scenarios, targets, rules };
}

export function checkPairing(text, inventory) {
  const { scenarios, targets, rules } = readIndex(text);
  let properties = 0, configurations = 0, mutants = 0;
  for (const { module, scenarios: actual, properties: entries } of inventory.values()) {
    const expected = scenarios.get(module) ?? ['default'];
    if (expected.toSorted().join(' ') !== actual.toSorted().join(' ')) {
      throw new Error(`${module}: expected scenarios ${expected}, found ${actual}`);
    }
    scenarios.delete(module);
    configurations += actual.length;
    for (const { id, rule, source, mutants: controls } of entries.values()) {
      if (!targets.has(id)) throw new Error(`${id}: ${rule} does not list this property`);
      if (targets.get(id) !== rule) {
        throw new Error(`${id}: expected backlink to ${targets.get(id)}, found ${rule} in ${source}`);
      }
      targets.delete(id);
      properties++;
      mutants += controls.length;
    }
  }
  for (const module of scenarios.keys()) throw new Error(`${module}: scenarios without a model`);
  for (const [id, rule] of targets) throw new Error(`${rule}: missing configured property ${id}`);
  return { rules: rules.size, properties, configurations, mutants };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  try {
    if (process.argv.length !== 2) throw new Error('Usage: node verification/model-pairing.mjs');
    const index = readFileSync(join(root, 'llp/0023-model-pairing.guide.md'), 'utf8');
    const result = checkPairing(index, await modelInventory(root));
    console.log(`Checked ${result.rules} rules, ${result.properties} properties, ${result.configurations} configurations and ${result.mutants} mutant assignments.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
