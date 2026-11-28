import { fileURLToPath } from 'node:url';
import { capabilities } from './adapter.mjs';
import { coerceCapabilities } from './coerce-adapter.mjs';
import { executionCapabilities } from './execution-adapter.mjs';
import { AREAS, kitModules, kitRoot, kitVersion, readVectors } from './kit-metadata.mjs';

const requiredCapabilities = [
  ...AREAS, 'parse-sdl', 'schema-extensions', 'custom-directives', 'custom-scalar-literals',
  ...coerceCapabilities, ...executionCapabilities,
];
const negativeControls = {
  parse: 10, coordinate: 12, schema: 1015, introspect: 353,
  validate: 15, coerce: 38540, execution: 88,
};
const allowedFailures = new Set(['errorLocationsPresent', 'errorLocationsAccurate']);
const fragmentLocationWarning = 'with fragment arguments, errorLocationsPresent: execution errors raised at a field have no locations';
const untested = {
  schema: ['directiveLocationsDefined', 'schemaExtensionDefined'],
  introspect: ['deprecationReasonOmitted', 'builtinEdition'],
  coerce: ['invalidNotExecuted', 'onlyValidExecuted', 'acceptsValid'],
  execution: ['extensions', 'errorLocations', 'errorLocationsAccurate', 'disabledPropagation'],
};
const subsumed = { validate: ['inputObjectFieldNames', 'inputObjectRequiredFields'] };
const reservedFixture = 'noPropagation';
const executionFixtures = kitModules.fixtures.loadFixtures(fileURLToPath(new URL('fixtures/', kitRoot)));
const areas = new Map(AREAS.filter(area => area !== 'execution').map(area => [area, readVectors(area)]));
const schemaChecks = [...kitModules.schema.RULES, { id: 'acceptsValid', level: 'MUST' }];
const validation = kitModules.validate;
const validationChecks = [
  ...Object.keys(areas.get('validate').rules).map(validation.checkId),
  validation.ACCEPTS_VALID,
  validation.DESCRIPTIONS_INERT,
  ...Object.keys(validation.READING_CHECKS),
];
const expectedChecks = {
  ...Object.fromEntries(['parse', 'coordinate', 'introspect', 'coerce', 'execution'].map(area => [
    area, kitModules[area].CHECKS,
  ])),
  schema: schemaChecks,
  validate: validationChecks.map(id => ({ id })),
};

function coversReadings(checks, vectors) {
  for (const id of Object.keys(validation.READING_CHECKS)) {
    const readings = vectors.filter(vector => vector.unspecified && vector.readings?.check === id);
    const check = checks.get(id);
    const labels = new Set(readings.flatMap(({ readings }) => [
      `valid (${readings.valid})`, `invalid (${readings.invalid})`,
    ]));
    const observed = Object.entries(check.observed ?? {});
    if (check.cases !== readings.length ||
        observed.some(([label, count]) => !labels.has(label) || !Number.isSafeInteger(count) || count <= 0) ||
        observed.reduce((sum, [, count]) => sum + count, 0) !== readings.length) return false;
  }
  return true;
}

function coversVectors(area, report, checks) {
  const { vectors } = areas.get(area);
  const { provenance, cases } = report;
  const unspecified = ['schema', 'validate'].includes(area) ?
    vectors.filter(vector => vector.unspecified).length : 0;
  const graded = vectors.length - unspecified;
  if (provenance.vectors !== vectors.length || cases.submitted !== graded) return false;
  if (area === 'coerce') return provenance.skipped === 0 && provenance.run === graded && cases.distinct === graded;
  const skips = Object.entries(provenance.skipped ?? {});
  if (unspecified ? skips.length !== 1 || provenance.skipped.unspecified !== unspecified : skips.length !== 0) return false;
  if ((provenance.graded ?? provenance.vectors) !== graded) return false;
  if (area === 'introspect' && (report.profile !== 'September2026' || report.missingFields?.length ||
      Object.keys(cases.notGraded ?? {}).length)) return false;
  if (area === 'validate' && !coversReadings(checks, vectors)) return false;
  return cases.distinct === (area === 'parse' ? new Set(vectors.map(vector => vector.source)).size : graded);
}

function coversStreams(checks) {
  const repetitions = 2 * executionFixtures.filter(fixture => fixture.operationType === 'subscription').length;
  const scenarios = kitModules.drive.STREAM_SCENARIOS;
  const total = repetitions * scenarios.length;
  const completed = repetitions * scenarios.filter(scenario => scenario.steps.includes('complete')).length;
  const failed = repetitions * scenarios.filter(scenario => scenario.steps.includes('fail')).length;
  const cancelled = repetitions * scenarios.filter(scenario => scenario.steps.includes('cancel')).length;
  return checks.get('eventPerSourceEvent').cases === total &&
    checks.get('streamEndsOnlyForCause').cases === total &&
    checks.get('completesWithSource').cases === completed &&
    checks.get('failsWithSource').cases === failed &&
    ['cancelCompletes', 'cancelCancelsSource', 'nothingAfterCancel'].every(id => checks.get(id).cases === cancelled);
}

