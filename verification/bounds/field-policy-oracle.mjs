// @ref LLP 0018#before-execution
// @ref LLP 0021#choose-a-property
import assert from 'node:assert/strict';
import { vi } from 'vitest';
import { Kind } from '@gqqql/ast';
import { createGraphQL } from '@gqqql/runtime';
import { factors, matrix } from '../harness/property.mjs';

function unwrapTypeName(type) {
  while (type.kind !== Kind.NamedType) type = type.type;
  return type.name;
}

function listDepthOf(type) {
  let depth = 0;
  let cur = type;
  while (cur.kind !== Kind.NamedType) {
    if (cur.kind === Kind.ListType) depth++;
    cur = cur.type;
  }
  return depth;
}

function evalConstOrVar(node, vars) {
  if (!node) return undefined;
  switch (node.kind) {
    case Kind.Variable:
      return Object.hasOwn(vars, node.name) ? vars[node.name] : undefined;
    case Kind.Int:
      return Number(node.value);
    case Kind.Float:
      return Number(node.value);
    case Kind.String:
      return node.value;
    case Kind.Boolean:
      return node.value;
    case Kind.Null:
      return null;
    case Kind.Enum:
      return node.value;
    case Kind.List:
      return node.items.map(v => evalConstOrVar(v, vars));
    case Kind.Object: {
      const out = {};
      for (const f of node.fields) out[f.name] = evalConstOrVar(f.value, vars);
      return out;
    }
    default:
      return undefined;
  }
}

function concreteMatches(schema, objectType, condition) {
  if (!condition || condition === objectType.name) return true;
  const target = schema.types.get(condition);
  if (!target) return false;
  if (target.kind === Kind.ObjectType) return target.name === objectType.name;
  const possible = schema.possibleTypes.get(condition) ?? [];
  return possible.some(obj => obj.name === objectType.name);
}

function evalArgValue(fieldDef, fieldNode, argName, vars) {
  const argNode = fieldNode.arguments.find(a => a.name === argName);
  const argDef = fieldDef.argumentMap.get(argName);
  let val = argNode ? evalConstOrVar(argNode.value, vars) : undefined;
  if (val === undefined && argDef?.defaultValue) {
    val = evalConstOrVar(argDef.defaultValue, vars);
  }
  return val;
}

function evalCostMultiplierArg(fieldDef, fieldNode, argName, vars) {
  const argNode = fieldNode.arguments.find(a => a.name === argName);
  const argDef = fieldDef.argumentMap.get(argName);
  let val = argNode ? evalConstOrVar(argNode.value, vars) : undefined;
  if (val === undefined && argDef?.defaultValue?.kind === Kind.Int) {
    val = Number(argDef.defaultValue.value);
  }
  return val;
}

function directiveSkipped(directives, vars) {
  for (const dir of directives) {
    if (dir.name === 'skip') {
      const arg = dir.arguments.find(a => a.name === 'if');
      if (evalConstOrVar(arg?.value, vars) === true) return true;
    } else if (dir.name === 'include') {
      const arg = dir.arguments.find(a => a.name === 'if');
      if (evalConstOrVar(arg?.value, vars) === false) return true;
    }
  }
  return false;
}

function referenceOperationCost(schema, document, rawVars = {}, operationName = undefined) {
  const fragments = new Map();
  let operation;
  for (const def of document.definitions) {
    if (def.kind === Kind.Fragment) fragments.set(def.name, def);
    else if (def.kind === Kind.Operation) {
      if (operationName === undefined || def.name === operationName) operation ??= def;
    }
  }
  assert.ok(operation, 'Expected operation definition');

  const rootVars = { ...rawVars };
  for (const v of operation.variables) {
    if (!(v.name in rootVars) && v.defaultValue !== null) {
      rootVars[v.name] = evalConstOrVar(v.defaultValue, {});
    }
  }

  const rootTypeName = schema.roots[operation.operation];
  const rootType = schema.types.get(rootTypeName);
  assert.ok(rootType && rootType.kind === Kind.ObjectType);

  let totalCost = 0;
  let inputLimitError = false;

  function collectConcrete(sets, entries, objectType) {
    const byKey = new Map();
    const visitSet = (set, vars, visited) => {
      for (const sel of set.selections) {
        if (directiveSkipped(sel.directives, vars)) continue;
        if (sel.kind === Kind.Field) {
          const key = sel.alias ?? sel.name;
          let entry = byKey.get(key);
          if (!entry) {
            entry = { node: sel, vars, children: [] };
            byKey.set(key, entry);
          }
          if (sel.selectionSet) entry.children.push({ set: sel.selectionSet, vars });
        } else if (sel.kind === Kind.InlineFragment) {
          if (concreteMatches(schema, objectType, sel.typeCondition)) {
            visitSet(sel.selectionSet, vars, visited);
          }
        } else if (sel.kind === Kind.FragmentSpread) {
          if (visited.has(sel.name)) continue;
          const frag = fragments.get(sel.name);
          if (!frag || !concreteMatches(schema, objectType, frag.typeCondition)) continue;
          visited.add(sel.name);
          const nextVars = { ...vars };
          if (frag.variables.length) {
            const supplied = new Map();
            for (const a of sel.arguments) supplied.set(a.name, evalConstOrVar(a.value, vars));
            for (const p of frag.variables) {
              const v = supplied.has(p.name)
                ? supplied.get(p.name)
                : p.defaultValue !== null
                  ? evalConstOrVar(p.defaultValue, {})
                  : undefined;
              nextVars[p.name] = v;
            }
          }
          visitSet(frag.selectionSet, nextVars, visited);
        }
      }
    };
    for (let i = 0; i < sets.length; i++) visitSet(sets[i], entries[i], new Set());
    return [...byKey.values()];
  }

  function walkObject(sets, entries, objectType, multiplier) {
    const fields = collectConcrete(sets, entries, objectType);
    for (const field of fields) {
      const name = field.node.name;
      if (name.startsWith('__')) {
        if (multiplier) totalCost += multiplier;
        continue;
      }
      const fieldDef = objectType.fieldMap.get(name);
      if (!fieldDef) continue;
      const policy = schema.fieldPolicies?.[objectType.name + '.' + name];

      let pageSize;
      if (policy?.bulkIds) {
        const raw = evalArgValue(fieldDef, field.node, policy.bulkIds.argument, field.vars);
        if (Array.isArray(raw) && raw.length > (policy.bulkIds.maxIds ?? 50)) {
          inputLimitError = true;
          return;
        }
      }
      if (policy?.pagination) {
        const { sizeArgument, defaultSize = 20, maxSize = 100 } = policy.pagination;
        const raw = evalArgValue(fieldDef, field.node, sizeArgument, field.vars);
        if (raw != null && raw < 0) {
          inputLimitError = true;
          return;
        }
        const value = raw ?? (defaultSize === Infinity ? undefined : defaultSize);
        if (value === undefined) {
          if (maxSize !== Infinity) {
            inputLimitError = true;
            return;
          }
        } else {
          pageSize = Math.min(value, maxSize);
        }
      }

      let size;
      if (typeof policy?.costMultiplier === 'number') {
        size = policy.costMultiplier;
      } else if (Array.isArray(policy?.costMultiplier)) {
        let maxArg;
        for (const argName of policy.costMultiplier) {
          const val = evalCostMultiplierArg(fieldDef, field.node, argName, field.vars);
          if (val == null) continue;
          if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0) {
            inputLimitError = true;
            return;
          }
          maxArg = maxArg === undefined ? val : Math.max(maxArg, val);
        }
        size = maxArg;
      } else {
        size = pageSize;
      }

      const depth = listDepthOf(fieldDef.type);
      const page = size === 0 && !depth ? 1 : (size ?? 1);
      const unknownLayers =
        typeof policy?.costMultiplier === 'number'
          ? 0
          : size === undefined
            ? depth
            : Math.max(0, depth - 1);
      const weight = Math.max(1, page) * (policy?.costWeight ?? 1) + page * unknownLayers;
      if (multiplier) totalCost += multiplier * weight;

      if (!field.children.length) continue;
      const returnType = schema.types.get(unwrapTypeName(fieldDef.type));
      if (!returnType) continue;
      const childSets = field.children.map(c => c.set);
      const childVars = field.children.map(c => c.vars);
      const nextMultiplier = multiplier * page;
      if (returnType.kind === Kind.ObjectType) {
        walkObject(childSets, childVars, returnType, nextMultiplier);
      } else if (returnType.kind === Kind.InterfaceType || returnType.kind === Kind.UnionType) {
        const members = schema.possibleTypes.get(returnType.name) ?? [];
        for (const member of members) {
          walkObject(childSets, childVars, member, nextMultiplier);
          if (inputLimitError) return;
        }
      }
      if (inputLimitError) return;
    }
  }

  walkObject([operation.selectionSet], [rootVars], rootType, 1);
  return { cost: totalCost, inputLimitError };
}

