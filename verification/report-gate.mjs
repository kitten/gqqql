const allowedFailures = new Set(['errorLocationsPresent', 'errorLocationsAccurate']);
const checkStatuses = new Set(['pass', 'fail', 'untested', 'subsumed', 'inconclusive']);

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
    const { vectors, graded = vectors, skipped = {} } = report.provenance;
    const skippedEntries = Object.entries(skipped);
    const skippedSdl = skipped['needs capability parse-sdl'] ?? 0;
    if (!Number.isSafeInteger(vectors) || !Number.isSafeInteger(skippedSdl) || skippedSdl < 0 ||
        skippedEntries.some(([reason]) => reason !== 'needs capability parse-sdl') ||
        graded !== report.cases.submitted || vectors !== graded + skippedSdl ||
        !report.checks.some(check => check.status === 'pass')) {
      return false;
    }
  }

  const failures = report.checks.filter(check => check.status === 'fail');
  if (status === 0) return report.ok === true && failures.length === 0;
  return area === 'execution' && status === 1 && report.ok === false && failures.length > 0 &&
    failures.every(check => check.level === 'SHOULD' && allowedFailures.has(check.id));
}
