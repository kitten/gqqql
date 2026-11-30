import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module, { createRequire, registerHooks } from 'node:module';
import { Session } from 'node:inspector/promises';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const engines = ['@gqqql/schema', '@gqqql/schema-parser', '@gqqql/query-parser', '@gqqql/validation', '@gqqql/execution'];
const [engine, format, mode = 'raw'] = process.argv.slice(2);
assert(['native', 'shim'].includes(engine) && ['esm', 'cjs'].includes(format) &&
  ['raw', 'trace', 'init', 'cpu'].includes(mode),
  'Usage: node cold-import.mjs <native|shim> <esm|cjs> [raw|trace|init|cpu]');
const names = engine === 'native' ? engines : ['@gqqql/graphql-js'];
const times = [];
let current;
function timed(kind, target, fn) {
  const start = performance.now();
  const previous = current;
  const event = { kind, target, start, self: 0, elapsed: 0, child: 0 };
  current = event;
  times.push(event);
  try {
    return fn(event);
  } finally {
    event.elapsed = performance.now() - start;
    event.self = event.elapsed - event.child;
    if (previous) previous.child += event.elapsed;
    current = previous;
  }
}
if (mode === 'trace') {
  registerHooks({
    resolve(specifier, context, next) {
      return timed('resolve', specifier, event => {
        event.from = context.parentURL;
        const result = next(specifier, context);
        event.target = result.url;
        return result;
      });
    },
    load(url, context, next) {
      return timed('load', url, () => next(url, context));
    },
  });
  const oldCompile = Module.prototype._compile;
  Module.prototype._compile = function(source, filename, ...rest) {
    return timed('cjsCompileAndRun', filename, () => oldCompile.call(this, source, filename, ...rest));
  };
}
const initialisers = [
  ['schema-builtins', '/schema/dist/index.', 'const condition =', 'const defaultRoots ='],
  ['validation-schedules', '/validation/dist/index.', 'const standardRoutes =', 'const defaultVisitInfo ='],
  ['execution-idle-signal', '/execution/dist/index.', 'const quietSignal =', 'function requestError('],
  ['shim-ast-layouts', '/graphql-js/dist/_chunks/', 'const Kind = { ...KindValues };', 'const nativeByView ='],
  ['shim-directive-locations', '/graphql-js/dist/_chunks/', 'const locations = [', 'class GraphQLDirective '],
  ['shim-empty-schema', '/graphql-js/dist/_chunks/', 'const schema = schema$1.schemaFromConfig({ types: [] });', 'const isWellFormed ='],
  ['shim-scalar-plans', '/graphql-js/dist/_chunks/', "const GraphQLInt = scalar('Int');", 'function isSpecifiedScalarType('],
  ['shim-directives-and-meta-fields', '/graphql-js/dist/_chunks/', 'const GraphQLIncludeDirective =', 'function collectTypes('],
  ['shim-specified-rules', '/graphql-js/dist/_chunks/', 'const adapters = new Map();', 'const NoSchemaIntrospectionCustomRule ='],
  ['shim-token-kinds', '/graphql-js/dist/_chunks/', 'const TokenKind =', 'function isPunctuatorTokenKind('],
  ['shim-lexer-patterns', '/graphql-js/dist/_chunks/', 'const namePattern =', 'function match('],
];
const init = {};
const initKey = Symbol.for('gqqql.bench.cold-import');
if (mode === 'init') {
  const starts = new Map();
  globalThis[initKey] = (name, start) => {
    if (start) starts.set(name, performance.now());
    else init[name] = performance.now() - starts.get(name);
  };
  registerHooks({
    load(url, context, next) {
      const result = next(url, context);
      const probes = initialisers.filter(([, file]) => url.includes(file));
      if (!probes.length && !url.endsWith('/graphql-js/dist/index.cjs')) return result;
      let source = result.source?.toString() ?? readFileSync(new URL(url), 'utf8');
      const original = source;
      for (const [name, , start, end] of probes) {
        if (!source.includes('\n' + start) || !source.includes('\n' + end)) continue;
        const stamp = 'globalThis[Symbol.for("gqqql.bench.cold-import")](' + JSON.stringify(name);
        source = source.replace('\n' + start, '\n' + stamp + ', true);\n' + start)
          .replace('\n' + end, '\n' + stamp + ', false);\n' + end);
      }
      if (url.endsWith('/graphql-js/dist/index.cjs')) {
        const stamp = 'globalThis[Symbol.for("gqqql.bench.cold-import")]("shim-root-cjs-exports", ';
        source = source.replace(/\n(exports\.)/, '\n' + stamp + 'true);\n$1') + '\n' + stamp + 'false);\n';
      }
      return source === original ? result : { ...result, source };
    },
  });
}
const profiler = mode === 'cpu' ? new Session() : undefined;
if (profiler) {
  profiler.connect();
  await profiler.post('Profiler.enable');
  await profiler.post('Profiler.setSamplingInterval', { interval: 50 });
  await profiler.post('Profiler.start');
}
const start = performance.now();
if (format === 'cjs') {
  for (const name of names) require(name);
} else {
  await Promise.all(names.map(name => import(name)));
}
const importMs = performance.now() - start;
const profile = profiler && (await profiler.post('Profiler.stop')).profile;
profiler?.disconnect();
process.stdout.write(JSON.stringify({ engine, format, importMs, start, times, init, profile }) + '\n');