export function fieldPolicyOracleProperties({ property }) {
  abstractGroupCostOracleProperty(property);
  derivedGroupCapAndDeadlineProperty(property);
  warmRecipeAndEdgeCasesProperty(property);
}

function abstractGroupCostOracleProperty(property) {
  const api = createGraphQL({ features: { fragmentArguments: true } });
  const sdl = `
    scalar Tag
    input DeepFilter {
      tag: Tag
      ratio: Float = 1.5
      active: Boolean = false
      nested: DeepFilter
      tags: [Tag]
    }
    interface Child {
      id: Int!
      score: Int
    }
    type C0 implements Child { id: Int! score: Int c0Only: String }
    type C1 implements Child { id: Int! score: Int c1Only: String }
    union ChildUnion = C0 | C1
    type SubA { val: Int }
    type SubB { val: Int }
    interface Base {
      id: Int!
      items(first: Int = 2, filter: DeepFilter, ids: [ID]): [Child]
      unionItems(first: Int = 2): [ChildUnion]
    }
    type T0 implements Base {
      id: Int!
      items(first: Int = 2, filter: DeepFilter, ids: [ID]): [Child]
      unionItems(first: Int = 2): [ChildUnion]
      narrow: SubA
    }
    type T1 implements Base {
      id: Int!
      items(first: Int = 2, filter: DeepFilter, ids: [ID]): [Child]
      unionItems(first: Int = 2): [ChildUnion]
      narrow: SubB
    }
    type T2 implements Base {
      id: Int!
      items(first: Int = 2, filter: DeepFilter, ids: [ID]): [Child]
      unionItems(first: Int = 2): [ChildUnion]
      narrow: SubA
    }
    type T3 implements Base {
      id: Int!
      items(first: Int = 2, filter: DeepFilter, ids: [ID]): [Child]
      unionItems(first: Int = 2): [ChildUnion]
      narrow: SubB
    }
    type Query {
      base: Base
      bases(first: Int = 2): [Base]
    }
    type Mutation {
      write(first: Int = 2): [Base]
    }
  `;

  const schema = api.schemaFromSDL(sdl, {
    fieldPolicies: {
      'Query.bases': {
        costWeight: 2,
        pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 },
      },
      'Mutation.write': {
        costWeight: 2,
        pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 },
      },
      'Base.items': {
        costWeight: 3,
        pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 4 },
        bulkIds: { argument: 'ids', maxIds: 2 },
      },
      'T3.items': {
        costWeight: 5,
        pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 4 },
        bulkIds: { argument: 'ids', maxIds: 2 },
      },
      'Base.unionItems': {
        costWeight: 2,
        pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 4 },
      },
      'C0.score': { costWeight: 2 },
      'C1.score': { costWeight: 4 },
      'SubA.val': { costWeight: 1 },
      'SubB.val': { costWeight: 3 },
    },
  });

  const scalars = new Map([
    [
      'Tag',
      {
        coerceInput: v => String(v),
        coerceLiteral: node => (node.kind === Kind.String ? node.value : undefined),
        coerceResult: v => String(v),
      },
    ],
  ]);

  property({
    name: 'field policy reference cost oracle',
    states: ['admittedExact', 'rejectedMinusOne', 'inputLimitRejected', 'warmAgreed'],
    ...factors({
      op: ['query', 'mutation'],
      childKind: ['interface', 'union', 'both'],
      firstVal: [-1, 0, 2, 4, 6],
      idsCount: [0, 2, 3],
      fragMode: ['none', 'repeatedSame', 'repeatedDiff', 'nonNullParam'],
      filterMode: ['none', 'nestedScalar'],
      narrowBranch: [false, true],
    }),
    draws: 56,
    async predicate({ op, childKind, firstVal, idsCount, fragMode, filterMode, narrowBranch }, observe) {
      const ids = Array.from({ length: idsCount }, (_, i) => `"id${i}"`).join(', ');
      const filterArg =
        filterMode === 'nestedScalar'
          ? ', filter: { tag: "a", ratio: 2.5, active: false, tags: ["x", "y"], nested: { tag: "b", active: true } }'
          : '';
      const idsArg = idsCount > 0 ? `, ids: [${ids}]` : '';
      const itemSel =
        childKind === 'interface'
          ? `items(first: $n${filterArg}${idsArg}) { id score ... on C0 { c0Only } ... on C1 { c1Only } }`
          : childKind === 'union'
            ? `unionItems(first: $n) { ... on C0 { id score } ... on C1 { id score } }`
            : `items(first: $n${filterArg}${idsArg}) { id score } unionItems(first: $n) { ... on C0 { score } ... on C1 { score } }`;
      const narrowSel = narrowBranch
        ? '... on T0 { narrow { val } } ... on T1 { narrow { val } } ... on T2 { narrow { val } }'
        : '';

      let fragDecl = '';
      let fragSpread = '';
      let extraRoot = '';
      if (fragMode === 'repeatedSame') {
        fragDecl = `fragment F($k: Int = 2, $b: Boolean = false, $r: Float = 1.5) on Base { a: items(first: $k, filter: { active: $b, ratio: $r }) { id score } }`;
        fragSpread = '...F(k: 2, b: false, r: 1.5) ...F(k: 2, b: false, r: 1.5)';
      } else if (fragMode === 'repeatedDiff') {
        fragDecl = `fragment F($k: Int = 2, $b: Boolean = false, $r: Float = 1.5) on Base { a: items(first: $k, filter: { active: $b, ratio: $r }) { id score } }`;
        fragSpread = '...F(k: 1, b: false, r: 1.5)';
        extraRoot =
          op === 'mutation'
            ? ' second: write(first: 1) { ...F(k: 2, b: true, r: 2.5) }'
            : ' second: bases(first: 1) { ...F(k: 2, b: true, r: 2.5) }';
      } else if (fragMode === 'nonNullParam') {
        fragDecl = `fragment F($req: Int!) on Base { a: items(first: $req) { id score } }`;
        fragSpread = '...F(req: $n)';
      }

      const rootField = op === 'mutation' ? 'write(first: 2)' : 'bases(first: 2)';
      const query = `${op} Q($n: Int = 2) { ${rootField} { id ${itemSel} ${narrowSel} ${fragSpread} }${extraRoot} }\n${fragDecl}`;
      const doc = api.parse(query);
      assert.deepEqual(api.validate(schema, doc), []);

      const vars = { n: firstVal };
      const expected = referenceOperationCost(schema, doc, vars);

      let writes = 0;
      const makeRunner = maxOperationCost =>
        api.createRunner({
          schema,
          scalars,
          security: { limits: { maxOperationCost } },
          plainResolvers: {
            'Query.bases': () => [],
            'Mutation.write': () => {
              writes++;
              return [];
            },
          },
        });

      if (expected.inputLimitError) {
        const runner = makeRunner(10_000);
        const cold = await runner.run({ query, variables: vars });
        const warm = await runner.run({ query, variables: vars });
        assert.equal(cold.phase, 'input');
        assert.equal(warm.phase, 'input');
        assert.equal(cold.result.errors?.[0]?.extensions?.code, 'INPUT_LIMIT_EXCEEDED');
        assert.equal(writes, 0);
        observe('inputLimitRejected', cold.result.errors?.[0]?.extensions?.code);
        observe('warmAgreed', true);
        return;
      }

      assert.ok(expected.cost > 0, 'Expected positive reference cost');
      const exactRunner = makeRunner(expected.cost);
      const exactCold = await exactRunner.run({ query, variables: vars });
      const exactWarm = await exactRunner.run({ query, variables: vars });
      assert.equal(
        exactCold.phase,
        'execution',
        `Expected admission at exact cost ${expected.cost}, got ${JSON.stringify(exactCold.result)}`,
      );
      assert.equal(exactWarm.phase, 'execution');
      observe('admittedExact', expected.cost > 10);

      writes = 0;
      const belowRunner = makeRunner(expected.cost - 1);
      const belowCold = await belowRunner.run({ query, variables: vars });
      const belowWarm = await belowRunner.run({ query, variables: vars });
      assert.equal(
        belowCold.phase,
        'input',
        `Expected rejection at cost ${expected.cost - 1}, got ${JSON.stringify(belowCold.result)}`,
      );
      assert.equal(belowWarm.phase, 'input');
      assert.equal(belowCold.result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
      assert.equal(writes, 0, 'Rejected mutation executed write resolver');
      observe('rejectedMinusOne', true);
      observe('warmAgreed', true);
    },
  });
}

