// @ref LLP 0012#steps
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capabilities } from './adapter.mjs';
import { runCoordinateParse } from './coordinate-parse.mjs';
import { coordinate } from './parser-binding.mjs';
import { acceptsKitReport } from './report-gate.mjs';

const directory = fileURLToPath(new URL('.', import.meta.url));
const areas = ['parse', 'coordinate', 'schema', 'introspect', 'validate', 'coerce', 'execution'];
const claimed = areas.filter(area => capabilities.includes(area));

function run(area, report) {
  const args = ['exec', 'graphql-tla', 'run', area, '--adapter', 'node adapter.mjs', '--strict'];
  if (report) args.push('--report', report);
  const result = spawnSync('pnpm', args, { cwd: directory, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`graphql-tla ${area} terminated with ${result.signal}.`);
  return result.status;
}

if (!claimed.length) {
  // Exit 3 confirms a successful handshake that declines this capability.
  if (run('parse') !== 3) throw new Error('Expected the adapter to decline the parse area.');
  console.log('No graphql-tla areas claimed.');
}

if (claimed.length || coordinate !== null) {
  const reports = resolve(directory, 'reports');
  mkdirSync(reports, { recursive: true });
  const scratch = mkdtempSync(resolve(reports, '.kit-'));
  const completed = [];
  try {
    for (const area of claimed) {
      const reportPath = resolve(scratch, `${area}.json`);
      const status = run(area, reportPath);
      const report = JSON.parse(readFileSync(reportPath, 'utf8'));
      if (!acceptsKitReport(area, status, report)) {
        throw new Error(`graphql-tla failed the strict gate for ${area}.`);
      }
      completed.push(area);
    }
    if (coordinate !== null) {
      const report = runCoordinateParse(coordinate);
      console.log(`Coordinate syntax: ${report.passed}/${report.submitted} vectors passed.`);
      if (!report.ok) {
        for (const failure of report.failures) console.error(JSON.stringify(failure));
        throw new Error('Coordinate syntax verification failed.');
      }
      writeFileSync(resolve(scratch, 'coordinate-parse.json'), JSON.stringify(report, null, 2) + '\n');
      completed.push('coordinate-parse');
    }
    for (const area of completed) {
      renameSync(resolve(scratch, `${area}.json`), resolve(reports, `${area}.json`));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
