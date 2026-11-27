import { coerceCapabilities } from './coerce-adapter.mjs';
import { executionCapabilities } from './execution-adapter.mjs';

const allowedFailures = new Set(['errorLocationsPresent', 'errorLocationsAccurate']);
const checkStatuses = new Set(['pass', 'fail', 'untested', 'subsumed', 'inconclusive']);

function coversVectors(report, skipReason) {
  const { vectors, graded = vectors, skipped = {} } = report.provenance;
  const entries = Object.entries(skipped);
  const skippedCount = skipReason === undefined ? 0 : (skipped[skipReason] ?? 0);
  return Number.isSafeInteger(vectors) && Number.isSafeInteger(skippedCount) && skippedCount >= 0 &&
    entries.every(([reason]) => reason === skipReason) && graded === report.cases.submitted &&
    vectors === graded + skippedCount;
}

function coversExecution(report) {
  const { provenance, fixtures } = report;
  // The pinned kit has 27 fixture variants. Only the experimental mode is outside LLP 0009.
  if (provenance.exhaustive !== true || !Number.isSafeInteger(provenance.random) ||
      provenance.random < 1 || Object.keys(provenance.skipped ?? {}).length !== 0 ||
      !Array.isArray(fixtures) || fixtures.length !== 27 ||
      fixtures.some(fixture => typeof fixture?.id !== 'string' || !Number.isSafeInteger(fixture.cases)) ||
      new Set(fixtures.map(fixture => fixture.id)).size !== fixtures.length ||
      fixtures.reduce((total, fixture) => total + fixture.cases, 0) !== report.cases.submitted) return false;
  const reserved = fixtures.find(fixture => fixture.id === 'noPropagation');
  return reserved?.status === 'skipped' && reserved.cases === 0 && reserved.reason === 'needs error-propagation-off' &&
    fixtures.every(fixture => fixture === reserved ||
      (['pass', 'fail'].includes(fixture.status) && fixture.cases > provenance.random));
}

export function acceptsKitReport(area, status, report) {
  if (report?.format !== 2 || report.area !== area || report.implementation !== 'gqqql' ||
      !Array.isArray(report.capabilities) || !report.capabilities.includes(area) ||
      report.provenance?.strict !== true ||
      typeof report.checkerSelfTest !== 'string' ||
      !/^passed \([1-9]\d* negative controls\)$/.test(report.checkerSelfTest) ||
      report.adapterProblems !== 0 || !Number.isSafeInteger(report.cases?.submitted) ||
      report.cases.submitted <= 0 || report.cases.malformed !== 0 ||
      (report.cases.crashed ?? 0) !== 0 ||
      !Array.isArray(report.checks) || !report.checks.length ||
      !report.checks.every(check => checkStatuses.has(check?.status)) ||
      !Array.isArray(report.findings) || report.findings.some(finding => finding?.kind === 'crash')) {
    return false;
  }

  if (area === 'parse') {
    const skipReason = report.capabilities.includes('parse-sdl') ? undefined : 'needs capability parse-sdl';
    if (!coversVectors(report, skipReason) || !report.checks.some(check => check.status === 'pass')) return false;
  }
  if (area === 'schema' && (!report.capabilities.includes('schema-extensions') || !coversVectors(report, 'unspecified'))) return false;
  if (area === 'coordinate' && !coversVectors(report)) return false;
  if (area === 'introspect' && (!report.capabilities.includes('custom-directives') || !coversVectors(report) ||
      report.profile !== 'September2026' || report.missingFields?.length > 0)) return false;
  if (area === 'validate' && (!report.capabilities.includes('custom-directives') ||
      !report.capabilities.includes('custom-scalar-literals') || !coversVectors(report, 'unspecified'))) return false;

  if (area === 'coerce' && (!coerceCapabilities.every(capability => report.capabilities.includes(capability)) ||
      report.provenance.skipped !== 0 || report.provenance.run !== report.provenance.vectors ||
      report.provenance.run !== report.cases.submitted)) return false;
  if (area === 'execution' && (!executionCapabilities.every(capability => report.capabilities.includes(capability)) ||
      !coversExecution(report))) return false;

  const failures = report.checks.filter(check => check.status === 'fail');
  if (status === 0) return report.ok === true && failures.length === 0;
  return area === 'execution' && status === 1 && report.ok === false && failures.length > 0 &&
    failures.every(check => check.level === 'SHOULD' && allowedFailures.has(check.id));
}
