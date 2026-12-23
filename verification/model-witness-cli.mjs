// @ref LLP 0022#inspecting-a-streambatch-trace
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.length > 1 || args.some(arg => arg !== '--keep')) {
  console.error('Usage: node model-witness-cli.mjs [--keep]');
  process.exit(1);
}
const { runWitnesses } = await import('./model-witness.mjs');
const scratch = fileURLToPath(new URL('../.scratch/bounds/', import.meta.url));
mkdirSync(scratch, { recursive: true });
const root = mkdtempSync(join(scratch, 'model-witness-'));
const keep = args.includes('--keep');
if (keep) console.log('Model witness directory', root);
try {
  const evidence = await runWitnesses(root);
  if (keep) writeFileSync(join(root, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  for (const { module, scenario, kind, property, name, type, control, states } of evidence) {
    const verdict = control ? 'excluded control' : type + ' witness';
    console.log(`${module} (${scenario}, ${states} clean states) ${kind} ${property} — ${name} ${verdict}`);
  }
} finally {
  if (!keep) rmSync(root, { recursive: true, force: true });
}
