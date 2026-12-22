// @ref LLP 0004#generated-bounds
import { parseArgs } from 'node:util';
import { parseSeed } from '../harness/replay.mjs';
import { guideOptions, oracleConfig, vitest } from './workspace.mjs';

const help = `Usage: pnpm bounds [command]

  check [--seed N] [-t pattern]     Run the bounds suite (default)
  discover [--seed N]               Fuzz inputs, check Oracles and sample mutations
  models [--seed N]                 Check schedules, graph coverage and helpers
  fuzz [--seed N] [-t pattern]      Explore rare combinations and report outcomes
       [--uniform] [--coverage]     Compare ordinary draws or collect V8 coverage
       [--feedback]                 Add in-process V8 branch-discovery feedback
  replay FILE                       Replay a saved counterexample
  list                              List property names
  oracles [--seed N | --guide FILE] [-t pattern]  Check fixed and selected histories
  trace PROPERTY INDEX [--seed N]   Show one input and its checkpoints
  coverage [--examples] [--seed N]  Compare bounds with other Vitest suites
           [--uniform | --feedback] Use ordinary draws or V8-guided replay
  gaps --list                       List sources for mutation analysis
  gaps --controls                   Verify the recorded calibration witnesses
  gaps [--source FILE,...]          Survey call deletions in selected sources
       [--seed N | --guide FILE]   Include seeded draws or a saved exploration
       [--individual]              Audit mutations with one test per input
       [--sample N | --only ID,...] Sample all operators or replay mutations

Examples
  pnpm bounds --seed 20604 -t batch
  pnpm bounds trace "context caller settled" 3 --seed 20604
  pnpm bounds gaps --source packages/runtime/src/batching.ts`;

const seed = { type: 'string' };
const filter = { type: 'string', short: 't' };

function options(args, flags, count = 0) {
  const { values, positionals } = parseArgs({ args, options: flags, allowPositionals: true });
  if (positionals.length !== count || positionals.some(value => !value.trim()))
    throw new Error('Expected ' + count + ' argument(s)');
  if (values.seed !== undefined) parseSeed(values.seed);
  return { ...values, positionals };
}

async function main(args) {
  const command = args[0] && !args[0].startsWith('-') ? args.shift() : 'check';
  if (command === 'help' || args.includes('--help') || args.includes('-h'))
    return console.log(help);
  switch (command) {
    case 'discover': {
      const { seed: value } = options(args, { seed });
      const { discover } = await import('./discover.mjs');
      return discover(value === undefined ? undefined : Number(value));
    }
    case 'models': {
      const { seed: value } = options(args, { seed });
      const { runModels } = await import('./discover.mjs');
      return runModels(value);
    }
    case 'list':
      options(args, {});
      return vitest(['list', '--project', 'bounds']);
    case 'check':
    case 'fuzz':
    case 'oracles': {
      const { seed: value, testNamePattern, guide, uniform, coverage, feedback } = options(args, {
        testNamePattern: filter,
        seed,
        ...(command === 'fuzz' && {
          uniform: { type: 'boolean' },
          coverage: { type: 'boolean' },
          feedback: { type: 'boolean' },
        }),
        ...(command === 'oracles' && { guide: { type: 'string' } }),
      });
      const pattern = testNamePattern ? ['-t', testNamePattern] : [];
      if (command === 'fuzz') {
        if (feedback && uniform) throw new Error('Use --feedback without --uniform');
        const { fuzz } = await import('./discover.mjs');
        return fuzz(value === undefined ? undefined : Number(value), {
          pattern,
          uniform,
          coverage,
          feedback,
        });
      }
      if (command === 'oracles') {
        const plan = guideOptions(guide, value);
        return vitest(['run', '--config', oracleConfig, ...pattern], {
          GQQQL_ORACLE_SEED: String(plan.seed ?? ''),
          GQQQL_BOUNDS_GUIDE: plan.guide ?? '',
          GQQQL_MUTATION_MODE: '',
        });
      }
      return vitest(
        ['run', '--project', 'bounds', ...pattern],
        value ? { GQQQL_FUZZ_SEED: value, GQQQL_FUZZ_REPLAY: '' } : {},
      );
    }
    case 'replay': {
      const {
        positionals: [file],
      } = options(args, {}, 1);
      return vitest(['run', '--project', 'bounds'], { GQQQL_FUZZ_REPLAY: file });
    }
    case 'trace': {
      const {
        positionals: [name, index],
        seed: value,
      } = options(args, { seed }, 2);
      if (!/^\d+$/.test(index) || !Number.isSafeInteger(Number(index)))
        throw new Error('Expected a zero-based input index');
      return vitest(['run', '--config', oracleConfig, '-t', 'input [0-9]+$'], {
        GQQQL_MUTATION_MODE: '',
        GQQQL_BOUNDS_SELECTION: JSON.stringify({ name, index: Number(index), seed: value }),
      });
    }
    case 'coverage': {
      const {
        examples,
        seed: value,
        uniform,
        feedback,
      } = options(args, {
        examples: { type: 'boolean' },
        uniform: { type: 'boolean' },
        feedback: { type: 'boolean' },
        seed,
      });
      if (feedback && uniform) throw new Error('Use --feedback without --uniform');
      const { runCoverage } = await import('./coverage.mjs');
      return runCoverage(examples, value, uniform, feedback);
    }
    case 'gaps': {
      const { runGaps } = await import('../gaps/run.mjs');
      return runGaps(args);
    }
    default:
      throw new Error('Unknown command ' + command);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message + '\nRun pnpm bounds --help for usage.');
  process.exitCode = 1;
}
