// @ref LLP 0022#model-runner
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { actionProperties } from '../model-evidence.mjs';
import { runMutantChecker } from '../mutant-checker.mjs';
import { assertHandwrittenMutation, readCounterexample, verifyCounterexample } from '../mutant-trace.mjs';

const identity = { module: 'Test.tla', kind: 'PROPERTY', property: 'Settles', scenario: 'toggle' };
const model = { modules: new Set(['Test.tla']), variables: ['x'] };
const temporal = `Semantic processing of module Test
Checking temporal properties for the complete state space with 2 total distinct states
Error: Temporal properties were violated.

Error: The following behavior constitutes a counter-example:

State 1: <Initial predicate>
x = 0

State 2: <Next line 5, col 9 to line 5, col 18 of module Test>
x = 1

Back to state 1: <Next line 5, col 9 to line 5, col 18 of module Test>

Finished checking temporal properties in 00s
3 states generated, 2 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 2.
Finished in 00s`;

test('a single unnamed temporal failure still needs a completed check and a cycle', () => {
  function read(output, status = 13, target = identity) {
    return readCounterexample({ status, output }, target, model);
  }
  expect(read(temporal).loop).toBe(1);
  expect(read(temporal.replace(/^Back to .+$/m, 'State 3: Stuttering')).loop).toBe(0);
  for (const status of [null, 0, 1, 12, 124, 137]) expect(() => read(temporal, status)).toThrow();
  expect(() => read(temporal, 13, { ...identity, kind: 'INVARIANT' })).toThrow();
  for (const output of [
    temporal.replace('Temporal properties were', 'Temporal property Unrelated was'),
    temporal.replace('module Test', 'module Other'),
    temporal.replace('State 2:', 'State 3:'),
    temporal.replace('x = 1', 'y = 1'),
    temporal.replace('Back to state 1', 'Back to state 3'),
    temporal.replace(/^Back to .+$/m, ''),
    temporal.replace(/^State 2:.+\nx = 1\n\n/m, ''),
    temporal.replace(/^Finished checking .+$/m, ''),
    temporal.replace(/^3 states .+$/m, ''),
    temporal.replace(/^Finished in .+$/m, ''),
    temporal + '\nError: Deadlock reached.',
    temporal + '\nNo error has been found.',
  ]) expect(() => read(output)).toThrow();
});

test('early discovery still needs exhaustive replay of the constrained path', () => {
  const early = temporal.replace('complete state space', 'current state space').replace('0 states left', '1 states left');
  expect(readCounterexample({ status: 13, output: early }, identity, model).loop).toBe(1);
  const replay = temporal.replace('x = 0', 'x = 0\n/\\ replayStep = 1').replace('x = 1', 'x = 1\n/\\ replayStep = 2');
  const check = output => readCounterexample({ status: 13, output }, identity, model, true);
  expect(check(replay).loop).toBe(1);
  expect(() => check(replay.replace('0 states left', '1 states left'))).toThrow('incomplete counterexample');
  expect(() => check(replay.replace('complete state space', 'current state space'))).toThrow('incomplete temporal');
  expect(() => check(replay.replace('replayStep = 2', 'replayStep = 1'))).toThrow('incomplete trace state');
});

test('the imported action has to be the configured GraphQLResponse step for Refines', () => {
  const imported = 'line 48, col 17 to line 48, col 29 of module GraphQLResponse';
  const target = { ...identity, module: 'BreadthConformance.tla', property: 'Refines', scenario: 'leaves' };
  const output = `Semantic processing of module BreadthConformance
Error: Action property ${imported} is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
sent = FALSE

State 2: <Respond line 98, col 3 to line 103, col 58 of module BreadthConformance>
sent = TRUE

603 states generated, 306 distinct states found, 127 states left on queue.
Finished in 00s`;
  const context = { imported, modules: new Set([target.module]), variables: ['sent'] };
  const read = (text, changes) => readCounterexample({ status: 13, output: text }, { ...target, ...changes }, context);
  expect(read(output).states).toEqual([['FALSE'], ['TRUE']]);
  expect(() => read(output.replace('col 17', 'col 19'))).toThrow();
  expect(() => read(output, { property: 'Other' })).toThrow();
  expect(() => read(output.replaceAll('BreadthConformance', 'Other'), { module: 'Other.tla' })).toThrow();
  expect(() => read(output.replace('sent = TRUE', ''))).toThrow();
});

