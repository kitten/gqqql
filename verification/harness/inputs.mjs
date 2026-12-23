// @ref LLP 0004#typescript-inputs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fc from 'fast-check';
import { combinations } from './combinations.mjs';

const omitted = Symbol();
const factories = new WeakMap();

export function fresh(label, create) {
  assert.ok(typeof label === 'string' && label.trim(), 'Expected a fixture label');
  assert.equal(typeof create, 'function', 'Expected a fixture factory');
  const token = Object.freeze({ fixture: label });
  factories.set(token, create);
  return token;
}

export function typeInputs(program, root, { samples, ...limits } = {}) {
  return inputDomain(inputAxes(program, root, samples), limits);
}

export function inputAxes(program, root, samples) {
  // NOTE(@kitten): A worker binding prepared axes needs no TypeScript compiler.
  const ts = createRequire(import.meta.url)('typescript');
  const options = program.getCompilerOptions();
  assert.ok(
    options.strictNullChecks ?? options.strict,
    'TypeScript inputs require strictNullChecks',
  );
  const checker = program.getTypeChecker();
  const axes = [];
  const parents = new Set();
  let id = 0;
  function compile(type, path, parent, optional) {
    const axis = { path, parent, options: [], index: axes.length };
    const samplesSeen = new Set();
    axes.push(axis);
    function add(value) {
      const option = { id: id++, axis, index: axis.options.length, value };
      axis.options.push(option);
      return option;
    }
    if (optional) add().omitted = true;
    for (const part of type.isUnion() ? type.types : [type]) {
      if (part.flags & ts.TypeFlags.Never) continue;
      if (part.flags & ts.TypeFlags.Undefined) add(undefined);
      else if (part.flags & ts.TypeFlags.Null) add(null);
      else if (part.isStringLiteral() || part.isNumberLiteral()) add(part.value);
      else if (part.flags & ts.TypeFlags.BooleanLiteral) add(part.intrinsicName === 'true');
      else {
        const name = checker.typeToString(part);
        if (part.flags & ts.TypeFlags.Any) throw new Error('Unresolved or any type at ' + path);
        const values = samples?.(path, name);
        if (values !== undefined) {
          assert.ok(Array.isArray(values) && values.length, 'Empty samples at ' + path);
          for (const value of values) {
            assert.ok(value != null, 'Nullish samples must come from the type at ' + path);
            const label = fc.stringify(value);
            assert.ok(!samplesSeen.has(label), 'Duplicate sample at ' + path + ': ' + label);
            samplesSeen.add(label);
            add(value);
          }
          continue;
        }
        const fields = part.getProperties();
        if (
          !(part.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) ||
          !fields.length ||
          part.getCallSignatures().length ||
          part.getConstructSignatures().length ||
          checker.getIndexInfosOfType(part).length ||
          parents.has(part)
        )
          throw new Error('Supply samples for ' + path + ' (' + name + ')');
        const record = add();
        parents.add(part);
        record.fields = fields.map(field => [
          field.name,
          property(field, path + '.' + field.name, record),
        ]);
        parents.delete(part);
      }
    }
    assert.ok(axis.options.length, 'No inputs for ' + path);
    return axis;
  }
  function property(symbol, path, parent) {
    // NOTE(@kitten): At a declaration this preserves the write type under exactOptionalPropertyTypes.
    const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
    const type = declaration
      ? checker.getTypeOfSymbolAtLocation(symbol, declaration)
      : checker.getTypeOfSymbol(symbol);
    const parameter =
      declaration && ts.isParameter(declaration) && checker.isOptionalParameter(declaration);
    return compile(
      type,
      path,
      parent,
      Boolean(parameter || symbol.flags & ts.SymbolFlags.Optional),
    );
  }
  if (root.getProperties) compile(root, '$');
  else property(root, '$');
  return axes;
}

export function inputDomain(axes, limits = {}, providers = factories) {
  const first = axes[0];
  const { vectors, verify, ...stats } = combinations(axes, limits);
  function render(indices, live) {
    function read(axis) {
      const choice = axis.options[indices[axis.index]];
      if (!choice.fields) {
        if (choice.omitted) return omitted;
        if (!live) return choice.value;
        const create = providers.get(choice.value);
        if (!create) return structuredClone(choice.value);
        const value = create();
        assert.ok(value != null, 'Nullish fixture at ' + axis.path);
        return value;
      }
      const entries = [];
      for (const [key, field] of choice.fields) {
        const value = read(field);
        if (value !== omitted) entries.push([key, value]);
      }
      return Object.fromEntries(entries);
    }
    const value = read(first);
    return value === omitted ? [] : [value];
  }

  // NOTE(@kitten): Store the inverse for context-free shrinking outside the replay witness.
  const indices = new WeakMap();
  function example(vector) {
    const args = render(vector, false);
    indices.set(args, vector);
    return args;
  }
  function vectorFor(input) {
    const vector = indices.get(input);
    assert.ok(vector, 'Unknown generated arguments');
    assert.deepEqual(input, render(vector, false), 'Generated arguments changed');
    return vector;
  }
  const examples = vectors.map(example);
  const arbitrary = fc
    .tuple(...axes.map(a => fc.integer({ min: 0, max: a.options.length - 1 })))
    .map(example, args => indices.get(args));
  return {
    examples,
    arbitrary,
    stats,
    verify(args) {
      verify(args.map(vectorFor));
    },
    arguments(input) {
      return render(vectorFor(input), true);
    },
  };
}

export function checkInputUsage(domains, checks) {
  for (const [name, domain] of Object.entries(domains)) {
    const users = checks.filter(spec => spec.inputs === domain);
    assert.ok(users.length, 'Unused input domain ' + name);
    for (const spec of users) spec.verifyInputs(spec.examples);
  }
}
