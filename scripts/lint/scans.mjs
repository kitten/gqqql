// @ref LLP 0005#unnecessary-work
import { functions, loops, member, stable, unwrap, variable } from './ast.mjs';

const predicates = new Set(['find', 'findIndex', 'findLast', 'findLastIndex', 'some', 'every']);
const searches = new Set(['includes', 'indexOf', 'lastIndexOf', ...predicates]);
const iterations = new Set([...predicates, 'map', 'flatMap', 'filter', 'forEach', 'reduce', 'reduceRight']);
const schemaModules = new Set(['@gqqql/schema', '@gqqql/schema/internal']);
const executionModules = new Set(['@gqqql/execution']);
const builtins = new Set(['./builtins']);

function imported(def, name, modules) {
  return def?.node.type === 'ImportSpecifier' && def.node.imported.name === name
    && modules.has(def.parent.source.value);
}

function within(node, container) {
  return node.range[0] >= container.range[0] && node.range[1] <= container.range[1];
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
    if (current.type === 'Property' && !current.computed && functions.has(current.value.type)) {
      name = current.key.name ?? current.key.value;
    }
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
        const data = native ? {} : repeated(source, node, list, method, needle);
        if (!data) return;
        const declaration = owner(source, node);
        if (native && file.endsWith('/packages/schema/src/model.ts')
            && declaration === 'typesOverlap' && list.name === 'right' && method === 'includes') return;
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

const collectionIterators = new Set(['keys', 'values', 'entries']);
const queueMutations = new Set(['shift', 'unshift']);
const objectIterators = new Set(['keys', 'values']);

function setType(type) {
  if (type?.type === 'TSTypeOperator') return setType(type.typeAnnotation);
  if (type?.type === 'TSUnionType') {
    return type.types.some(setType)
      && type.types.every(part => ['TSUndefinedKeyword', 'TSNullKeyword'].includes(part.type) || setType(part));
  }
  return ['Set', 'ReadonlySet'].includes(type?.typeName?.name);
}

function isGlobal(source, node, name) {
  node = unwrap(node);
  if (node?.type === 'Identifier') return node.name === name && !variable(source, node)?.defs.length;
  return node?.type === 'MemberExpression' && member(node) === name
    && node.object.type === 'Identifier' && node.object.name === 'globalThis'
    && !variable(source, node.object)?.defs.length;
}

function classProperty(node, prop) {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === 'ClassDeclaration' || current.type === 'ClassExpression') {
      return current.body.body.find(item => item.type === 'PropertyDefinition'
        && !item.computed && (item.key.name === prop || item.key.value === prop));
    }
  }
}

function isSetExpr(source, node, seen = new Set()) {
  node = unwrap(node);
  if (!node) return false;
  if (node.type === 'NewExpression') return isGlobal(source, node.callee, 'Set');
  if (node.type === 'ConditionalExpression') {
    return isSetExpr(source, node.consequent, seen) || isSetExpr(source, node.alternate, seen);
  }
  if (node.type === 'LogicalExpression') {
    return isSetExpr(source, node.left, seen) || isSetExpr(source, node.right, seen);
  }
  if (node.type === 'MemberExpression' && unwrap(node.object)?.type === 'ThisExpression') {
    const prop = member(node);
    const def = prop && classProperty(node, prop);
    if (!def) return false;
    return setType(def.typeAnnotation?.typeAnnotation) || isSetExpr(source, def.value, seen);
  }
  if (node.type !== 'Identifier') return false;
  const binding = variable(source, node);
  if (!binding || seen.has(binding)) return false;
  seen.add(binding);
  const def = binding.defs[0];
  if (setType(def?.name.typeAnnotation?.typeAnnotation)) return true;
  if (isSetExpr(source, def?.node.init, seen)) return true;
  return binding.references.some(ref => ref.isWrite() && !ref.init
    && ref.identifier.parent?.type === 'AssignmentExpression'
    && ref.identifier.parent.left === ref.identifier
    && isSetExpr(source, ref.identifier.parent.right, seen));
}

function loopBodyTag(source, body) {
  const statement = body.type === 'BlockStatement' && body.body.length === 1 ? body.body[0] : body;
  if (statement?.type === 'ForOfStatement') return 'for(' + normalized(source, unwrap(statement.right)) + ')';
  if (statement?.type === 'ExpressionStatement' && statement.expression.type === 'AssignmentExpression') {
    return normalized(source, statement.expression);
  }
}

function emitGrouped(source, groups, report, messageId = 'problem') {
  for (const group of groups.values()) {
    const controls = group.map(({ node }) => group.length > 1 ? (control(source, node) ?? '') : '');
    const tags = controls.map((tag, index) => {
      if (group.length === 1) return '';
      if (controls.filter(value => value === tag).length === 1) return tag;
      const node = group[index].node;
      const body = loops.has(node.type) ? loopBodyTag(source, node.body) : undefined;
      return body ? (tag ? tag + '/' + body : body) : null;
    });
    for (const [index, { node, declaration, detail, data }] of group.entries()) {
      const tag = tags[index];
      const unique = group.length === 1 || (tag !== null && tags.filter(value => value === tag).length === 1);
      report(node, tag ? detail + '/' + tag : detail, messageId, data, unique ? declaration : null);
    }
  }
}

