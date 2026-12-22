// @ref LLP 0004#generated-bounds
import { randomInt } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, test } from 'vitest';
import { parseSeed, readReplay } from '../harness/replay.mjs';
import { createV8Feedback } from '../harness/v8-feedback.mjs';
import { boundsTests } from '../harness/vitest.mjs';
import { checks } from './cases.mjs';
import { checkModelDomains } from './domains.mjs';
import { defaultSeed, output, root } from './workspace.mjs';

const selected = process.env.GQQQL_FUZZ_REPLAY;
const replay = selected ? readReplay(selected) : undefined;
const requested = process.env.GQQQL_FUZZ_SEED ?? defaultSeed;
const seed = replay?.seed ?? (requested === 'random' ? randomInt(2 ** 31) : parseSeed(requested));
if (!replay && requested === 'random')
  process.stdout.write('Repeat with pnpm bounds --seed ' + seed + '\n');

const file = process.env.GQQQL_EXPLORATION;
const exploration = file && {
  seed,
  guided: process.env.GQQQL_SAMPLING !== 'uniform',
  feedback: process.env.GQQQL_V8_FEEDBACK === '1',
  properties: [],
};
const feedback =
  exploration && exploration.guided && exploration.feedback
    ? await createV8Feedback()
    : undefined;
if (exploration)
  afterAll(async () => {
    await feedback?.close();
    writeFileSync(file, JSON.stringify(exploration) + '\n');
  });

test('generated TLA+ action parameters agree with TypeScript domains', checkModelDomains);

boundsTests(checks, {
  seed,
  replay,
  exploration,
  feedback,
  report: process.env.GQQQL_MODEL_REPORT,
  onFailure(witness) {
    const { name } = witness;
    const file = join(output, name.replaceAll(' ', '-') + '-' + seed + '.json');
    mkdirSync(output, { recursive: true });
    if (!replay) writeFileSync(file, JSON.stringify(witness, null, 2) + '\n');
    const path = relative(root, selected || file).replaceAll("'", "'\\''");
    return "pnpm bounds replay '" + path + "'";
  },
});
