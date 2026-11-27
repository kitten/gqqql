import { runChecker } from '@0no-co/graphql-tla/checker';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import scheduleMutants from './breadth.mutants.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const oracle = new URL('specs/', import.meta.resolve('@0no-co/graphql-tla/package.json'));
const fixtures = readFileSync(new URL('Fixtures.tla', oracle), 'utf8');
const names = [...fixtures.matchAll(/^  (\w+) \|-> \[$/gm)].map(match => match[1]);
if (!names.length) throw new Error('The installed oracle has no recognized fixture entries');
const selected = process.argv.slice(2);
for (const name of selected) {
  if (!names.includes(name)) throw new Error(`Unknown fixture: ${name}`);
}

const scratch = mkdtempSync(join(tmpdir(), 'gqqql-breadth-'));
const module = 'BreadthConformance.tla';
const checks = ['INVARIANT WaveOrder', 'INVARIANT WholeBatch', 'PROPERTY Refines'];

async function check(name, properties) {
  writeFileSync(join(scratch, 'BreadthConformance.cfg'), [
    'SPECIFICATION Spec',
    'CHECK_DEADLOCK FALSE',
    `CONSTANT FixtureName = "${name}"`,
    ...properties,
    '',
  ].join('\n'));
  return runChecker(['-workers', '1', module], { cwd: scratch });
}

function assertPass(result, label) {
  if (result.status !== 0 || !result.output.includes('No error has been found')) {
    throw new Error(`${label}\n${result.output}`);
  }
}

try {
  for (const name of ['GraphQLResponse', 'Reference', 'Fixtures']) {
    const source = fileURLToPath(new URL(`${name}.tla`, oracle));
    symlinkSync(source, join(scratch, basename(source)));
  }
  for (const file of [module, 'BreadthSchedule.tla']) {
    copyFileSync(join(directory, file), join(scratch, file));
  }
  for (const name of selected.length ? selected : names) {
    const result = await check(name, checks);
    assertPass(result, name);
    console.log(`${name}: ${result.output.match(/[\d,]+ states generated, [\d,]+ distinct states found/)?.[0] ?? 'passed'}`);
  }

  const mutants = [
    ...scheduleMutants.map(mutant => ({ ...mutant, fixture: 'lists' })),
    {
      name: 'omit execution errors from the published response',
      file: module,
      fixture: 'leaves',
      property: 'Refines',
      find: "sentErrors' = errors",
      replace: "sentErrors' = <<>>",
    },
  ];
  for (const mutant of mutants) {
    const directive = checks.find(check => check.endsWith(` ${mutant.property}`));
    const target = join(scratch, mutant.file);
    const original = readFileSync(target, 'utf8');
    if (!original.includes(mutant.find)) throw new Error(`Missing mutation target: ${mutant.name}`);
    writeFileSync(target, original.replace(mutant.find, mutant.replace));
    const result = await check(mutant.fixture, [directive]);
    const violation = mutant.property === 'Refines'
      ? /Error: (?:Action property (?:Refines|line [^:]*of module GraphQLResponse)[^\n]* is violated|Temporal propert(?:y Refines was|ies were) violated)/
      : new RegExp(`Error: Invariant ${mutant.property} is violated`);
    if (result.status === 0 || !violation.test(result.output)) {
      throw new Error(`${mutant.name}: ${mutant.property} did not catch mutant\n${result.output}`);
    }
    assertPass(await check(mutant.fixture, checks.filter(check => check !== directive)), mutant.name);
    writeFileSync(target, original);
    console.log(`${mutant.fixture}: only ${mutant.property} caught ${mutant.name}`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
