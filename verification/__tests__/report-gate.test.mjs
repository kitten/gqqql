import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { AREAS } from '../kit-metadata.mjs';
import { acceptsKitReport } from '../report-gate.mjs';

function readReport(area) {
  return JSON.parse(readFileSync(new URL(`../reports/${area}.json`, import.meta.url), 'utf8'));
}

it.each(AREAS)('accepts the pinned %s report and rejects missing checks or controls', area => {
  const report = readReport(area);
  const status = report.ok ? 0 : 1;
  expect(acceptsKitReport(area, status, report)).toBe(true);
  expect(acceptsKitReport(area, status, { ...report, checks: report.checks.slice(1) })).toBe(false);
  expect(acceptsKitReport(area, status, { ...report, checkerSelfTest: 'failed' })).toBe(false);
  expect(acceptsKitReport(area, status, { ...report, checkerSelfTest: 'passed (1 negative controls)' })).toBe(false);
  expect(acceptsKitReport(area, status, { ...report, adapterProblems: 1 })).toBe(false);
  expect(acceptsKitReport(area, status, { ...report, cases: { ...report.cases, crashed: 1 } })).toBe(false);
});

it('requires SDL, schema extensions, and the current introspection profile', () => {
  for (const [area, capability] of [['parse', 'parse-sdl'], ['schema', 'schema-extensions']]) {
    const report = readReport(area);
    report.capabilities = report.capabilities.filter(value => value !== capability);
    expect(acceptsKitReport(area, 0, report)).toBe(false);
  }
  const report = readReport('introspect');
  expect(acceptsKitReport('introspect', 0, { ...report, profile: 'September2025' })).toBe(false);
  expect(acceptsKitReport('introspect', 0, { ...report, missingFields: ['isOneOf'] })).toBe(false);
});

it('rejects consistent-looking totals for an incomplete corpus', () => {
  const report = readReport('parse');
  report.provenance.vectors--;
  report.cases.submitted--;
  expect(acceptsKitReport('parse', 0, report)).toBe(false);
});

it.each(['crashed', 'malformed'])('rejects an unspecified validation answer recorded as %s', label => {
  const report = readReport('validate');
  const reading = report.checks.find(check => check.id === 'oneOfVariableReading');
  reading.observed = { [label]: reading.cases };
  expect(acceptsKitReport('validate', 0, report)).toBe(false);
});

// @ref LLP 0022#conformance-runner
it('waives omitted execution locations and rejects inaccurate ones', () => {
  const report = readReport('execution');
  expect(acceptsKitReport('execution', 1, report)).toBe(true);
  expect(acceptsKitReport('execution', 0, report)).toBe(false);
  expect(acceptsKitReport('execution', 0, { ...report, ok: true })).toBe(false);
  expect(acceptsKitReport('execution', 2, report)).toBe(false);
  const waived = report.checks.find(check => check.id === 'errorLocationsPresent');
  waived.level = 'MUST';
  expect(acceptsKitReport('execution', 1, report)).toBe(false);
  waived.level = 'SHOULD';
  const accuracy = report.checks.find(check => check.id === 'errorLocationsAccurate');
  expect(accuracy.status).toBe('untested');
  const inaccurate = structuredClone(report);
  Object.assign(inaccurate.checks.find(check => check.id === accuracy.id),
    { status: 'fail', cases: 1, failing: 1 });
  inaccurate.findings.find(finding => finding.checks.includes(waived.id)).checks.push(accuracy.id);
  expect(acceptsKitReport('execution', 1, inaccurate)).toBe(false);
  const other = report.checks.find(check => check.id === 'errorEntries');
  other.status = 'fail';
  other.failing = 1;
  report.findings[0].checks.push(other.id);
  expect(acceptsKitReport('execution', 1, report)).toBe(false);
});

it('requires the pinned execution fixture identities and outcome coverage', () => {
  const report = readReport('execution');
  const mutation = report.fixtures.find(fixture => fixture.id === 'mutation');
  mutation.id = 'fakeMutation';
  expect(acceptsKitReport('execution', 1, report)).toBe(false);
  mutation.id = 'mutation';
  report.provenance.skipped = { 'withheld outcome': 1 };
  expect(acceptsKitReport('execution', 1, report)).toBe(false);
});

it('rejects a proposal response mismatch graded as informational', () => {
  const report = readReport('execution');
  const finding = report.findings.find(item => item.checks.includes('fragmentArguments'));
  finding.summary = 'with fragment arguments, breaks DataMatches';
  expect(acceptsKitReport('execution', 1, report)).toBe(false);
});

it('requires conclusive serial mutation and subscription scenario evidence', () => {
  const report = readReport('execution');
  const serial = report.checks.find(check => check.id === 'calledSerially');
  serial.status = 'inconclusive';
  expect(acceptsKitReport('execution', 1, report)).toBe(false);
  serial.status = 'pass';
  const cancel = report.checks.find(check => check.id === 'nothingAfterCancel');
  cancel.cases--;
  expect(acceptsKitReport('execution', 1, report)).toBe(false);
});

it.each(['parse', 'validate', 'coerce'])('requires complete and passing %s proposal evidence', area => {
  const report = readReport(area);
  const incomplete = structuredClone(report);
  incomplete.provenance.outside['fragment-arguments'].graded--;
  incomplete.cases.submitted--;
  expect(acceptsKitReport(area, 0, incomplete)).toBe(false);

  const check = report.checks.find(check => check.id === 'fragmentArguments');
  check.status = 'fail';
  check.failing = 1;
  report.findings.push({ checks: [check.id], kind: 'wrong', cases: 1 });
  expect(acceptsKitReport(area, 0, report)).toBe(false);
});

it('rejects a malformed answer reported as an unspecified proposal reading', () => {
  const report = readReport('validate');
  report.checks.find(check => check.id === 'fragmentArguments').observed = { malformed: 2 };
  expect(acceptsKitReport('validate', 0, report)).toBe(false);
});
