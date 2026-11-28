import { expect, it } from 'vitest';
import { answer } from './adapter.mjs';
import { executionCapabilities } from './execution-adapter.mjs';
import { checkCoordinateVector } from './coordinate-parse.mjs';
import { acceptsKitReport } from './report-gate.mjs';

const parseRequest = { type: 'parse', id: 1, source: '\ud800' };

it('passes source through verbatim and separates syntax records from crashes', () => {
  expect(answer(parseRequest, {
    parse(source) {
      expect(source).toBe(parseRequest.source);
      throw { message: 'Invalid source character', offset: 0 };
    },
  })).toEqual({ type: 'result', id: 1, ok: false });

  expect(answer(parseRequest, {
    parse() {
      throw Object.assign(new RangeError('Parser crashed'), { offset: 0 });
    },
  })).toEqual({ type: 'error', id: 1, message: 'Parser crashed' });
});

it('requires an executable document projection and declines unknown grammars', () => {
  const binding = {
    documentKind: 0,
    operationKind: 1,
    fragmentKind: 2,
    parse: () => ({ kind: 0, definitions: [{ kind: 1 }, { kind: 2 }] }),
  };
  expect(answer(parseRequest, binding)).toEqual({ type: 'result', id: 1, ok: true });
  expect(answer(parseRequest, { ...binding, parse: () => ({ kind: 0, definitions: [{ kind: 3 }] }) }).type)
    .toBe('error');
  expect(answer({ ...parseRequest, grammar: 'unknown' }, binding).type).toBe('error');
});

it('fails an accepted coordinate when its projected kind or names differ', () => {
  const vector = {
    id: 'example',
    coordinate: '@private(scope:)',
    expected: { ok: true },
    reference: { production: 'directiveArgument' },
  };
  const binding = {
    parse: () => ({ kind: 4, name: 'private', argument: 'scope' }),
    project: node => ({ kind: 'directiveArgument', path: [node.name, node.argument] }),
  };
  expect(checkCoordinateVector(binding, vector)).toBeNull();
  expect(checkCoordinateVector(binding, { ...vector, reference: { production: 'member' } })).not.toBeNull();
  expect(checkCoordinateVector({ ...binding, parse: () => ({ kind: 4, name: 'private', argument: 'other' }) }, vector))
    .not.toBeNull();
});

it('rejects a failed checker, crashes and skipped executable vectors even with a successful exit', () => {
  const report = {
    format: 2, area: 'parse', implementation: 'gqqql', capabilities: ['parse'],
    provenance: { strict: true, vectors: 2, graded: 1, skipped: { 'needs capability parse-sdl': 1 } },
    checkerSelfTest: 'passed (10 negative controls)',
    cases: { submitted: 1, malformed: 0 }, adapterProblems: 0,
    checks: [{ id: 'sourceText', status: 'pass' }], findings: [], ok: true,
  };
  expect(acceptsKitReport('parse', 0, report)).toBe(true);
  expect(acceptsKitReport('parse', 0, { ...report, checkerSelfTest: 'failed' })).toBe(false);
  expect(acceptsKitReport('parse', 0, { ...report, findings: [{ kind: 'crash' }] })).toBe(false);
  expect(acceptsKitReport('parse', 0, {
    ...report, provenance: { ...report.provenance, skipped: { 'unsupported by the adapter': 1 } },
  })).toBe(false);
});

it('limits strict report waivers to the two execution location checks', () => {
  const report = {
    format: 2, area: 'execution', implementation: 'gqqql', capabilities: executionCapabilities,
    provenance: { strict: true, exhaustive: true, random: 1 },
    fixtures: [
      ...Array.from({ length: 26 }, (_, index) => ({ id: String(index), status: 'pass', cases: 3 })),
      { id: 'noPropagation', status: 'skipped', cases: 0, reason: 'needs error-propagation-off' },
    ],
    checkerSelfTest: 'passed (1 negative controls)',
    cases: { submitted: 78, malformed: 0 }, adapterProblems: 0,
    checks: [{ id: 'errorLocationsPresent', level: 'SHOULD', status: 'fail' }],
    findings: [], ok: false,
  };
  expect(acceptsKitReport('execution', 1, report)).toBe(true);
  expect(acceptsKitReport('execution', 1, { ...report, fixtures: report.fixtures.slice(1) })).toBe(false);
  expect(acceptsKitReport('execution', 1, {
    ...report, provenance: { ...report.provenance, skipped: { 'withheld outcome': 1 } },
  })).toBe(false);
  expect(acceptsKitReport('execution', 1, {
    ...report, checks: [...report.checks, { id: 'errorEntries', level: 'SHOULD', status: 'fail' }],
  })).toBe(false);
  expect(acceptsKitReport('execution', 1, { ...report, cases: { ...report.cases, crashed: 1 } }))
    .toBe(false);
});

it('executes the §4 User lookup through schema introspection metadata', () => {
  const { response } = answer({
    type: 'introspect',
    id: 2,
    sdl: 'scalar Date type Query { user: User } type User { id: String name: String birthday: Date }',
    query: '{ __type(name: "User") { name fields { name type { name } } } }',
  });
  expect(response).toEqual({ data: { __type: { name: 'User', fields: [
    { name: 'id', type: { name: 'String' } },
    { name: 'name', type: { name: 'String' } },
    { name: 'birthday', type: { name: 'Date' } },
  ] } } });
});

it('requires extension coverage and the current introspection profile', () => {
  const report = {
    format: 2, area: 'schema', implementation: 'gqqql', capabilities: ['schema', 'schema-extensions'],
    provenance: { strict: true, vectors: 2, graded: 1, skipped: { unspecified: 1 } },
    checkerSelfTest: 'passed (2 negative controls)',
    cases: { submitted: 1, malformed: 0 }, adapterProblems: 0,
    checks: [{ id: 'example', status: 'pass' }], findings: [], ok: true,
  };
  expect(acceptsKitReport('schema', 0, report)).toBe(true);
  expect(acceptsKitReport('schema', 0, { ...report, capabilities: ['schema'] })).toBe(false);
  const introspection = {
    ...report,
    area: 'introspect',
    capabilities: ['introspect', 'custom-directives'],
    provenance: { strict: true, vectors: 1 },
    profile: 'September2026',
  };
  expect(acceptsKitReport('introspect', 0, introspection)).toBe(true);
  expect(acceptsKitReport('introspect', 0, { ...introspection, profile: 'September2025' })).toBe(false);
});