function coversExecution(report, checks) {
  const { provenance, fixtures } = report;
  if (provenance.exhaustive !== true || provenance.random !== 1500 || provenance.seed !== 1 ||
      Object.keys(provenance.skipped ?? {}).length || !Array.isArray(fixtures) ||
      fixtures.length !== executionFixtures.length) return false;
  const byId = new Map(fixtures.map(fixture => [fixture?.id, fixture]));
  let submitted = 0;
  let fragmentCases = 0;
  let fragmentWarnings = 0;
  for (const { id, requires } of executionFixtures) {
    const fixture = byId.get(id);
    if (!fixture || !Number.isSafeInteger(fixture.cases) || !Number.isSafeInteger(fixture.failing) ||
        fixture.failing < 0 || fixture.failing > fixture.cases) return false;
    if (id === reservedFixture) {
      if (fixture.status !== 'skipped' || fixture.cases !== 0 ||
          fixture.reason !== 'needs error-propagation-off') return false;
    } else if (fixture.cases <= provenance.random ||
        fixture.status !== (fixture.failing ? 'fail' : 'pass') ||
        Boolean(fixture.failing) !== report.findings.some(finding =>
          !finding.checks.includes('fragmentArguments') && finding.fixtures?.[id] > 0)) return false;
    submitted += fixture.cases;
    if (requires?.includes('fragment-arguments')) {
      const warnings = report.findings.filter(finding => finding.checks.includes('fragmentArguments'))
        .reduce((count, finding) => count + (finding.fixtures?.[id] ?? 0), 0);
      if (fixture.failing !== 0 || !Number.isSafeInteger(warnings) ||
          warnings < 0 || warnings > fixture.cases || fixture.informational !== warnings) return false;
      fragmentCases += fixture.cases;
      fragmentWarnings += warnings;
    }
  }
  const fragmentArguments = checks.get('fragmentArguments');
  return fragmentCases > 0 && fragmentArguments.cases === fragmentCases && fragmentArguments.failing === fragmentWarnings &&
    submitted === report.cases.submitted && coversStreams(checks);
}

function acceptsCheck(area, check, level) {
  if (!check || (level !== undefined && check.level !== level) || !Number.isSafeInteger(check.cases) || check.cases < 0 ||
      !Number.isSafeInteger(check.failing) || check.failing < 0 || check.failing > check.cases) return false;
  if (check.status === 'fail') {
    return check.failing > 0 && area === 'execution' &&
      (level === 'SHOULD' && allowedFailures.has(check.id) || level === 'INFO' && check.id === 'fragmentArguments');
  }
  if (check.failing) return false;
  if (check.status === 'untested') return check.cases === 0 && untested[area]?.includes(check.id);
  if (check.cases === 0) return false;
  return check.status === 'pass' || (check.status === 'subsumed' && subsumed[area]?.includes(check.id));
}

export function acceptsKitReport(area, status, report) {
  if (!AREAS.includes(area) || report?.format !== 2 || report.area !== area ||
      report.implementation !== 'gqqql' || !Array.isArray(report.capabilities) ||
      new Set(report.capabilities).size !== capabilities.length ||
      !capabilities.every(capability => report.capabilities.includes(capability)) ||
      !requiredCapabilities.every(capability => report.capabilities.includes(capability)) ||
      report.capabilities.length !== capabilities.length || report.provenance?.kit !== kitVersion ||
      report.provenance.strict !== true ||
      report.checkerSelfTest !== `passed (${negativeControls[area]} negative controls)` ||
      report.adapterProblems !== 0 || !Number.isSafeInteger(report.cases?.submitted) ||
      report.cases.submitted <= 0 || report.cases.malformed !== 0 || (report.cases.crashed ?? 0) !== 0 ||
      !Number.isSafeInteger(report.cases.distinct) || report.cases.distinct <= 0 ||
      report.cases.distinct > report.cases.submitted || !Array.isArray(report.checks) ||
      report.checks.length !== expectedChecks[area].length || !Array.isArray(report.findings)) return false;

  const checks = new Map(report.checks.map(check => [check?.id, check]));
  if (!expectedChecks[area].every(({ id, level }) => acceptsCheck(area, checks.get(id), level))) return false;

  const failures = report.checks.filter(check => check.status === 'fail');
  if (report.findings.some(finding => finding?.kind === 'crash' || !Array.isArray(finding?.checks) ||
      !finding.checks.length || finding.checks.some(id => checks.get(id)?.status !== 'fail'))) return false;
  const proposalFindings = report.findings.filter(finding => finding.checks.includes('fragmentArguments'));
  if (proposalFindings.length > 1 || proposalFindings.some(finding =>
    finding.checks.length !== 1 || finding.summary !== fragmentLocationWarning ||
    finding.cases !== checks.get('fragmentArguments').failing)) return false;
  if (failures.some(check => !report.findings.some(finding => finding.checks.includes(check.id)))) return false;

  if (area === 'execution' ? !coversExecution(report, checks) : !coversVectors(area, report, checks)) return false;
  return failures.some(check => check.level !== 'INFO')
    ? status === 1 && report.ok === false : status === 0 && report.ok === true;
}
