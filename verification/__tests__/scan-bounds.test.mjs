import { createFetchHandler } from '@gqqql/runtime/fetch';
// @ref LLP 0005#unnecessary-work
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { GraphQLDirective, GraphQLSchema, specifiedDirectives, toNativeSchema } from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { createRunner } from '@gqqql/runtime/runner';
import { extendSchema, schemaFromConfig, schemaFromSDL } from '@gqqql/schema';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { specifiedRules } from '@gqqql/validation';
import { ruleCompletion, validate } from '@gqqql/validation/internal';

function callerKeys(file, name, position) {
  const path = fileURLToPath(new URL('../../packages/' + file, import.meta.url));
  const program = ts.createProgram([path], { noResolve: true, noLib: true, types: [] });
  const source = program.getSourceFile(path);
  const checker = program.getTypeChecker();
  const helper = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name.text === name);
  const symbol = checker.getSymbolAtLocation(helper.name);
  const fallback = helper.parameters[position].initializer;
  if (fallback) expect(ts.isArrayLiteralExpression(fallback) && fallback.elements.length === 0).toBe(true);
  const calls = [];
  function visit(node) {
    if (ts.isIdentifier(node) && node !== helper.name && checker.getSymbolAtLocation(node) === symbol) {
      const call = node.parent;
      expect(ts.isCallExpression(call) && call.expression === node).toBe(true);
      expect(call.arguments.some(ts.isSpreadElement)).toBe(false);
      const list = call.arguments[position] ?? fallback;
      expect(list && ts.isArrayLiteralExpression(list)).toBe(true);
      expect(list.elements.every(ts.isStringLiteral)).toBe(true);
      calls.push(list.elements.map(key => key.text));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return calls;
}

test('field-policy and security extra-key checks only receive fixed literal lists', () => {
  expect(callerKeys('schema/src/field-policies.ts', 'checkKeys', 2)).toEqual([
    ['pagination', 'bulkIds', 'costWeight', 'costMultiplier'], ['sizeArgument', 'defaultSize', 'maxSize'],
    ['argument', 'maxIds'], ['sizeArguments', 'defaultSize'],
  ]);
  expect(callerKeys('runtime/src/security.ts', 'group', 3)).toEqual([
    [], ['limits', 'introspection', 'deadlines', 'maskErrors', 'unknownListSize'], ['coordinateOverrides'],
    ['coordinateOverrides', 'mode'], [], ['preflightHeader'],
  ]);
  const document = parseSchema('type Query { value: Int }');
  expect(() => schemaFromSDL(document, { fieldPolicies: { 'Query.value': { unknown: true } } }))
    .toThrow('Unknown field-policy option: Query.value.unknown.');
  const schema = schemaFromSDL(document);
  expect(() => createFetchHandler(createRunner({ schema }), { http: { unknown: true } })).toThrow("Unknown security policy setting: unknown.");
  for (const security of [
    { unknown: true }, { limits: { unknown: true } }, { introspection: { unknown: true } },
    { deadlines: { unknown: true } },
    { limits: { coordinateOverrides: { 'Query.value': { unknown: true } } } },
  ]) expect(() => createRunner({ schema, security })).toThrow('Unknown security policy setting: unknown.');
});

test('implicit root discovery searches once per operation and extensions keep the same root names', () => {
  const roots = { query: 'Query', mutation: 'Mutation', subscription: 'Subscription' };
  for (const width of [1, 16, 128]) {
    const input = Array.from({ length: width }, (_, i) => 'type T' + i + ' { value: Int }').join(' ');
    const query = input + ' type Query { value: Int }';
    const extra = 'type Mutation { value: Int } type Subscription { value: Int }';
    const types = [...parseSchema(query + ' ' + extra).definitions];
    let passes = 0;
    types.some = function (predicate) {
      passes++;
      return Array.prototype.some.call(this, predicate);
    };
    const schema = schemaFromConfig({ types, description: 'implicit roots' });
    expect(schema.roots).toEqual(roots);
    expect(passes).toBe(3);
    const extended = extendSchema(schemaFromSDL(parseSchema(query)), parseSchemaExtension(extra));
    expect(extended.roots).toEqual(roots);
  }
});

test('programmatic conversion compares the five specified directives by identity', () => {
  expect(specifiedDirectives.map(directive => directive.name)).toEqual([
    'include', 'skip', 'deprecated', 'specifiedBy', 'oneOf',
  ]);
  const replacement = new GraphQLDirective({
    ...specifiedDirectives[0].toConfig(), description: 'caller directive',
  });
  const directives = [replacement, ...specifiedDirectives.slice(1)];
  const schema = toNativeSchema(new GraphQLSchema({ directives }));
  expect(schema.directives.get('include').description.value).toBe('caller directive');
  expect(schema.directives.get('skip').name).toBe('skip');
});

test('both completion checks use the fixed specified-factory inventory and preserve custom identity', () => {
  const builtins = Object.values(specifiedRules);
  expect(builtins).toHaveLength(30);
  expect(new Set(builtins).size).toBe(30);
  const schema = schemaFromSDL(parseSchema('type Query { value: Int }'));
  for (const rules of [builtins.slice(), builtins.slice().reverse(), [specifiedRules.fieldSelections]]) {
    const document = parse('{ missing }');
    const proof = { standard: false, rules: new WeakSet() };
    let calls = 0;
    const custom = () => { calls++; return {}; };
    const options = { [ruleCompletion]: proof, additionalRules: [...rules, custom, custom] };
    const errors = validate(schema, document, options);
    expect(errors).toHaveLength(1);
    expect(proof.standard).toBe(false);
    expect(proof.rules.has(custom)).toBe(true);
    expect(proof.rules.has(specifiedRules.fieldSelections)).toBe(false);
    expect(validate(schema, document, options)).toEqual(errors);
    expect(calls).toBe(1);
    const valid = { standard: false, rules: new WeakSet() };
    expect(validate(schema, parse('{ value }'), { ...options, [ruleCompletion]: valid })).toEqual([]);
    expect(valid.standard).toBe(true);
    expect(valid.rules.has(custom)).toBe(true);
    expect(valid.rules.has(specifiedRules.fieldSelections)).toBe(true);
    expect(calls).toBe(2);
  }
});
