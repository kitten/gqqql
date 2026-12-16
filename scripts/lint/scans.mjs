// @ref LLP 0005#unnecessary-work
const functions = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);
const loops = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);
const predicates = new Set(['find', 'findIndex', 'findLast', 'findLastIndex', 'some', 'every']);
const searches = new Set(['includes', 'indexOf', 'lastIndexOf', ...predicates]);
const iterations = new Set([...predicates, 'map', 'flatMap', 'filter', 'forEach', 'reduce', 'reduceRight']);
const schemaModules = new Set(['@gqqql/schema', '@gqqql/schema/internal']);
const executionModules = new Set(['@gqqql/execution']);
const builtins = new Set(['./builtins']);

function unwrap(node) {
  while (['TSAsExpression', 'TSTypeAssertion', 'TSNonNullExpression', 'ChainExpression'].includes(node?.type)) {
    node = node.expression;
  }
  return node;
}

function member(node) {
  if (node?.type !== 'MemberExpression') return;
  return node.computed ? node.property.value : node.property.name;
}

function variable(source, node) {
  if (node?.type !== 'Identifier') return;
  let scope = source.getScope(node);
  while (scope && !scope.set.has(node.name)) scope = scope.upper;
  return scope?.set.get(node.name);
}

function imported(def, name, modules) {
  return def?.node.type === 'ImportSpecifier' && def.node.imported.name === name
    && modules.has(def.parent.source.value);
}

function within(node, container) {
  return node.range[0] >= container.range[0] && node.range[1] <= container.range[1];
}

function stable(binding) {
  return binding?.defs.length === 1 && !binding.references.some(ref => ref.isWrite() && !ref.init);
}

function normalized(source, node) {
  return source.getTokens(node).map(token => token.value).join('');
}

function owner(source, node) {
  const callbacks = [];
  for (let current = node.parent; current; current = current.parent) {
    let name;
    if (functions.has(current.type)) name = current.id?.name;
    if (current.type === 'MethodDefinition') {
      name = [current.parent.parent.id?.name, current.key.name].filter(Boolean).join('.');
    }
    if (current.type === 'Property' && !current.computed) name = current.key.name ?? current.key.value;
    if (current.type === 'VariableDeclarator' && current.init && within(node, current.init)) {
      if (functions.has(current.init.type) || callbacks.length) name = current.id.name;
    }
    if (current.type === 'CallExpression' && ['on', 'family'].includes(current.callee.name)) {
      const key = current.arguments[0];
      if (key.type !== 'ArrayExpression' && key.type !== 'Literal') return null;
      callbacks.unshift(current.callee.name + '(' + normalized(source, key) + ')');
    }
    if (name) return [name, ...callbacks].join('/');
  }
  return null;
}

function control(source, node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (functions.has(parent.type)) break;
    if (parent.type === 'IfStatement' || parent.type === 'ConditionalExpression') {
      return (parent.type === 'IfStatement' ? 'if' : 'ternary') + '(' + normalized(source, parent.test) + ')';
    }
  }
}

function nativeList(source, node, file) {
  node = unwrap(node);
  if (node?.type === 'Identifier') {
    const binding = variable(source, node);
    const init = binding?.defs[0]?.node.init;
    return stable(binding) && init?.range[1] < node.range[0] && nativeList(source, init, file);
  }
  if (node?.type !== 'CallExpression') return false;
  const callee = node.callee;
  const def = variable(source, callee)?.defs[0];
  if (imported(def, 'possibleTypes', schemaModules)) return true;
  if (file.endsWith('/packages/schema/src/model.ts') && def?.node.type === 'FunctionDeclaration'
      && callee.name === 'possibleTypes' && def.node.parent.type === 'ExportNamedDeclaration') return true;
  if (member(callee) !== 'get' || member(callee.object) !== 'possibleTypes') return false;
  const schema = callee.object.object;
  if (file.endsWith('/packages/execution/src/engine.ts') && normalized(source, schema) === 'this.plan.schema') return true;
  const type = variable(source, schema)?.defs[0]?.name.typeAnnotation?.typeAnnotation;
  return imported(variable(source, type?.typeName)?.defs[0], 'Schema', schemaModules);
}

