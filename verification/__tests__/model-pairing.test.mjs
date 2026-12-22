// @ref LLP 0023#checking-the-index
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { modelInventory } from '../model-inventory.mjs';
import { checkPairing } from '../model-pairing.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const index = readFileSync(join(root, 'llp/0023-model-pairing.guide.md'), 'utf8');
let inventory;

beforeAll(async () => {
  inventory = await modelInventory(root);
});

test('pairs the full tree including shared operators, local wrappers and installed checks', () => {
  const { properties, mutants } = checkPairing(index, inventory);
  expect(properties).toBeGreaterThan(0);
  expect(mutants).toBeGreaterThan(0);
  const property = (module, name) => inventory.get(module).properties.get(name);
  expect(property('BreadthConformance.tla', 'WaveOrder')).toMatchObject({
    id: 'BreadthConformance.tla INVARIANT WaveOrder',
    definition: 'BreadthSchedule.tla',
    mutants: [expect.objectContaining({ target: 'BreadthSchedule.tla', scenario: 'lists' })],
  });
  expect(property('SdlBuildTypeSystem.tla', 'referencesAgree')).toMatchObject({
    source: 'sdl-build.ts', definition: 'SdlBuild.tla',
  });
  expect(property('SdlBuildTypeSystem.tla', 'RootsAgreeWithTypeSystem')).toMatchObject({
    definition: 'SdlBuildTypeSystem.tla', mutants: [expect.objectContaining({ target: 'sdl-build.ts' })],
  });
  expect(inventory.get('SdlBuildTypeSystem.tla').sources).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: 'sdl-build.ts', module: 'SdlBuild.tla', generated: true }),
    expect.objectContaining({ source: 'TypeSystem.tla', installed: true }),
  ]));
  expect(property('IncrementalStream.tla', 'Observations')).toMatchObject({
    kind: 'PROPERTY', definition: 'IncrementalStream.tla', scenarios: ['nonNull', 'nullable'],
  });
  expect(property('Subscription.tla', 'nothingAfterClose')).toMatchObject({
    kind: 'PROPERTY', source: 'Subscription.cfg', mutants: [],
  });
  expect(inventory.get('Mutation.tla').installed).toBe(true);
  expect(inventory.get('IncrementalDefer.tla').properties.has('InitialSent')).toBe(false);
});

test.each([
  ['Breadth.tla INVARIANT WaveOrder WholeBatch', 'Breadth.tla INVARIANT WaveOrder', 'does not list'],
  ['Breadth.tla INVARIANT WaveOrder', 'Breadth.tla PROPERTY WaveOrder', 'does not list'],
  ['Breadth.tla INVARIANT WaveOrder', 'Breadth.tla INVARIANT Renamed', 'does not list'],
  ['Breadth.tla INVARIANT WaveOrder', 'Breadth.tla INVARIANT WaveOrder WaveOrder', 'duplicate ownership'],
  ['### Ready waves', '### Different rule', 'expected backlink'],
  ['### Ready waves', '### Response refinement', 'duplicate rule'],
  ['- prose-only', '', 'unpaired rule'],
  ['- prose-only', '~~~md\n- prose-only\n~~~', 'unpaired rule'],
  ['- prose-only', '- prose-only\n- `MadeUp.tla PROPERTY Foo`', 'invalid pairing'],
  ['- prose-only', '- `MadeUp.tla PROPERTY Foo`', 'missing configured property'],
  ['StreamBatch.tla` nonNull nullable', 'StreamBatch.tla` nonNull', 'expected scenarios'],
])('rejects stale index entry %s changed to %s', (from, to, message) => {
  expect(() => checkPairing(index.replace(from, to), inventory)).toThrow(message);
});

let scratch;
afterEach(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = undefined;
});

function fixture(files = ['Breadth.tla', 'Breadth.cfg', 'BreadthSchedule.tla', 'breadth.mutants.mjs']) {
  const base = join(root, '.scratch');
  mkdirSync(base, { recursive: true });
  scratch = mkdtempSync(join(base, 'model-pairing-'));
  const directory = join(scratch, 'packages/execution/tla');
  mkdirSync(directory, { recursive: true });
  cpSync(join(root, 'verification/tla'), join(scratch, 'verification/tla'), { recursive: true });
  for (const file of files) cpSync(join(root, 'packages/execution/tla', file), join(directory, file));
  return (file, from, to) => {
    const path = join(directory, file);
    const text = readFileSync(path, 'utf8');
    expect(text.replace(from, to)).not.toBe(text);
    writeFileSync(path, text.replace(from, to));
  };
}

