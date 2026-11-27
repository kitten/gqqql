// @ref LLP 0012#steps
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { capabilities } from './adapter.mjs';

const areas = ['parse', 'coordinate', 'schema', 'introspect', 'validate', 'coerce', 'execution'];
const claimed = areas.filter(area => capabilities.includes(area));
const allowedFailures = new Set(['errorLocationsPresent', 'errorLocationsAccurate']);

function run(area, report) {
  const args = ['exec', 'graphql-tla', 'run', area, '--adapter', 'node adapter.mjs', '--strict'];
  if (report) args.push('--report', report);
  const result = spawnSync('pnpm', args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status;
}

if (!claimed.length) {
  // The CLI uses 3 specifically for a successful handshake without this capability.
  if (run('parse') !== 3) throw new Error('Expected the adapter to decline the parse area.');
  console.log('No graphql-tla areas claimed.');
} else {
  const reports = resolve('reports');
  mkdirSync(reports, { recursive: true });
  const scratch = mkdtempSync(resolve(reports, '.kit-'));
  try {
    for (const area of claimed) {
      const reportPath = resolve(scratch, `${area}.json`);
      const status = run(area, reportPath);
      const report = JSON.parse(readFileSync(reportPath, 'utf8'));
      const failures = report.checks?.filter(check => check.status === 'fail') ?? [];
      const waived =
        area === 'execution' && status === 1 && report.ok === false &&
        /^passed \([1-9]\d* negative controls\)$/.test(report.checkerSelfTest) &&
        report.adapterProblems === 0 && report.cases?.submitted > 0 &&
        report.cases.malformed === 0 && failures.length > 0 &&
        failures.every(check => check.level === 'SHOULD' && allowedFailures.has(check.id));
      if (report.area !== area || !(waived || (status === 0 && report.ok === true && failures.length === 0))) {
        throw new Error(`graphql-tla failed for ${area}.`);
      }
      renameSync(reportPath, resolve(reports, `${area}.json`));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
