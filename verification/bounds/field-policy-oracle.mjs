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

function referenceOperationCost(schema, document, rawVars = {}) {
  const fragments = new Map();
  let operation;
  for (const def of document.definitions) {
    if (def.kind === Kind.Fragment) fragments.set(def.name, def);
    else if (def.kind === Kind.Operation) operation = def;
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
    const visitSet = (set, vars) => {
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
            visitSet(sel.selectionSet, vars);
          }
        } else if (sel.kind === Kind.FragmentSpread) {
          const frag = fragments.get(sel.name);
          if (!frag || !concreteMatches(schema, objectType, frag.typeCondition)) continue;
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
          visitSet(frag.selectionSet, nextVars);
        }
      }
    };
    for (let i = 0; i < sets.length; i++) visitSet(sets[i], entries[i]);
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
      if (policy?.bulkIds) {
        const raw = evalArgValue(fieldDef, field.node, policy.bulkIds.argument, field.vars);
        if (Array.isArray(raw) && raw.length > policy.bulkIds.maxIds) {
          inputLimitError = true;
          return;
        }
      }

      let size;
      if (typeof policy?.costMultiplier === 'number') {
        size = policy.costMultiplier;
      } else if (Array.isArray(policy?.costMultiplier)) {
        let maxArg;
        for (const argName of policy.costMultiplier) {
          const val = evalArgValue(fieldDef, field.node, argName, field.vars);
          if (typeof val === 'number' && val >= 0) {
            maxArg = maxArg === undefined ? val : Math.max(maxArg, val);
          }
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
      'Query.bases': { costWeight: 2, pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
      'Mutation.write': { costWeight: 2, pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 5 } },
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

function derivedGroupCapAndDeadlineProperty(property) {
  const api = createGraphQL();
  const fieldCount = 264;
  const fieldsA = Array.from({ length: fieldCount }, (_, i) => `f${i}: NA`).join('\n');
  const fieldsB = Array.from({ length: fieldCount }, (_, i) => `f${i}: NB`).join('\n');
  const ifaceFields = Array.from({ length: fieldCount }, (_, i) => `f${i}: Sub`).join('\n');
  const sdl = `
    interface Sub { v: Int }
    type NA implements Sub { v: Int }
    type NB implements Sub { v: Int }
    interface Wide {
      ${ifaceFields}
    }
    type WA implements Wide {
      ${fieldsA}
    }
    type WB implements Wide {
      ${fieldsB}
    }
    type Query { wide: Wide }
  `;
  const schema = api.schemaFromSDL(sdl, {
    fieldPolicies: {
      'NA.v': { costWeight: 2 },
      'NB.v': { costWeight: 3 },
    },
  });
  const wideQuery =
    '{ wide { ' + Array.from({ length: fieldCount }, (_, i) => `f${i} { v }`).join(' ') + ' } }';
  const wideDoc = api.parse(wideQuery, { maxTokens: 4096 });
  const expected = referenceOperationCost(schema, wideDoc, {});

  property({
    name: 'field policy derived group cap and input deadline',
    states: ['capAdmitted', 'capRejected', 'inputTimeout'],
    ...matrix({
      mode: ['exactCap', 'belowCap', 'timeout'],
    }),
    draws: 4,
    async predicate({ mode }, observe) {
      if (mode === 'timeout') {
        vi.useFakeTimers();
        try {
          const runner = api.createRunner({
            schema,
            security: {
              limits: {
                maxOperationCost: expected.cost + 100,
                maxTokens: 4096,
                maxExpandedSelections: 4096,
              },
              deadlines: { queryMs: 1 },
            },
            createContext() {
              vi.advanceTimersByTime(10);
              return {};
            },
            plainResolvers: { 'Query.wide': () => null },
          });
          const { phase, result } = await runner.run({ query: wideQuery });
          assert.equal(phase, 'input');
          assert.equal(result.errors?.[0]?.extensions?.code, 'OPERATION_TIMEOUT');
          observe('inputTimeout', true);
        } finally {
          vi.useRealTimers();
        }
        return;
      }

      const limit = mode === 'exactCap' ? expected.cost : expected.cost - 1;
      const runner = api.createRunner({
        schema,
        security: {
          limits: { maxOperationCost: limit, maxTokens: 4096, maxExpandedSelections: 4096 },
        },
        plainResolvers: { 'Query.wide': () => null },
      });
      const { phase, result } = await runner.run({ query: wideQuery });
      if (mode === 'exactCap') {
        assert.equal(phase, 'execution', JSON.stringify(result));
        observe('capAdmitted', true);
      } else {
        assert.equal(phase, 'input');
        assert.equal(result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
        observe('capRejected', true);
      }
    },
  });
}