function buildDerivedCapSchema(api) {
  const targetCount = 17;
  const fieldCount = 264;
  const targetTypes = Array.from(
    { length: targetCount },
    (_, i) => `type N${i} implements Sub { v: Int extra: Int }`,
  ).join('\n');

  const pairs = Array.from({ length: fieldCount }, (_, i) => {
    const a = Math.floor(i / (targetCount - 1));
    const rawB = i % (targetCount - 1);
    const b = rawB >= a ? rawB + 1 : rawB;
    return [a, b];
  });

  const ifaceFields = pairs.map((_, i) => `f${i}: Sub`).join('\n');
  const fieldsWA = pairs.map(([a], i) => `f${i}: N${a}`).join('\n');
  const fieldsWB = pairs.map(([, b], i) => `f${i}: N${b}`).join('\n');
  const fieldsWC = pairs.map(([a], i) => `f${i}: N${a}`).join('\n');

  const sdl = `
    interface Sub { v: Int extra: Int }
    ${targetTypes}
    interface Wide {
      dup: Sub
      uniform: Sub
      self: Wide
      ${ifaceFields}
    }
    interface WAB implements Wide {
      dup: Sub
      uniform: Sub
      self: Wide
      ${ifaceFields}
    }
    type WA implements Wide & WAB {
      dup: N0
      uniform: N0
      self: WA
      ${fieldsWA}
    }
    type WB implements Wide & WAB {
      dup: N1
      uniform: N0
      self: WB
      ${fieldsWB}
    }
    type WC implements Wide {
      dup: N0
      uniform: N1
      self: WC
      ${fieldsWC}
    }
    interface Partial { p: Sub }
    type U0 implements Partial { p: Sub }
    type U1 implements Partial { p: N0 }
    type U2 implements Partial { p: N1 }
    type U3 implements Partial { p: N2 }
    type U4 implements Partial { p: Sub }
    type Query {
      wide: Wide
      partial: Partial
    }
  `;

  const fieldPolicies = {};
  for (let i = 0; i < targetCount; i++) {
    fieldPolicies[`N${i}.v`] = { costWeight: 1 + (i % 5) };
    fieldPolicies[`N${i}.extra`] = { costWeight: 2 + (i % 3) };
  }
  return {
    schema: api.schemaFromSDL(sdl, { fieldPolicies }),
    fieldCount,
  };
}

