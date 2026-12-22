// @ref LLP 0004#mutation-gaps
import assert from 'node:assert/strict';
import ts from 'typescript';

const groupedAssertion = /^assertions: (bounds-[\w.-]+) > seed (-?\d+) input (\d+)$/;
const singleAssertion = /^(bounds-[\w.-]+) > seed (-?\d+) input (\d+)$/;

export function assertionKill(row) {
  return (
    row.outcome === 'killed' &&
    row.laws?.some(law => law === 'assertions' || groupedAssertion.test(law))
  );
}

export function checkReport(report, ids, required = []) {
  assert.ok(
    !report.provisional &&
      report.baseline?.length &&
      report.baseline.every(b => b.passed && !b.failed && !b.skipped),
    'Invalid or failing oracle baseline',
  );
  assert.ok(
    !report.excluded.length &&
      !report.nondeterministic.length &&
      !report.typecheck.diagnostics.length,
    'Check excluded or nondeterministic tests and type diagnostics',
  );
  assert.ok(report.results.length, 'No mutations were judged');
  if (ids)
    assert.deepEqual(
      report.results.map(r => r.id).sort(),
      [...ids].sort(),
      'Incomplete mutation selection',
    );
  const detected = new Set(report.results.filter(assertionKill).map(row => row.id));
  const missed = required.filter(id => !detected.has(id));
  assert.equal(missed.length, 0, 'Controls without assertion failures: ' + missed.join(', '));
}

function callTarget(text) {
  const file = ts.createSourceFile('call.ts', text, ts.ScriptTarget.Latest);
  const expression = file.statements[0]?.expression;
  if (!expression || !ts.isCallExpression(expression)) return;
  let target = expression.expression;
  while (ts.isParenthesizedExpression(target) || ts.isNonNullExpression(target))
    target = target.expression;
  if (ts.isPropertyAccessExpression(target) || ts.isIdentifier(target))
    return target.getText(file).replace(/\s+/g, ' ');
}

function missed(row) {
  return row.outcome === 'unreached' || row.outcome === 'survived';
}

export function groups(results) {
  const byName = new Map();
  for (const row of results) {
    const callee = row.operator === 'delete-call' && callTarget(row.original);
    const name = callee ? callee + '()' : row.operator + ' in ' + row.source + '#' + row.function;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(row);
  }
  const rows = [];
  for (const [name, items] of byName) {
    const gaps = items.filter(missed);
    if (!gaps.length) continue;
    const files = new Set(gaps.map(r => r.source)).size;
    const unreached = gaps.filter(r => r.outcome === 'unreached').length;
    const killed = items.filter(r => r.outcome === 'killed').length;
    rows.push({
      name,
      files,
      gaps,
      unreached,
      survived: gaps.length - unreached,
      killed,
      assertions: items.filter(assertionKill).length,
      other: items.length - gaps.length - killed,
    });
  }
  return rows.sort(
    (a, b) => b.files - a.files || b.gaps.length - a.gaps.length || (a.name < b.name ? -1 : 1),
  );
}

export function describe({ results }) {
  const totals = new Map();
  for (const { outcome } of results) totals.set(outcome, (totals.get(outcome) ?? 0) + 1);
  const counts = Array.from(totals, ([key, count]) => count + ' ' + key).join(', ');
  const killed = totals.get('killed') ?? 0;
  const summary =
    results.length + (results.length === 1 ? ' mutation. ' : ' mutations. ') + counts + '.';
  if (!killed) return summary;
  const assertions = results.filter(assertionKill).length;
  return summary + ' ' + assertions + ' of ' + killed + ' detected by bounds assertions.';
}

export function surveyNote(mode) {
  if (mode === 'calibration') return 'Calibration checked the recorded witness for each control.';
  if (mode === 'individual')
    return 'Individual audit with one test per input. Repeat with `--individual`.';
  return 'Reach and work limits apply to groups of inputs. Add `--individual` to audit a mutation one input at a time.';
}

export function summarize(report, mode) {
  const rows = groups(report.results);
  const lines = [
    '# Bounds mutation report',
    '',
    report.run.inputs,
    '',
    surveyNote(mode),
    '',
    describe(report),
    '',
    'Ranked by files with missed mutations, then by misses. Receivers are grouped by expression, not by runtime identity.',
    '',
  ];
  for (const [label, mixed] of [
    ['No detected mutations', false],
    ['Detected and missed siblings', true],
  ]) {
    const section = rows.filter(r => Boolean(r.killed) === mixed);
    if (!section.length) continue;
    lines.push(
      '## ' + label,
      '',
      '| Group | Files | Unreached | Survived | Killed | Of which by assertion | Other |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    );
    for (const r of section)
      lines.push(
        '| `' +
          r.name +
          '` | ' +
          [r.files, r.unreached, r.survived, r.killed, r.assertions, r.other].join(' | ') +
          ' |',
      );
    lines.push('');
  }
  lines.push(
    'See [the full report](summary.md) for individual verdicts. Crashes, timeouts and setup errors do not count as misses or kills.',
    '',
  );
  for (const row of rows) {
    lines.push('### `' + row.name + '`', '');
    for (const gap of row.gaps)
      lines.push(
        '- `' +
          gap.id +
          '` line ' +
          gap.line +
          ' in `' +
          gap.function +
          '` — ' +
          gap.outcome +
          (gap.class ? ' (' + gap.class + ')' : ''),
      );
    lines.push('');
  }
  const traces = [];
  for (const row of report.results.filter(assertionKill)) {
    const single = row.laws.includes('assertions');
    const pattern = single ? singleAssertion : groupedAssertion;
    for (const route of single ? (row.by ?? []) : row.laws) {
      const match = pattern.exec(route);
      if (!match) continue;
      const [, id, seed, index] = match;
      traces.push(
        '- `' + row.id + '` — `pnpm bounds trace ' + id + ' ' + index + ' --seed=' + seed + '`',
      );
    }
  }
  if (traces.length)
    lines.push(
      '## Histories reporting assertion failures',
      '',
      'These commands show the original inputs on the current source. Rerun the mutation separately to reproduce its verdict.',
      '',
      ...traces,
      '',
    );
  return lines.join('\n');
}