test('the index still requires a driver property removed from both configuration and mutants', async () => {
  const edit = fixture();
  edit('Breadth.cfg', ' WholeBatch', '');
  edit('breadth.mutants.mjs', '];', '].slice(0, 1);');
  await expect(modelInventory(scratch)).rejects.toThrow('unconfigured definition WholeBatch');
  edit('BreadthSchedule.tla', /[^\n]*#ready-waves\nWholeBatch/, 'WholeBatch');
  const reduced = await modelInventory(scratch);
  const excerpt = '## Rules\n### Ready waves\n- `Breadth.tla INVARIANT WaveOrder WholeBatch`';
  reduced.delete('Mutation.tla');
  reduced.delete('Subscription.tla');
  expect(() => checkPairing(excerpt, reduced)).toThrow('missing configured property Breadth.tla INVARIANT WholeBatch');
});

test.each([
  ['BreadthSchedule.tla', /[^\n]*#ready-waves\nWaveOrder/, 'WaveOrder', 'missing rule link'],
  ['BreadthSchedule.tla', 'WaveOrder ==', 'Renamed ==', 'definition of WaveOrder'],
  ['Breadth.tla', 'EXTENDS BreadthSchedule', 'EXTENDS Absent', 'missing import Absent'],
  ['BreadthSchedule.tla', 'EXTENDS Integers', 'EXTENDS Breadth', 'circular module import'],
  ['Breadth.cfg', 'WholeBatch', 'WholeBatch WaveOrder', 'duplicate configured property'],
  ['breadth.mutants.mjs', '];', '].slice(0, 1);', 'missing mutant'],
  ['breadth.mutants.mjs', "property: 'WholeBatch'", "property: 'Absent'", 'unknown mutant property'],
  ['breadth.mutants.mjs', "property: 'WholeBatch'", "property: 'WholeBatch', scenario: 'other'", 'unknown mutant scenario'],
  ['breadth.mutants.mjs', "file: 'BreadthSchedule.tla'", "file: 'Mutation.tla'", 'editable dependency'],
])('rejects a broken %s with %s', async (file, from, to, message) => {
  fixture()(file, from, to);
  await expect(modelInventory(scratch)).rejects.toThrow(message);
});

test('checks the editable TypeScript backlink even when the generated artifacts match', async () => {
  const edit = fixture(['cancel.ts', 'Cancel.tla', 'Cancel.cfg', 'cancel.mutants.mjs']);
  edit('cancel.ts', /[^\n]*#iterator-cancellation[^\n]*\n/, '');
  await expect(modelInventory(scratch)).rejects.toThrow('Cancel.tla INVARIANT abortScope: missing rule link');
  edit('Cancel.cfg', ' abortScope', '');
  await expect(modelInventory(scratch)).rejects.toThrow('Cancel.cfg is missing or stale');
});

test('the installed mutant exemption still requires definitions and inverse links', async () => {
  fixture([]);
  const path = join(scratch, 'verification/tla/Mutation.cfg');
  const config = readFileSync(path, 'utf8');
  writeFileSync(path, config.replace('noLostUpdates', 'noSuchCheck'));
  await expect(modelInventory(scratch)).rejects.toThrow('definition of noSuchCheck');
  writeFileSync(path, config.replace(/[^\n]*#serial-mutation-effects\n/, ''));
  await expect(modelInventory(scratch)).rejects.toThrow('Mutation.tla INVARIANT noLostUpdates: missing rule link');
});

test('multiple scenarios require an explicit choice for every mutant', async () => {
  fixture();
  writeFileSync(join(scratch, 'packages/execution/tla/oracle.checks.mjs'),
    "export default () => ({ 'Breadth.tla': { scenarios: { one: '', two: '' } } });");
  await expect(modelInventory(scratch)).rejects.toThrow('needs a scenario from one, two');
});

test('a bridge cannot rely on an absent operator in a staged oracle', async () => {
  const edit = fixture(['BreadthConformance.tla', 'BreadthConformance.cfg', 'BreadthSchedule.tla']);
  edit('BreadthConformance.tla', 'Contract!Spec', 'Contract!Absent');
  writeFileSync(join(scratch, 'packages/execution/tla/oracle.checks.mjs'),
    "export default () => ({ 'BreadthConformance.tla': { imports: ['Fixtures', 'GraphQLResponse', 'Reference'] } });");
  await expect(modelInventory(scratch)).rejects.toThrow('missing imported operator Contract!Absent');
});