function collectionScans() {
  return (report, context) => {
    const source = context.sourceCode;
    const groups = new Map();
    function record(node, detail, iteration) {
      const declaration = owner(source, node);
      const key = declaration + '/' + detail;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ node, declaration, detail, data: { iteration: iteration.loc.start.line } });
    }
    return {
      ForOfStatement(node) {
        const iteration = enclosing(node).next().value;
        if (!iteration) return;
        const right = unwrap(node.right);
        if (right?.type === 'CallExpression' && right.arguments.length === 0
            && collectionIterators.has(member(right.callee))) {
          record(node, normalized(source, unwrap(right.callee.object)) + '.' + member(right.callee) + '()', iteration);
        } else if (isSetExpr(source, right)) {
          record(node, normalized(source, right), iteration);
        }
      },
      CallExpression(node) {
        const iteration = enclosing(node).next().value;
        if (!iteration) return;
        const method = member(node.callee);
        if (!method) return;
        const target = unwrap(node.callee.object);
        if (queueMutations.has(method)) {
          record(node, normalized(source, target) + '.' + method, iteration);
        } else if (method === 'splice' && node.arguments[0]?.type === 'Literal' && node.arguments[0].value === 0) {
          record(node, normalized(source, target) + '.splice(0)', iteration);
        } else if (objectIterators.has(method) && isGlobal(source, target, 'Object')) {
          record(node, 'Object.' + method, iteration);
        } else if (method === 'next' && node.arguments.length === 0 && target?.type === 'CallExpression'
            && target.arguments.length === 0 && collectionIterators.has(member(target.callee))) {
          record(node, normalized(source, unwrap(target.callee.object)) + '.' + member(target.callee) + '().next', iteration);
        }
      },
      'Program:exit'() {
        emitGrouped(source, groups, report);
      },
    };
  };
}

function isPossibleTypesExpr(source, node, seen = new Set()) {
  node = unwrap(node);
  if (!node) return false;
  if (node.type === 'LogicalExpression') {
    return isPossibleTypesExpr(source, node.left, seen) || isPossibleTypesExpr(source, node.right, seen);
  }
  if (node.type === 'ConditionalExpression') {
    return isPossibleTypesExpr(source, node.consequent, seen) || isPossibleTypesExpr(source, node.alternate, seen);
  }
  if (node.type === 'Identifier') {
    const binding = variable(source, node);
    if (!binding || seen.has(binding)) return false;
    seen.add(binding);
    const def = binding.defs[0];
    if (isPossibleTypesExpr(source, def?.node.init, seen)) return true;
    return binding.references.some(ref => ref.isWrite() && !ref.init
      && ref.identifier.parent?.type === 'AssignmentExpression'
      && ref.identifier.parent.left === ref.identifier
      && isPossibleTypesExpr(source, ref.identifier.parent.right, seen));
  }
  if (node.type !== 'CallExpression') return false;
  const callee = unwrap(node.callee);
  if (callee?.type === 'Identifier') {
    return callee.name === 'possibleTypes'
      || imported(variable(source, callee)?.defs[0], 'possibleTypes', schemaModules);
  }
  if (member(callee) === 'getPossibleTypes') return true;
  return member(callee) === 'get' && member(unwrap(callee.object)) === 'possibleTypes';
}

function possibleTypesLengthTarget(source, node) {
  let found;
  anyChild(source, node, child => {
    if (member(child) === 'length' && isPossibleTypesExpr(source, child.object)) {
      found = unwrap(child.object);
      return true;
    }
    if (child.type === 'Identifier') {
      const binding = variable(source, child);
      const init = stable(binding) && unwrap(binding.defs[0]?.node.init);
      if (member(init) === 'length' && isPossibleTypesExpr(source, init.object)) {
        found = unwrap(init.object);
        return true;
      }
    }
    return false;
  });
  return found;
}

function possibleTypesLoops() {
  return (report, context) => {
    const source = context.sourceCode;
    const groups = new Map();
    function record(node, detail) {
      const declaration = owner(source, node);
      const key = declaration + '/' + detail;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ node, declaration, detail, data: {} });
    }
    function checkCondition(node, kind) {
      if (!node.test) return;
      const target = possibleTypesLengthTarget(source, node.test);
      if (target) record(node, normalized(source, target) + '.' + kind);
    }
    return {
      ForOfStatement(node) {
        if (isPossibleTypesExpr(source, node.right)) {
          record(node, normalized(source, unwrap(node.right)));
        }
      },
      ForInStatement(node) {
        if (isPossibleTypesExpr(source, node.right)) {
          record(node, normalized(source, unwrap(node.right)));
        }
      },
      ForStatement(node) {
        checkCondition(node, 'for');
      },
      WhileStatement(node) {
        checkCondition(node, 'while');
      },
      DoWhileStatement(node) {
        checkCondition(node, 'while');
      },
      CallExpression(node) {
        const method = member(node.callee);
        if (!iterations.has(method)) return;
        const target = unwrap(node.callee.object);
        if (isPossibleTypesExpr(source, target)) {
          record(node, normalized(source, target) + '.' + method);
        }
      },
      'Program:exit'() {
        emitGrouped(source, groups, report);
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
    'no-collection-scan-in-loop': guard(
      'Review collection scan or queue operation at "{{site}}" in iteration on line {{iteration}}.',
      collectionScans()),
    'no-unlisted-possible-types-loop': guard(
      'Audit O(implementers) possible-types loop at "{{site}}" against its governing LLP.',
      possibleTypesLoops()),
  };
}
