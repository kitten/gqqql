import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { createRequire, registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const [engine, fixtureName, mode = 'time'] = process.argv.slice(2);
assert(['native', 'shim', 'stock'].includes(engine) && ['raw', 'time', 'alloc', 'count'].includes(mode),
  'Usage: validation-rules.mjs <native|shim|stock> <wide8192|fanout1024|mixed-192|tree10> [raw|time|alloc|count]');
if (mode === 'alloc') {
  assert(process.execArgv.includes('--no-turbo-inlining') && process.execArgv.includes('--no-maglev-inlining'),
    'Use --no-turbo-inlining --no-maglev-inlining for allocation attribution.');
}

const require = createRequire(import.meta.url);
const paths = new Map();
const knownRules = new Set();
const rows = new Map();
const counts = new Map();
let measuring = false;
let active;
let nested = 0;
let visits;

function count(key) {
  if (measuring && mode === 'count') counts.set(key, (counts.get(key) ?? 0) + 1);
}

function row(name) {
  let stats = rows.get(name);
  if (!stats) rows.set(name, stats = { factories: 0, enter: 0, leave: 0, micros: 0, bytes: 0 });
  return stats;
}

function timed(name, slot, invoke) {
  knownRules.add(name);
  const stats = row(name);
  return function (...args) {
    if (!measuring) return invoke.apply(this, args);
    const parent = active;
    if (mode === 'count') {
      active = name;
      stats[slot]++;
      try {
        return invoke.apply(this, args);
      } finally {
        active = parent;
      }
    }
    const previous = nested;
    nested = 0;
    active = name;
    const start = performance.now();
    try {
      return invoke.apply(this, args);
    } finally {
      const elapsed = (performance.now() - start) * 1000;
      stats[slot]++;
      stats.micros += elapsed - nested;
      active = parent;
      nested = previous + elapsed;
    }
  };
}

const nativeName = name => ({
  scheduledArgumentNames: 'argumentNames',
  scheduledFieldSelectionMerging: 'fieldSelectionMerging',
  '': 'allVariableUsagesAreAllowed',
})[name] ?? name;
const observeRules = mode === 'time' || mode === 'count';

const probe = {
  factory(rule, context) {
    const name = engine === 'stock' ? rule.name : nativeName(rule.name);
    knownRules.add(name);
    if (name === 'visitSpecifiedRules' || !observeRules) return rule(context);
    const visitor = timed(name, 'factories', rule)(context);
    for (const key of Object.keys(visitor)) {
      const hook = visitor[key];
      if (typeof hook === 'function') {
        visitor[key] = timed(name, key === 'leave' ? 'leave' : 'enter', hook);
      } else {
        if (hook.enter) hook.enter = timed(name, 'enter', hook.enter);
        if (hook.leave) hook.leave = timed(name, 'leave', hook.leave);
      }
    }
    return visitor;
  },
  context(enter, leave) {
    if (!observeRules) return;
    enter.enter = timed('@type context', 'enter', enter.enter);
    leave.leave = timed('@type context', 'leave', leave.leave);
  },
  references(visitor) {
    if (visitor && observeRules) visitor.enter = timed('@reference recorder', 'enter', visitor.enter);
    return visitor;
  },
  stockType(typeInfo) {
    if (!observeRules) return;
    typeInfo.enter = timed('@type context', 'enter', typeInfo.enter);
    typeInfo.leave = timed('@type context', 'leave', typeInfo.leave);
  },
  count,
  lookup(key) { count(key + (active ? ' · ' + active : '')); },
  mergeGate(selections) { count('native merge gate sets'); count('native merge gate width ' + selections.length); },
  stockVisit(root, visitor, keys, walk) {
    if (!measuring || mode !== 'count') return walk(root, visitor, keys);
    const previous = visits;
    visits = root.kind === 'Document' ? 'stock main' : 'stock variable walk';
    count(visits + ' passes');
    try {
      return walk(root, visitor, keys);
    } finally {
      visits = previous;
    }
  },
  stockNode() { count(visits + ' nodes'); },
};

globalThis[Symbol.for('gqqql.bench.validation-rules')] = probe;

function substitution(source, from, to) {
  assert.equal(source.split(from).length, 2, 'Expected one profiling anchor: ' + from);
  assert.equal(to.split('\n').length, from.split('\n').length);
  return source.replace(from, () => to);
}

function instrument(url, original) {
  const stockModule = url.replace(/\.mjs$/, '.js');
  const patch = (from, to) => { original = substitution(original, from, to); };
  const before = (anchor, statement) => patch(anchor, statement + ' ' + anchor);
  const body = (anchor, statement) => patch(anchor, anchor + ' ' + statement);
  if (url.includes('/packages/validation/dist/index.')) {
    const ranges = [];
    for (const match of original.matchAll(/^(?:const ([\w]+) = context =>|function ([\w]+)\()/gm)) {
      ranges.push([original.slice(0, match.index).split('\n').length - 1, match[1] ? nativeName(match[1]) : ({
        createContext: '@type context', recordReferences: '@reference recorder', usageRule: 'allVariableUsagesAreAllowed',
      })[match[2]]]);
    }
    paths.set(fileURLToPath(url), ranges);
    patch('rules.map(rule => rule(context))', 'rules.map(rule => p.factory(rule, context))');
    before('const rulesInOrder =', 'p.context(enter, leave);');
    patch('= recordReferences(context, customRules === undefined && !fragmentArguments && operations > 1);',
      '= p.references(recordReferences(context, customRules === undefined && !fragmentArguments && operations > 1));');
    const visitor = url.endsWith('.cjs') ? 'visitor.' : '';
    before(visitor + 'visit(document, ' + visitor + 'compose(enter, ...rulesInOrder, leave));', 'p.count("native main passes");');
    before(visitor + 'visitAll(document, {', 'p.count("native main passes");');
    body('function mayMergeFields({ selections }) {', 'p.mergeGate(selections);');
    body('function addScope(set, parent) {', 'p.count("native merge scopes indexed");');
    patch('for (const selection of set.selections) {\n            switch (selection.kind) {',
      'for (const selection of set.selections) {\n            p.count("native merge selections indexed"); switch (selection.kind) {');
    body('function collectFields(scope, fragments, root, visited) {', 'p.count("native merge collection requests");');
    patch('const current = pending[index];\n        for (const [name, fields] of current.direct) {',
      'const current = pending[index]; p.count("native merge expansion scopes");\n        for (const [name, fields] of current.direct) {');
    body('for (const spread of current.spreads) {', 'p.count("native merge spread edges");');
    before('if (left === right)\n            return;\n        if (left.id > right.id)', 'p.count("native occurrence pair attempts");');
    before('compared.set(right.id, exclusive ? Comparison.ShapeOnly : Comparison.Full);',
      'p.count("native occurrence pair checked");');
  } else if (/\/packages\/graphql-js\/dist\/_chunks\/validation-.*\.cjs$/.test(url)) {
    patch('const visitor = factory(context);', 'const visitor = p.factory(factory, context);');
  } else if (/\/packages\/schema\/dist\/index\.[cm]?js$/.test(url)) {
    body('function getField(schema, type, name) {', 'p.lookup("schema getField");');
    body('function unwrapType(type) {', 'p.lookup("schema unwrapType");');
  } else if (stockModule.endsWith('/graphql/validation/validate.js')) {
    const parallel = url.endsWith('.mjs') ? 'visitInParallel' : '(0, visitor_ts_1.visitInParallel)';
    const anchor = 'const visitor = ' + parallel + '(rules.map((rule) => rule(context)));';
    patch(anchor, 'p.stockType(typeInfo); ' + anchor.replace('rule(context)', 'p.factory(rule, context)'));
  } else if (stockModule.endsWith('/graphql/language/visitor.js')) {
    const keys = url.endsWith('.mjs') ? 'QueryDocumentKeys' : 'ast_ts_1.QueryDocumentKeys';
    const anchor = 'function visit(root, visitor, visitorKeys = ' + keys + ') {';
    body(anchor, 'return p.stockVisit(root, visitor, visitorKeys, tracedVisit); } function tracedVisit(root, visitor, visitorKeys) {');
    before('const visitFn = isLeaving', 'if (!isLeaving) p.stockNode();');
  } else if (stockModule.endsWith('/graphql/validation/ValidationContext.js')) {
    body('if (!spreads) {', 'p.count("stock spread walks");');
    body('for (const selection of set.selections) {', 'p.count("stock spread selections");');
    body('getFragment(name) {', 'p.lookup("stock fragment lookup");');
  } else if (stockModule.endsWith('/graphql/utilities/TypeInfo.js')) {
    before('fieldDef = schema.getField(parentType, node.name.value);', 'p.lookup("stock schema getField");');
  } else if (stockModule.endsWith('/graphql/validation/rules/OverlappingFieldsCanBeMergedRule.js')) {
    body('if (!collectFieldsResult) {', 'p.count("stock merge collection misses");');
    body('for (const selection of selectionSet.selections) {', 'p.count("stock merge selections");');
    before('fieldDef = parentType.getFields()[fieldName];', 'p.count("stock merge schema getFields");');
    before('const fragment1 = fragmentSpread1.definition;', 'p.count("stock fragment pair attempts");');
    before('comparedFragmentPairs.add(fragment1, fragment2, areMutuallyExclusive);', 'p.count("stock fragment pair new");');
    before('const fragment = fragmentSpread.definition;', 'p.count("stock fields-fragment attempts");');
    before('comparedFieldsAndFragmentPairs.add(collectFieldsResult, fragment, areMutuallyExclusive);',
      'p.count("stock fields-fragment new");');
    body('function findConflict(validationContext, ruleContext, parentFieldsAreMutuallyExclusive, responseName, fieldDetails1, scope1, fieldDetails2, scope2) {',
      'p.count("stock occurrence pair attempts");');
  } else return undefined;
  return original + '\nconst p = globalThis[Symbol.for("gqqql.bench.validation-rules")];\n';
}

const hook = mode === 'raw' ? undefined : registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!/\/packages\/(validation|schema|graphql-js)\/dist\/|\/graphql\/(language|validation|utilities)\//.test(url)) return loaded;
    const source = instrument(url, loaded.source?.toString() ?? readFileSync(new URL(url), 'utf8'));
    return source === undefined ? loaded : { ...loaded, source };
  },
});