const source = String.raw`---- MODULE Test ----
EXTENDS Naturals
CONSTANT Limit
VARIABLE x
Vars == <<x>>
Init == x = 0
Next == x' = Limit - x
Spec == Init /\ [][Next]_Vars /\ WF_Vars(Next)
Settles == <>[](x = 0)
Bound == x = 0
====
`;

test('hand-written edits preserve the module, declarations, configuration inputs and predicates', () => {
  const check = changed => assertHandwrittenMutation(source, changed, ['Settles', 'Bound'], 'toggle');
  expect(() => check(source.replace('Limit - x', 'Limit'))).not.toThrow();
  for (const changed of [
    source.replace('MODULE Test', 'MODULE Another'),
    source.replace('CONSTANT Limit', 'Limit == 1'),
    source.replace('VARIABLE x', 'VARIABLE x, y'),
    source.replace('Init == x = 0', 'Init == x = 1'),
    source.replace('Settles ==', 'Different =='),
    source.replace('<>[]', ''),
    source.replace('Bound == x = 0', 'Bound == FALSE'),
    source.replace('WF_Vars', 'SF_Vars'),
    source.replace("x' = Limit - x", "x' = Limit\nASSUME Limit = 1"),
  ]) expect(() => check(changed)).toThrow();
});

test('the three action-only exceptions still have the reviewed definitions', () => {
  const oracle = new URL('specs/', import.meta.resolve('@0no-co/graphql-tla/package.json'));
  const sources = {
    'Incremental.tla': readFileSync(new URL('../../packages/execution/tla/Incremental.tla', import.meta.url), 'utf8'),
    'Mutation.tla': readFileSync(new URL('Mutation.tla', oracle), 'utf8'),
  };
  const bodies = [...actionProperties].map(key => {
    const [file, name] = key.split(':');
    return sources[file].split(name + ' ==\n')[1].split(/\n(?=\S)/)[0].trim();
  });
  expect(bodies).toEqual([
    String.raw`[][\A key \in DOMAIN data : Slot(data', key) = data[key]]_Vars`,
    String.raw`[][\A f_7 \in (effected' \ effected) : after[f_7] \cap effected = {}]_vars`,
    String.raw`[][((~stopsAfterNullRoot') \/ (~dataIsNull)) \/ (\A f_9 \in ROOT_FIELDS : (phase[f_9] # "idle") \/ (phase'[f_9] = "idle"))]_vars`,
  ]);
});

test('replay checks every observation with the same scenario and original fairness', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'gqqql-trace-'));
  const path = join(cwd, identity.module);
  writeFileSync(path, source);
  try {
    const check = async (replay, limit = 1) => {
      const spec = replay ? 'ReplaySpec' : 'Spec';
      writeFileSync(join(cwd, 'Test.cfg'), `SPECIFICATION ${spec}\nCONSTANT Limit = ${limit}\nPROPERTY Settles\n`);
      return runMutantChecker(['-workers', '1', identity.module], { cwd });
    };
    const result = await check(false);
    expect(result.status).toBe(13);
    const unnamed = result.output.replace('Temporal property Settles was', 'Temporal properties were');
    const verify = (output, limit) => verifyCounterexample(cwd, identity, replay => {
      if (!replay) return { ...result, output };
      expect(readFileSync(path, 'utf8')).toContain('WF_Vars(Next)');
      return check(true, limit);
    });
    await verify(unnamed);
    await expect(verify(result.output.replace('x = 1', 'x = 2'))).rejects.toThrow();
    await expect(verify(result.output, 2)).rejects.toThrow();
    const unfair = result.output.replace(/^Back to state .+$/m, 'State 3: Stuttering');
    await expect(verify(unfair)).rejects.toThrow();
    expect(readFileSync(path, 'utf8')).toBe(source);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}, 30_000);

test('a hung checker never supplies evidence', async () => {
  vi.stubEnv('TLA_CHECKER', `"${process.execPath}" -e "setInterval(() => {}, 1000)" --`);
  try {
    await expect(runMutantChecker(['Test.tla'], {}, 300)).rejects.toThrow('timed out');
  } finally {
    vi.unstubAllEnvs();
  }
});