function arrayType(type) {
  if (type?.type === 'TSTypeOperator') return arrayType(type.typeAnnotation);
  if (type?.type === 'TSUnionType') {
    return type.types.every(part => ['TSUndefinedKeyword', 'TSNullKeyword'].includes(part.type) || arrayType(part));
  }
  return type?.type === 'TSArrayType' || type?.type === 'TSTupleType'
    || ['Array', 'ReadonlyArray'].includes(type?.typeName?.name);
}

function arrayValue(source, node) {
  if (!node) return false;
  if (arrayType(node.typeAnnotation)) return true;
  node = unwrap(node);
  if (node.type === 'ConditionalExpression') return arrayValue(source, node.consequent) && arrayValue(source, node.alternate);
  if (node.type === 'ArrayExpression') return true;
  if (node.type === 'CallExpression' && node.callee.object?.name === 'Object') {
    return ['values', 'keys', 'entries'].includes(member(node.callee)) && !variable(source, node.callee.object)?.defs.length;
  }
  if (node.type !== 'MemberExpression') return false;
  const def = variable(source, node.object)?.defs[0];
  if (member(node) === 'errors') {
    return imported(variable(source, def?.name.typeAnnotation?.typeAnnotation.typeName)?.defs[0],
      'GraphQLResult', executionModules);
  }
  if (member(node) === 'interfaces') {
    const loop = def?.parent?.parent;
    if (loop?.type !== 'ForOfStatement') return false;
    if (member(loop.right) === 'implementers') return true;
    const outer = variable(source, loop.right)?.defs[0];
    return outer?.parent?.parent?.type === 'ForOfStatement'
      && member(outer.parent.parent.right) === 'interfaceImplementations';
  }
  return false;
}

function receiver(source, node, predicate) {
  let root = node;
  while (root.type === 'MemberExpression') {
    if (!member(root)) return;
    root = root.object;
  }
  const binding = variable(source, root);
  if (!stable(binding)) return;
  const def = binding.defs[0];
  const type = def.name.typeAnnotation?.typeAnnotation;
  const init = unwrap(def.node.init);
  if (node === root) {
    if (type?.type === 'TSStringKeyword' || ['Literal', 'TemplateLiteral', 'ObjectExpression', 'NewExpression'].includes(init?.type)) return;
    if (predicate) {
      if (type?.type === 'TSTypeLiteral' || type?.typeName?.name === 'String') return;
    } else if (!arrayType(type) && !arrayValue(source, def.node.init)
        && !imported(def, 'specifiedDirectives', builtins)) return;
  } else if (!predicate && !arrayValue(source, node)) return;
  return binding;
}

function* enclosing(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (loops.has(parent.type) && within(node, parent.body)) yield parent;
    if (functions.has(parent.type)) {
      const call = parent.parent;
      if (call.type !== 'CallExpression' || call.arguments[0] !== parent || !iterations.has(member(call.callee))) return;
      yield parent;
    }
  }
}

function anyChild(source, node, test) {
  if (test(node)) return true;
  for (const key of source.visitorKeys[node.type] ?? []) {
    const child = node[key];
    if (Array.isArray(child) ? child.some(item => item && anyChild(source, item, test))
        : child && anyChild(source, child, test)) return true;
  }
  return false;
}

function dependsOn(source, needle, iteration) {
  return anyChild(source, needle, node => {
    const binding = variable(source, node);
    return binding?.defs.some(def => within(def.name, iteration) && !within(def.name, needle))
      && binding.references.some(ref => ref.identifier === node && ref.isRead());
  });
}