function derivedGroupCapAndDeadlineProperty(property) {
  const api = createGraphQL();
  const { schema, fieldCount } = buildDerivedCapSchema(api);

  const preCapQuery = `{
    wide {
      f0 { v }
      f1 { v }
      dup { v }
      self { f0 { v } }
      ... on WAB { uniform { v } }
    }
    partial { p { v ... on N1 { extra } } }
    p2: partial { p { v ... on N2 { extra } } }
  }`;
  const wideQuery =
    '{ wide { ' + Array.from({ length: fieldCount }, (_, i) => `f${i} { v }`).join(' ') + ' } }';
  const sliceQuery = '{ wide { f0 { v } } }';

  const preCapDoc = api.parse(preCapQuery, { maxTokens: 4096 });
  const wideDoc = api.parse(wideQuery, { maxTokens: 4096 });
  const sliceDoc = api.parse(sliceQuery);
  assert.deepEqual(api.validate(schema, preCapDoc), []);
  assert.deepEqual(api.validate(schema, wideDoc), []);
  assert.deepEqual(api.validate(schema, sliceDoc), []);

  const expectedPreCap = referenceOperationCost(schema, preCapDoc, {});
  const expectedWide = referenceOperationCost(schema, wideDoc, {});
  const expectedSlice = referenceOperationCost(schema, sliceDoc, {});

  property({
    name: 'field policy derived group cap and input deadline',
    states: [
      'preCapExact',
      'capAdmitted',
      'capRejected',
      'timeoutObject',
      'timeoutBoundaries',
      'timeoutSlice',
      'timeoutCheckScopes',
    ],
    ...matrix({
      mode: [
        'preCapAndExactCap',
        'belowCap',
        'timeoutObject',
        'timeoutBoundaries',
        'timeoutSlice',
        'timeoutCheckScopes',
      ],
    }),
    draws: 2,
    async predicate({ mode }, observe) {
      if (mode === 'preCapAndExactCap') {
        const fresh = buildDerivedCapSchema(api).schema;
        const preRunner = api.createRunner({
          schema: fresh,
          security: {
            limits: {
              maxOperationCost: expectedPreCap.cost,
              maxTokens: 4096,
              maxExpandedSelections: 4096,
            },
          },
          plainResolvers: { 'Query.wide': () => null, 'Query.partial': () => null },
        });
        for (let pass = 0; pass < 5; pass++) {
          const res = await preRunner.run({ query: preCapQuery });
          assert.equal(res.phase, 'execution', JSON.stringify(res.result));
        }
        const preBelow = api.createRunner({
          schema: fresh,
          security: {
            limits: {
              maxOperationCost: expectedPreCap.cost - 1,
              maxTokens: 4096,
              maxExpandedSelections: 4096,
            },
          },
          plainResolvers: { 'Query.wide': () => null, 'Query.partial': () => null },
        });
        const preRej = await preBelow.run({ query: preCapQuery });
        assert.equal(preRej.phase, 'input');
        assert.equal(preRej.result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
        observe('preCapExact', true);

        const capRunner = api.createRunner({
          schema: fresh,
          security: {
            limits: {
              maxOperationCost: expectedWide.cost,
              maxTokens: 4096,
              maxExpandedSelections: 4096,
            },
          },
          plainResolvers: { 'Query.wide': () => null },
        });
        const cold = await capRunner.run({ query: wideQuery });
        const warm = await capRunner.run({ query: wideQuery });
        assert.equal(cold.phase, 'execution', JSON.stringify(cold.result));
        assert.equal(warm.phase, 'execution', JSON.stringify(warm.result));
        observe('capAdmitted', true);
        return;
      }

      if (mode === 'belowCap') {
        const runner = api.createRunner({
          schema,
          security: {
            limits: {
              maxOperationCost: expectedWide.cost - 1,
              maxTokens: 4096,
              maxExpandedSelections: 4096,
            },
          },
          plainResolvers: { 'Query.wide': () => null },
        });
        const { phase, result } = await runner.run({ query: wideQuery });
        assert.equal(phase, 'input');
        assert.equal(result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
        observe('capRejected', true);
        return;
      }

      if (mode === 'timeoutCheckScopes') {
        const runner = api.createRunner({
          schema,
          security: {
            limits: { maxOperationCost: expectedSlice.cost + 50 },
            deadlines: { queryMs: 10 },
          },
          plainResolvers: { 'Query.wide': () => null },
        });
        let calls = 0;
        let fireAt = Infinity;
        const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
          calls++;
          return calls >= fireAt ? 1000 : 0;
        });
        try {
          for (let pass = 0; pass < 5; pass++) {
            const ok = await runner.run({ query: sliceQuery });
            assert.equal(ok.phase, 'execution', JSON.stringify(ok.result));
          }
          calls = 0;
          fireAt = 2;
          const timedOut = await runner.run({ query: sliceQuery });
          assert.equal(timedOut.phase, 'input');
          assert.equal(timedOut.result.errors?.[0]?.extensions?.code, 'OPERATION_TIMEOUT');
          assert.equal(calls, 2);
          observe('timeoutCheckScopes', true);
        } finally {
          nowSpy.mockRestore();
        }
        return;
      }

      const fresh = buildDerivedCapSchema(api).schema;
      const fireAt = mode === 'timeoutObject' ? 2 : mode === 'timeoutBoundaries' ? 3 : 4;
      let calls = 0;
      const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
        calls++;
        return calls >= fireAt ? 1000 : 0;
      });
      try {
        const runner = api.createRunner({
          schema: fresh,
          security: {
            limits: { maxOperationCost: expectedSlice.cost + 50 },
            deadlines: { queryMs: 10 },
          },
          plainResolvers: { 'Query.wide': () => null },
        });
        const { phase, result } = await runner.run({ query: sliceQuery });
        assert.equal(phase, 'input');
        assert.equal(result.errors?.[0]?.extensions?.code, 'OPERATION_TIMEOUT');
        assert.equal(calls, fireAt);
        observe(mode, true);
      } finally {
        nowSpy.mockRestore();
      }
    },
  });
}

