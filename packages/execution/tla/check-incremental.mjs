import { runChecker } from '@0no-co/graphql-tla/checker';
import { copyFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('.', import.meta.url));
const oracle = new URL('specs/', import.meta.resolve('@0no-co/graphql-tla/package.json'));
const scratch = mkdtempSync(join(tmpdir(), 'gqqql-incremental-'));

try {
  copyFileSync(join(directory, 'IncrementalSchedule.tla'), join(scratch, 'IncrementalSchedule.tla'));
  for (const name of ['Defer', 'Stream']) {
    const module = `Incremental${name}`;
    symlinkSync(fileURLToPath(new URL(`${name}.tla`, oracle)), join(scratch, `${name}.tla`));
    copyFileSync(join(directory, `${module}.tla`), join(scratch, `${module}.tla`));
    for (const nonNullItems of name === 'Stream' ? ['TRUE', 'FALSE'] : ['TRUE']) {
      writeFileSync(join(scratch, `${module}.cfg`), [
        'SPECIFICATION Spec',
        'CHECK_DEADLOCK FALSE',
        `CONSTANT Scenario = "${name.toLowerCase()}"`,
        `CONSTANT NonNullItems = ${nonNullItems}`,
        'INVARIANT Safety',
        'PROPERTY Observations',
        '',
      ].join('\n'));
      const result = await runChecker(['-workers', '1', `${module}.tla`], { cwd: scratch });
      const label = name === 'Stream' ? `Stream (NonNullItems = ${nonNullItems})` : name;
      if (result.status !== 0 || !result.output.includes('No error has been found')) {
        throw new Error(`${label} failed oracle checks\n${result.output}`);
      }
      console.log(`${label}: ${result.output.match(/[\d,]+ states generated, [\d,]+ distinct states found/)?.[0] ?? 'passed'}`);
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