const { scoreFixture, requestText } = await import('./scoreboard-fixtures.mjs');
const { scaledDocuments } = await import('./pipeline-workloads.mjs');
const { tree } = await import('./execution-workloads.ts');
const scaled = { wide8192: 'wide document 8192', fanout1024: 'fragment fan-out 1024' }[fixtureName];
const fixture = scaled ? scaledDocuments().find(({ name }) => name === scaled) :
  fixtureName === 'tree10' ? tree(1, 10) : scoreFixture(fixtureName);
assert(fixture);
let parse, validate;
if (engine === 'native') {
  const [query, language, schemaAPI, validation] = await Promise.all([
    import('@gqqql/query-parser'), import('@gqqql/schema-parser'), import('@gqqql/schema'), import('@gqqql/validation'),
  ]);
  const schema = schemaAPI.schemaFromSDL(language.parseSchema(fixture.sdl));
  parse = query.parse;
  validate = document => validation.validate(schema, document);
} else {
  const graphql = engine === 'shim' ? await import('@gqqql/graphql-js') : require('graphql');
  assert.equal(graphql.version, '17.1.0');
  const schema = graphql.buildSchema(fixture.sdl);
  parse = source => graphql.parse(source, { noLocation: true });
  validate = document => graphql.validate(schema, document);
  if (engine === 'stock') for (const rule of graphql.specifiedRules) knownRules.add(rule.name);
}
hook?.deregister();