function warmRecipeAndEdgeCasesProperty(property) {
  const api = createGraphQL({ features: { fragmentArguments: true } });
  const sdl = `
    scalar Tag
    enum Mode { A B }
    input Cfg { a: Int b: String }
    input PlainFilter { x: Int }
    input InnerFilter { tag: Tag }
    input OuterFilter { inner: InnerFilter }
    input DeepFilter {
      tag: Tag
      ratio: Float = 1.5
      active: Boolean = false
      nested: DeepFilter
      tags: [Tag]
    }
    type Item { id: Int score: Int }
    type Box {
      id: Int
      score: Int
      fixedItems(first: Int = 2): [Item]
      plainBox: Box
    }
    interface Sub { val: Int }
    type SubA implements Sub { val: Int }
    type SubB implements Sub { val: Int }
    interface Base {
      id: Int
      items(first: Int = 2, ids: [ID], r: Float): [Item]
      multItems(count: Int = 2, cfg: Cfg, nums: [Int]): [Item]
      badIds(ids: [ID]): [Item]
      narrow: Sub
      echo(tag: Tag, filter: DeepFilter, outer: OuterFilter, plain: PlainFilter): Int
      note(s: String): Int
      mark(n: Int): Int
    }
    type B0 implements Base {
      id: Int
      items(first: Int = 2, ids: [ID], r: Float): [Item]
      multItems(count: Int = 2, cfg: Cfg, nums: [Int]): [Item]
      badIds(ids: [ID]): [Item]
      narrow: SubA
      echo(tag: Tag, filter: DeepFilter, outer: OuterFilter, plain: PlainFilter): Int
      note(s: String): Int
      mark(n: Int): Int
    }
    type B1 implements Base {
      id: Int
      items(first: Int = 2, ids: [ID], r: Float): [Item]
      multItems(count: Int = 2, cfg: Cfg, nums: [Int]): [Item]
      badIds(ids: [ID]): [Item]
      narrow: SubB
      echo(tag: Tag, filter: DeepFilter, outer: OuterFilter, plain: PlainFilter): Int
      note(s: String): Int
      mark(n: Int): Int
    }
    type B2 implements Base {
      id: Int
      items(first: Int = 2, ids: [ID], r: Float): [Item]
      multItems(count: Int = 2, cfg: Cfg, nums: [Int]): [Item]
      badIds(ids: [ID]): [Item]
      narrow: SubA
      echo(tag: Tag, filter: DeepFilter, outer: OuterFilter, plain: PlainFilter): Int
      note(s: String): Int
      mark(n: Int): Int
    }
    interface Poly {
      m(a: Int = 1, b: Int = 2, c: Int = 3): [Item]
      p(first: Int = 2, limit: Int = 2): [Item]
      b(ids: [ID]): [Item]
    }
    type P0 implements Poly { m(a: Int = 1, b: Int = 2, c: Int = 3): [Item] p(first: Int = 2, limit: Int = 2): [Item] b(ids: [ID]): [Item] }
    type P1 implements Poly { m(a: Int = 1, b: Int = 2, c: Int = 3): [Item] p(first: Int = 2, limit: Int = 2): [Item] b(ids: [ID]): [Item] }
    type P2 implements Poly { m(a: Int = 1, b: Int = 2, c: Int = 3): [Item] p(first: Int = 2, limit: Int = 2): [Item] b(ids: [ID]): [Item] }
    type P3 implements Poly { m(a: Int = 1, b: Int = 2, c: Int = 3): [Item] p(first: Int = 2, limit: Int = 2): [Item] b(ids: [ID]): [Item] }
    type P4 implements Poly { m(a: Int = 1, b: Int = 2, c: Int = 3): [Item] p(first: Int = 2, limit: Int = 2): [Item] b(ids: [ID]): [Item] }

    type D0 { cfg(first: Int = null, f: Float = 1.5, s: String = "a", ok: Boolean = true, e: Mode = A, l: [Int] = [1, 2], o: Cfg = { a: 1, b: "x" }): [Item] }
    type D1 { cfg(first: Int = null, f: Float = 1.5, s: String = "a", ok: Boolean = true, e: Mode = A, l: [Int] = [1, 2], o: Cfg = { a: 1, b: "x" }): [Item] }
    type D2 { cfg(first: Int = 2, f: Float = 2.5, s: String = "a", ok: Boolean = true, e: Mode = A, l: [Int] = [1, 2], o: Cfg = { a: 1, b: "x" }): [Item] }
    type D3 { cfg(first: Int = 2, f: Float = 2.5, s: String = "b", ok: Boolean = false, e: Mode = B, l: [Int] = [1, 3], o: Cfg = { a: 1, b: "y" }): [Item] }
    type D4 { cfg(first: Int = 2, f: Float = 2.5, s: String = "b", ok: Boolean = false, e: Mode = B, l: [Int] = [1], o: Cfg = { a: 1 }): [Item] }
    type D5 { cfg(first: Int = 2, f: Float = 2.5, s: String = "b", ok: Boolean = false, e: Mode = B, l: [Int] = [1], o: Cfg = { b: "y" }): [Item] }
    type D6 { cfg(first: Int = 2): [Item] }
    type D7 { cfg(other: Int = 2): [Item] }
    union CfgUnion = D0 | D1 | D2 | D3 | D4 | D5 | D6 | D7

    type Query {
      plain(x: Int): Item
      box: Box
      feed(first: Int = 2): [Item]
      multRoot(n: Int = 2): [Item]
      multArgs(a: Int = 3, b: Int): [Item]
      zeroObj(first: Int = 1): Item
      zeroMultObj(n: Int = 1): Item
      reqPage(first: Int): [Item]
      unboundedPage(first: Int): [Item]
      bases(first: Int = 2, r: Float, tag: Tag, filter: DeepFilter): [Base]
      poly: Poly
      cfgUnion: CfgUnion
    }
  `;

  const schema = api.schemaFromSDL(sdl, {
    fieldPolicies: {
      'Item.score': { costWeight: 3 },
      'Box.fixedItems': { pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 3 } },
      'Query.feed': {
        costWeight: 2,
        pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 10 },
      },
      'Query.multRoot': { costWeight: 2, costMultiplier: ['n'] },
      'Query.multArgs': { costWeight: 2, costMultiplier: ['a', 'b'] },
      'Query.zeroObj': { pagination: { sizeArgument: 'first', defaultSize: 1, maxSize: 5 } },
      'Query.zeroMultObj': { costMultiplier: ['n'], costWeight: 2 },
      'Query.reqPage': {
        pagination: { sizeArgument: 'first', defaultSize: Infinity, maxSize: 5 },
      },
      'Query.unboundedPage': {
        pagination: { sizeArgument: 'first', defaultSize: Infinity, maxSize: Infinity },
      },
      'Query.bases': {
        pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 10 },
      },
      'Base.items': {
        costWeight: 2,
        pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 6 },
        bulkIds: { argument: 'ids', maxIds: 2 },
      },
      'Base.multItems': {
        costWeight: 2,
        costMultiplier: ['count'],
      },
      'Base.badIds': {
        bulkIds: { argument: 'ids', maxIds: 2 },
      },
      'SubA.val': { costWeight: 2 },
      'SubB.val': { costWeight: 4 },
      'P0.m': { costWeight: 2, costMultiplier: ['a', 'b'] },
      'P1.m': { costWeight: 2, costMultiplier: ['a', 'b'] },
      'P2.m': { costWeight: 2, costMultiplier: ['a'] },
      'P3.m': { costWeight: 2, costMultiplier: ['a', 'c'] },
      'P4.m': { costWeight: 2, costMultiplier: 2 },
      'P0.p': { pagination: { sizeArgument: 'first' } },
      'P1.p': { pagination: { sizeArgument: 'first', defaultSize: 20, maxSize: 100 } },
      'P2.p': { pagination: { sizeArgument: 'first', defaultSize: 10, maxSize: 100 } },
      'P3.p': { pagination: { sizeArgument: 'first', defaultSize: 20, maxSize: 50 } },
      'P4.p': { pagination: { sizeArgument: 'limit' } },
      'P0.b': { bulkIds: { argument: 'ids' } },
      'P1.b': { bulkIds: { argument: 'ids', maxIds: 50 } },
      'P2.b': { bulkIds: { argument: 'ids', maxIds: 10 } },
      'D0.cfg': { pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
      'D1.cfg': { pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
      'D2.cfg': { pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
      'D3.cfg': { pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
      'D4.cfg': { pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
      'D5.cfg': { pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
      'D6.cfg': { pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
      'D7.cfg': { pagination: { sizeArgument: 'other', defaultSize: 2, maxSize: 5 } },
    },
  });

  const makeScalars = hook =>
    new Map([
      [
        'Tag',
        {
          coerceInput(v) {
            hook?.('input', v);
            return String(v);
          },
          coerceLiteral(node) {
            hook?.('literal', node);
            return node.kind === Kind.String ? node.value : undefined;
          },
          coerceResult: v => String(v),
        },
      ],
    ]);

  const baseResolvers = {
    'Query.plain': () => ({ id: 1 }),
    'Query.box': () => ({ id: 1, score: 2 }),
    'Query.feed': () => [],
    'Query.multRoot': () => [],
    'Query.multArgs': () => [],
    'Query.zeroObj': () => ({ id: 1 }),
    'Query.zeroMultObj': () => ({ id: 1 }),
    'Query.reqPage': () => [],
    'Query.unboundedPage': () => [],
    'Query.bases': () => [],
    'Query.poly': () => null,
    'Query.cfgUnion': () => null,
    'Box.fixedItems': () => [],
  };

  async function assertFivePassOracle(query, variables = {}, extra = {}) {
    const doc = api.parse(query);
    assert.deepEqual(api.validate(schema, doc), []);
    const expected = referenceOperationCost(schema, doc, variables);
    const scalars = extra.scalars ?? makeScalars();

    if (expected.inputLimitError) {
      const runner = api.createRunner({
        schema,
        scalars,
        security: { limits: { maxOperationCost: 10_000 } },
        plainResolvers: baseResolvers,
      });
      for (let pass = 0; pass < 5; pass++) {
        const res = await runner.run({ query, variables });
        assert.equal(res.phase, 'input');
        assert.equal(res.result.errors?.[0]?.extensions?.code, 'INPUT_LIMIT_EXCEEDED');
      }
      return expected;
    }

    const exactRunner = api.createRunner({
      schema,
      scalars,
      security: { limits: { maxOperationCost: expected.cost } },
      plainResolvers: { ...baseResolvers, ...extra.plainResolvers },
    });
    for (let pass = 0; pass < 5; pass++) {
      const res = await exactRunner.run({ query, variables });
      assert.equal(
        res.phase,
        'execution',
        `Pass ${pass + 1} expected execution at cost ${expected.cost}, got ${JSON.stringify(res.result)}`,
      );
    }

    const belowRunner = api.createRunner({
      schema,
      scalars,
      security: { limits: { maxOperationCost: expected.cost - 1 } },
      plainResolvers: baseResolvers,
    });
    for (let pass = 0; pass < 5; pass++) {
      const res = await belowRunner.run({ query, variables });
      assert.equal(res.phase, 'input');
      assert.equal(res.result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
    }
    return expected;
  }

  property({
    name: 'field policy warm recipe and edge cases',
    states: [
      'warmDecisionTree',
      'soleRootPerItem',
      'fixedPageAndInputsSlot',
      'trustedAndChargeEdges',
      'warmSliceZeroAndErrors',
      'policyAndArgEquality',
      'fragmentArgDeepEdges',
    ],
    ...matrix({
      scenario: [
        'warmDecisionTree',
        'soleRootPerItem',
        'fixedPageAndInputsSlot',
        'trustedAndChargeEdges',
        'warmSliceZeroAndErrors',
        'policyAndArgEquality',
        'fragmentArgDeepEdges',
      ],
    }),
    draws: 2,
    async predicate({ scenario }, observe) {
      if (scenario === 'warmDecisionTree') {
        const query = `
          query Tree($a: Boolean!, $b: Boolean!) {
            box { id score @include(if: $a) }
            plain @skip(if: $b) { id score }
          }
        `;
        const doc = api.parse(query);
        const combos = [
          { a: true, b: true },
          { a: true, b: false },
          { a: false, b: true },
          { a: false, b: false },
        ];
        const maxCost = Math.max(...combos.map(v => referenceOperationCost(schema, doc, v).cost));
        const sharedRunner = api.createRunner({
          schema,
          security: { limits: { maxOperationCost: maxCost } },
          plainResolvers: baseResolvers,
        });
        for (let pass = 0; pass < 5; pass++) {
          const r = await sharedRunner.run({ query, variables: combos[0] });
          assert.equal(r.phase, 'execution');
        }
        for (const vars of combos) {
          const expected = referenceOperationCost(schema, doc, vars);
          for (let i = 0; i < 2; i++) {
            const ok = await sharedRunner.run({ query, variables: vars });
            assert.equal(ok.phase, 'execution');
          }
          const tight = api.createRunner({
            schema,
            security: { limits: { maxOperationCost: expected.cost - 1 } },
            plainResolvers: baseResolvers,
          });
          const rej = await tight.run({ query, variables: vars });
          assert.equal(rej.phase, 'input');
          assert.equal(rej.result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
        }

        const fiveCondQuery = `
          query Five($c1: Boolean!, $c2: Boolean!, $c3: Boolean!, $c4: Boolean!, $c5: Boolean!) {
            base: plain { id }
            a: plain @include(if: $c1) { id }
            b: plain @include(if: $c2) { id }
            c: plain @include(if: $c3) { id }
            d: plain @include(if: $c4) { id }
            e: plain @include(if: $c5) { score }
          }
        `;
        await assertFivePassOracle(fiveCondQuery, {
          c1: true,
          c2: false,
          c3: true,
          c4: true,
          c5: true,
        });
        observe('warmDecisionTree', true);
        return;
      }

      if (scenario === 'soleRootPerItem') {
        const feedQuery = 'query Feed($n: Int) { feed(first: $n) { id score } }';
        const feedDoc = api.parse(feedQuery);
        const seenFirst = [];
        const runner = api.createRunner({
          schema,
          security: {
            limits: { maxOperationCost: referenceOperationCost(schema, feedDoc, { n: 4 }).cost },
          },
          plainResolvers: {
            'Query.feed': (_p, args) => {
              seenFirst.push(args.first);
              return [];
            },
          },
        });
        for (let pass = 0; pass < 5; pass++) {
          const r = await runner.run({ query: feedQuery, variables: { n: 2 } });
          assert.equal(r.phase, 'execution');
        }
        const n4 = await runner.run({ query: feedQuery, variables: { n: 4 } });
        assert.equal(n4.phase, 'execution');
        assert.equal(seenFirst.at(-1), 4);
        const n0 = await runner.run({ query: feedQuery, variables: { n: 0 } });
        assert.equal(n0.phase, 'execution');
        const n5 = await runner.run({ query: feedQuery, variables: { n: 5 } });
        assert.equal(n5.phase, 'input');
        assert.equal(n5.result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');

        const multQuery = 'query Mult($n: Int) { multRoot(n: $n) { id score } }';
        const multDoc = api.parse(multQuery);
        const multRunner = api.createRunner({
          schema,
          security: {
            limits: { maxOperationCost: referenceOperationCost(schema, multDoc, { n: 4 }).cost },
            deadlines: { queryMs: 10 },
          },
          plainResolvers: baseResolvers,
        });
        let calls = 0;
        let fireAt = Infinity;
        const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
          calls++;
          return calls >= fireAt ? 1000 : 0;
        });
        try {
          for (let pass = 0; pass < 5; pass++) {
            const r = await multRunner.run({ query: multQuery, variables: { n: 2 } });
            assert.equal(r.phase, 'execution');
          }
          const ok3 = await multRunner.run({ query: multQuery, variables: { n: 3 } });
          assert.equal(ok3.phase, 'execution');
          calls = 0;
          fireAt = 3;
          const timedOut = await multRunner.run({ query: multQuery, variables: { n: 3 } });
          assert.equal(timedOut.phase, 'input');
          assert.equal(timedOut.result.errors?.[0]?.extensions?.code, 'OPERATION_TIMEOUT');
        } finally {
          nowSpy.mockRestore();
        }
        observe('soleRootPerItem', true);
        return;
      }

      if (scenario === 'fixedPageAndInputsSlot') {
        const seenFixed = [];
        const fixedQuery = '{ box { fixedItems(first: 20) { id } } }';
        await assertFivePassOracle(
          fixedQuery,
          {},
          {
            plainResolvers: {
              'Box.fixedItems': (_p, args) => {
                seenFixed.push(args.first);
                return [];
              },
            },
          },
        );
        assert.deepEqual(seenFixed, [3, 3, 3, 3, 3]);

        const infRunner = api.createRunner({
          schema,
          security: { limits: { maxOperationCost: Infinity }, deadlines: { queryMs: 1000 } },
          plainResolvers: {
            ...baseResolvers,
            'Box.fixedItems': (_p, args) => {
              seenFixed.push(args.first);
              return [];
            },
          },
        });
        for (let pass = 0; pass < 5; pass++) {
          const r = await infRunner.run({ query: fixedQuery });
          assert.equal(r.phase, 'execution');
        }
        assert.equal(seenFixed.at(-1), 3);

        const freeQuery = 'query Free($x: Int) { plain(x: $x) { id } }';
        for (let pass = 0; pass < 5; pass++) {
          const r = await infRunner.run({ query: freeQuery, variables: { x: pass } });
          assert.equal(r.phase, 'execution');
        }
        observe('fixedPageAndInputsSlot', true);
        return;
      }

      if (scenario === 'trustedAndChargeEdges') {
        const trustedQuery = '{ box { fixedItems(first: 2) { id score } } }';
        const trustedDoc = api.parse(trustedQuery);
        const expected = referenceOperationCost(schema, trustedDoc, {});
        const trustedOk = api.createRunner({
          schema,
          trustedDocuments: new Map([['q1', trustedQuery]]),
          security: { limits: { maxOperationCost: expected.cost } },
          plainResolvers: baseResolvers,
        });
        for (let pass = 0; pass < 3; pass++) {
          const r = await trustedOk.run({ documentId: 'q1' });
          assert.equal(r.phase, 'execution');
        }
        const trustedRej = api.createRunner({
          schema,
          trustedDocuments: new Map([['q1', trustedQuery]]),
          security: { limits: { maxOperationCost: expected.cost - 1 } },
          plainResolvers: baseResolvers,
        });
        const rej = await trustedRej.run({ documentId: 'q1' });
        assert.equal(rej.phase, 'input');
        assert.equal(rej.result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');

        await assertFivePassOracle('{ zeroObj(first: 0) { id } zeroMultObj(n: 0) { id } }');
        await assertFivePassOracle('{ multArgs(a: -1, b: 2) { id } }');
        await assertFivePassOracle('{ multArgs(a: null, b: null) { id } }');
        await assertFivePassOracle('{ multArgs(a: 2, b: 4) { id } }');
        await assertFivePassOracle('{ multArgs { id } }');
        await assertFivePassOracle('{ reqPage { id } }');
        await assertFivePassOracle('{ reqPage(first: 3) { id } }');
        await assertFivePassOracle('{ unboundedPage { id } }');
        observe('trustedAndChargeEdges', true);
        return;
      }

      if (scenario === 'warmSliceZeroAndErrors') {
        const zeroSliceQuery = `{
          zero: bases(first: 0) { __typename narrow { val } }
          many: bases(first: 2) { __typename narrow { val } }
        }`;
        await assertFivePassOracle(zeroSliceQuery);

        const sliceInputErr = `{
          bases(first: 2) {
            narrow { val }
            badIds(ids: ["1", "2", "3"]) { id }
          }
        }`;
        await assertFivePassOracle(sliceInputErr);

        const sliceCostQuery = '{ bases(first: 2) { narrow { val } } }';
        await assertFivePassOracle(sliceCostQuery);
        observe('warmSliceZeroAndErrors', true);
        return;
      }

      if (scenario === 'policyAndArgEquality') {
        const polyQuery = `{
          poly {
            m(a: 2, b: 3, c: 1) { id }
            p(first: 4, limit: 3) { id }
            b(ids: ["a", "b"]) { id }
          }
        }`;
        await assertFivePassOracle(polyQuery);

        const unionSingleQuery = `{
          cfgUnion {
            ... on D0 { cfg { id } }
          }
        }`;
        await assertFivePassOracle(unionSingleQuery);

        const unionAllQuery = `{
          cfgUnion {
            ... on D0 { cfg { id } }
            ... on D1 { cfg { id } }
            ... on D2 { cfg { id } }
            ... on D3 { cfg { id } }
            ... on D4 { cfg { id } }
            ... on D5 { cfg { id } }
            ... on D6 { cfg { id } }
            ... on D7 { cfg { id } }
          }
        }`;
        await assertFivePassOracle(unionAllQuery);

        const plainSchema = api.schemaFromSDL('type Query { box: B } type B { a: Int b: [Int] c: B }');
        const plainQuery = '{ box { a b c { a b } } }';
        const plainExpected = referenceOperationCost(plainSchema, api.parse(plainQuery), {});
        const plainOk = api.createRunner({
          schema: plainSchema,
          security: { limits: { maxOperationCost: plainExpected.cost } },
          plainResolvers: { 'Query.box': () => null },
        });
        assert.equal((await plainOk.run({ query: plainQuery })).phase, 'execution');
        const plainRej = api.createRunner({
          schema: plainSchema,
          security: { limits: { maxOperationCost: plainExpected.cost - 1 } },
          plainResolvers: { 'Query.box': () => null },
        });
        assert.equal((await plainRej.run({ query: plainQuery })).phase, 'input');
        observe('policyAndArgEquality', true);
        return;
      }

      const deepFragQuery = `
        query Deep(
          $t: Tag = "hi"
          $n: Int = 2
          $pos: Float = 0.0
          $neg: Float = -0.0
          $inc: Boolean = true
        ) {
          a: bases(first: 1) {
            ...FragCustom(
              tag: $t
              filter: { tag: $t, tags: [$t], nested: { tag: $t } }
              outer: { inner: { tag: $t } }
              plain: { x: $n }
            )
            ...FragPartial(used: $n, unused: "ignored")
            ...FragZero(unused: "none")
            ...FragFallibleOnly(req: $n)
            ...FragOuter(x: $n, y: 1)
            ...FragDir(inc: $inc)
          }
          z1: bases(first: 1) { ...FragSign(r: $pos) }
          z2: bases(first: 1) { ...FragSign(r: $neg) }
          z3: bases(first: 1) { ...FragSign(r: $neg) }
          m: box {
            ...FragMergeA(k: 1)
            ...FragMergeB(k: 2)
          }
        }
        fragment FragCustom($tag: Tag, $filter: DeepFilter, $outer: OuterFilter, $plain: PlainFilter) on Base {
          echo(tag: $tag, filter: $filter, outer: $outer, plain: $plain)
          cItems: items(first: 1) { id }
        }
        fragment FragPartial($used: Int = 2, $unused: String = "hi") on Base {
          note(s: $unused)
          pItems: items(first: $used) { id }
        }
        fragment FragZero($unused: String = "hi") on Base {
          zNote: note(s: $unused)
        }
        fragment FragFallibleOnly($req: Int! = 1) on Base {
          fMark: mark(n: $req)
        }
        fragment FragOuter($x: Int, $y: Int) on Base {
          oMark: mark(n: $y)
          ...FragInner(req: $x)
        }
        fragment FragInner($req: Int! = 1) on Base {
          nItems: items(first: $req) { id }
        }
        fragment FragDir($inc: Boolean!) on Base {
          dId: id @include(if: $inc)
        }
        fragment FragSign($r: Float) on Base {
          sItems: items(first: 1, r: $r) { id }
        }
        fragment FragMergeA($k: Int) on Box {
          fa: fixedItems(first: $k) { id }
          plainBox { id }
        }
        fragment FragMergeB($k: Int) on Box {
          fb: fixedItems(first: $k) { id }
          plainBox { score }
        }
      `;
      await assertFivePassOracle(deepFragQuery, { t: 'v1', n: 2, pos: 0, neg: -0, inc: true });

      const noScalarFragQuery = `
        query NoScalarFrag($n: Int = 2, $unused: String = "u") {
          bases(first: 1) {
            ...NSOuter(k: $n, cfg: { a: $n }, nums: [$n], u: $unused)
          }
        }
        fragment NSOuter($k: Int = 2, $cfg: Cfg, $nums: [Int], $u: String) on Base {
          note(s: $u)
          ...NSInner(c: $k, cfg: $cfg, nums: $nums)
        }
        fragment NSInner($c: Int = 2, $cfg: Cfg, $nums: [Int]) on Base {
          multItems(count: $c, cfg: $cfg, nums: $nums) { id }
          items(first: $c) { id }
        }
      `;
      const nsDoc = api.parse(noScalarFragQuery);
      assert.deepEqual(api.validate(schema, nsDoc), []);
      const nsExpected = referenceOperationCost(schema, nsDoc, { n: 2, unused: 'u' });
      const nsOk = api.createRunner({
        schema,
        security: { limits: { maxOperationCost: nsExpected.cost } },
        plainResolvers: baseResolvers,
      });
      assert.equal(
        (await nsOk.run({ query: noScalarFragQuery, variables: { n: 2, unused: 'u' } })).phase,
        'execution',
      );
      const nsRej = api.createRunner({
        schema,
        security: { limits: { maxOperationCost: nsExpected.cost - 1 } },
        plainResolvers: baseResolvers,
      });
      assert.equal(
        (await nsRej.run({ query: noScalarFragQuery, variables: { n: 2, unused: 'u' } })).phase,
        'input',
      );

      const errFragQuery = `
        query BadFrag($opt: Int) {
          bases(first: 1) { ...Req(req: $opt) }
        }
        fragment Req($req: Int! = 1) on Base { items(first: $req) { id } }
      `;
      const errRunner = api.createRunner({
        schema,
        scalars: makeScalars(),
        security: { limits: { maxOperationCost: 1000 } },
        plainResolvers: baseResolvers,
      });
      const fragErr = await errRunner.run({ query: errFragQuery, variables: { opt: null } });
      assert.equal(fragErr.phase, 'input');
      assert.ok((fragErr.result.errors?.length ?? 0) > 0);

      const scalarFragQuery = `
        query ScalarFrag($r: Float = 1.5) {
          bases(first: 1) { ...SF(filter: { tag: "ok", ratio: $r }) }
        }
        fragment SF($filter: DeepFilter) on Base { echo(filter: $filter) items(first: 1) { id } }
      `;
      const abortCtrl = new AbortController();
      let scalarCalls = 0;
      const abortRunner = api.createRunner({
        schema,
        scalars: makeScalars(() => {
          scalarCalls++;
          if (scalarCalls >= 2) abortCtrl.abort(new Error('stop-in-spread'));
        }),
        security: { limits: { maxOperationCost: 1000 } },
        plainResolvers: baseResolvers,
      });
      const abortedRes = await abortRunner.run(
        { query: scalarFragQuery, variables: { r: 2.5 } },
        { signal: abortCtrl.signal },
      );
      assert.ok((abortedRes.result.errors?.length ?? 0) > 0);
      assert.ok(scalarCalls >= 2);

      const beforeAbortQuery = `
        query BeforeAbort($r: Float = 1.5) {
          a: bases(first: 1, filter: { tag: "root", ratio: $r }) { ...SF(filter: { tag: "child", ratio: $r }) }
        }
        fragment SF($filter: DeepFilter) on Base { echo(filter: $filter) items(first: 1) { id } }
      `;
      const beforeCtrl = new AbortController();
      let rootHookCalls = 0;
      const beforeAbortRunner = api.createRunner({
        schema,
        scalars: makeScalars((kind, node) => {
          if (kind === 'literal' && node?.value === 'root') {
            rootHookCalls++;
            if (rootHookCalls >= 2) beforeCtrl.abort(new Error('stop-before-spread'));
          }
        }),
        security: { limits: { maxOperationCost: 1000 } },
        plainResolvers: baseResolvers,
      });
      const beforeAborted = await beforeAbortRunner.run(
        { query: beforeAbortQuery, variables: { r: 2.5 } },
        { signal: beforeCtrl.signal },
      );
      assert.ok((beforeAborted.result.errors?.length ?? 0) > 0);

      const literalFragQuery = `
        query LiteralFrag($r: Float = 1.5) {
          bases(first: 1) { ...LF(filter: { tag: "tok", ratio: $r }) }
        }
        fragment LF($filter: DeepFilter) on Base { echo(filter: $filter) items(first: 1) { id } }
      `;
      let nowValue = 0;
      let litCalls = 0;
      const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowValue);
      try {
        const timeoutRunner = api.createRunner({
          schema,
          scalars: makeScalars(kind => {
            if (kind === 'literal') {
              litCalls++;
              if (litCalls >= 2) nowValue = 1000;
            }
          }),
          security: {
            limits: { maxOperationCost: 1000 },
            deadlines: { queryMs: 10 },
          },
          plainResolvers: baseResolvers,
        });
        const toRes = await timeoutRunner.run({ query: literalFragQuery, variables: { r: 2.5 } });
        assert.equal(toRes.phase, 'input');
        assert.equal(toRes.result.errors?.[0]?.extensions?.code, 'OPERATION_TIMEOUT');
        assert.ok(litCalls >= 2);

        let preCalls = 0;
        nowSpy.mockImplementation(() => {
          preCalls++;
          return preCalls >= 3 ? 1000 : 0;
        });
        const rootSpreadQuery = `
          query RootSpread($r: Float = 1.5) {
            ...QSF(filter: { tag: "tok", ratio: $r })
          }
          fragment QSF($filter: DeepFilter) on Query { bases(first: 1, filter: $filter) { id } }
        `;
        const preToRunner = api.createRunner({
          schema,
          scalars: makeScalars(),
          security: {
            limits: { maxOperationCost: 1000 },
            deadlines: { queryMs: 10 },
          },
          plainResolvers: baseResolvers,
        });
        preCalls = -100;
        const warmPre = await preToRunner.run({ query: rootSpreadQuery, variables: { r: 2.5 } });
        assert.equal(warmPre.phase, 'execution');
        preCalls = 0;
        const preTo = await preToRunner.run({ query: rootSpreadQuery, variables: { r: 2.5 } });
        assert.equal(preTo.phase, 'input');
        assert.equal(preTo.result.errors?.[0]?.extensions?.code, 'OPERATION_TIMEOUT');
      } finally {
        nowSpy.mockRestore();
      }
      observe('fragmentArgDeepEdges', true);
    },
  });
}