function bounded(source, node, list, iteration) {
  for (let parent = node.parent; parent && !functions.has(parent.type); parent = parent.parent) {
    if (!['IfStatement', 'ConditionalExpression'].includes(parent.type) || !within(node, parent.consequent)) continue;
    const { test, consequent } = parent;
    if (test.type !== 'BinaryExpression' || !['<', '<='].includes(test.operator)
        || member(test.left) !== 'length' || test.right.type !== 'Literal'
        || !Number.isInteger(test.right.value) || test.right.value > 32
        || variable(source, test.left.object) !== list) continue;
    const outside = within(iteration, consequent);
    return !anyChild(source, consequent, child => child !== node
      && (child.range[1] <= node.range[0] || within(child, node) || (outside && within(child, iteration)))
      && ['AssignmentExpression', 'UpdateExpression', 'CallExpression', 'NewExpression'].includes(child.type));
  }
  return false;
}

function repeated(source, node, list, method, needle) {
  const binding = receiver(source, list, predicates.has(method));
  if (!binding) return;
  for (const iteration of enclosing(node)) {
    if (within(binding.defs[0].name, iteration)) break;
    if (!dependsOn(source, needle, iteration)) continue;
    if (list.type === 'Identifier' && bounded(source, node, binding, iteration)) return;
    const append = binding.references.find(({ identifier }) => {
      if (!within(identifier, iteration) || enclosing(identifier).next().value !== iteration) return false;
      const access = identifier.parent;
      return list.type === 'Identifier' && ['push', 'unshift'].includes(member(access))
        && access.parent.type === 'CallExpression';
    });
    return { iteration: iteration.loc.start.line, append: append?.identifier.loc.start.line };
  }
}

function equalityLookup(needle) {
  const { body, params } = needle;
  if (params[0]?.type !== 'Identifier' || body.type !== 'BinaryExpression' || body.operator !== '===') return false;
  return body.left.name === params[0].name || body.right.name === params[0].name;
}

function visits(membership) {
  return (report, context) => {
    const source = context.sourceCode;
    const file = context.filename.replaceAll('\\', '/');
    const groups = new Map();
    return {
      CallExpression(node) {
        const method = member(node.callee);
        if (!searches.has(method)) return;
        const needle = node.arguments[0];
        if (!needle || (predicates.has(method) && !functions.has(needle.type))) return;
        const list = unwrap(node.callee.object);
        const native = (!predicates.has(method) || (method === 'some' && equalityLookup(needle)))
          && nativeList(source, list, file);
        if (membership !== native) return;
        if (!native && !predicates.has(method) && node.arguments[1] && node.arguments[1].type !== 'Literal') return;
        const declaration = owner(source, node);
        if (native && file.endsWith('/packages/schema/src/model.ts')
            && declaration === 'typesOverlap' && list.name === 'right' && method === 'includes') return;
        const data = native ? {} : repeated(source, node, list, method, needle);
        if (!data) return;
        const detail = normalized(source, list) + '.' + method;
        const key = declaration + '/' + detail;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ node, declaration, detail, data });
      },
      'Program:exit'() {
        for (const group of groups.values()) {
          const tests = group.map(({ node }) => group.length > 1 && control(source, node));
          for (const [index, { node, declaration, detail, data }] of group.entries()) {
            const test = tests[index];
            const unique = group.length === 1 || (test && tests.filter(value => value === test).length === 1);
            report(node, test ? detail + '/' + test : detail,
              data.append ? 'growingCollection' : 'problem', data, unique ? declaration : null);
          }
        }
      },
    };
  };
}

export function scanRules(guard) {
  return {
    'prefer-indexed-type-membership': guard(
      'Use hasPossibleType or typesOverlap for native membership at "{{site}}".', visits(true)),
    'no-repeated-linear-scan': guard({
      problem: 'Repeated scan at "{{site}}" in iteration on line {{iteration}}.',
      growingCollection: 'Repeated scan at "{{site}}" in iteration on line {{iteration}} grows on line {{append}}.',
    }, visits(false)),
  };
}