let sequence = 0;
assert.deepEqual(validate(parse(requestText(fixture.query, sequence++))), []);
const width = Number(process.env.GQQQL_VALIDATION_RULE_MS ?? 250);

function validationSample(document) {
  return validate(document);
}

function lap(ms) {
  let requests = 0, elapsed = 0;
  const start = performance.now();
  do {
    const document = parse(requestText(fixture.query, sequence++));
    const before = performance.now();
    measuring = true;
    const errors = validationSample(document);
    measuring = false;
    elapsed += performance.now() - before;
    if (errors.length) assert.fail(JSON.stringify(errors));
    requests++;
  } while (performance.now() - start < ms);
  return { requests, micros: elapsed * 1000 / requests };
}

function allocationPhase({ url, lineNumber }) {
  if (engine === 'stock') {
    const rule = /\/validation\/rules\/(\w+Rule)\.m?js$/.exec(url)?.[1];
    if (rule && knownRules.has(rule)) return rule;
  }
  const ranges = paths.get(url.startsWith('file:') ? fileURLToPath(url) : url);
  if (!ranges) return undefined;
  const name = ranges.findLast(([line]) => line <= lineNumber)?.[1];
  return name?.startsWith('@') || knownRules.has(name) ? name : undefined;
}

lap(width * 2);
rows.clear();
counts.clear();
let laps;
if (mode === 'alloc') {
  const session = new Session();
  session.connect();
  await session.post('HeapProfiler.startSampling', { samplingInterval: 4096,
    includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  laps = [lap(width * 3)];
  const { profile } = await session.post('HeapProfiler.stopSampling');
  session.disconnect();
  const byId = new Map();
  function collect(node, inherited) {
    const name = inherited ? allocationPhase(node.callFrame) ?? inherited :
      node.callFrame.functionName === 'validationSample' ? '@validation infrastructure' : undefined;
    byId.set(node.id, name);
    for (const child of node.children) collect(child, name);
  }
  collect(profile.head);
  for (const sample of profile.samples) {
    const name = byId.get(sample.nodeId);
    if (name) row(name).bytes += sample.size;
  }
} else {
  laps = [lap(width), lap(width), lap(width)];
}
const requests = laps.reduce((sum, lap) => sum + lap.requests, 0);
if (observeRules) assert(rows.get('@type context')?.enter > 0, 'The validation traversal must hit the probe.');
if (mode === 'alloc') assert([...knownRules].some(name => rows.get(name)?.bytes > 0), 'Expected sampled rule allocations.');
for (const name of knownRules) row(name);
console.log(JSON.stringify({
  engine, fixtureName, mode, node: process.version, laps,
  rules: Object.fromEntries([...rows].map(([name, stats]) => [name,
    Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, value / requests]))])),
  counts: Object.fromEntries([...counts].map(([key, value]) => [key, value / requests])),
}));
