// @ref LLP 0008#validation-api
const functions = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);

function unwrap(node) {
  while (['TSAsExpression', 'TSTypeAssertion', 'TSNonNullExpression', 'ChainExpression'].includes(node?.type)) {
    node = node.expression;
  }
  return node;
}

function member(node) {
  if (node?.type === 'MemberExpression') return node.computed ? node.property.value : node.property.name;
}

function origin(source, node) {
  const seen = new Set();
  for (let current = unwrap(node); current?.type === 'Identifier';) {
    let scope = source.getScope(current);
    while (scope && !scope.set.has(current.name)) scope = scope.upper;
    const variable = scope?.set.get(current.name);
    if (!variable || seen.has(variable) || variable.defs.length !== 1
        || variable.references.some(ref => ref.isWrite() && !ref.init)) return;
    const definition = variable.defs[0];
    if (definition.type !== 'Variable') return definition;
    if (definition.parent.kind !== 'const' || definition.node.id.type !== 'Identifier') return;
    seen.add(variable);
    current = unwrap(definition.node.init);
  }
}

function firstParameter(source, identifier) {
  const definition = origin(source, identifier);
  if (definition?.type === 'Parameter' && definition.name === definition.node.params[0]) return definition.node;
}

function registration(source, visitor, factory) {
  const call = factory.parent;
  if (call.type !== 'CallExpression' || call.arguments[1] !== factory) return false;
  const binding = origin(source, call.callee);
  if (binding?.node.type !== 'ImportSpecifier' || binding.node.imported.name !== 'on'
      || !['./context', './rules'].includes(binding.parent.source.value)) return false;
  if (factory.body === visitor) return true;
  if (visitor.parent.type !== 'ReturnStatement') return false;
  let parent = visitor.parent.parent;
  while (parent && !functions.has(parent.type)) parent = parent.parent;
  return parent === factory;
}

export default {
  create(context) {
    const source = context.sourceCode;
    const helpers = new Set(['documentName']);

    function check(expression, factory, interpolated = false) {
      const node = unwrap(expression);
      if (node?.type === 'BinaryExpression' && node.operator === '+') {
        check(node.left, factory, true);
        check(node.right, factory, true);
      } else if (node?.type === 'TemplateLiteral') {
        for (const part of node.expressions) check(part, factory, true);
      } else if (node?.type === 'CallExpression' && node.callee.type === 'Identifier' && helpers.has(node.callee.name)) {
        const binding = origin(source, node.callee);
        if (binding?.node.type === 'ImportSpecifier' && binding.node.imported.name === 'documentName'
            && binding.parent.source.value === './context') return;
        check(node.arguments[0], factory, interpolated);
      } else if (interpolated && ['name', 'typeCondition'].includes(member(node))) {
        const visitor = firstParameter(source, node.object);
        if (visitor && registration(source, visitor, factory)) {
          context.report({ node, message: 'Bound the document name with documentName from ./context before interpolation.' });
        }
      }
    }

    return {
      Program(node) {
        for (const statement of node.body) {
          if (statement.type !== 'ImportDeclaration' || statement.source.value !== './context') continue;
          for (const specifier of statement.specifiers) {
            if (specifier.imported?.name === 'documentName') helpers.add(specifier.local.name);
          }
        }
      },
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (member(callee) !== 'report') return;
        const factory = firstParameter(source, callee.object);
        if (factory) check(node.arguments[0], factory);
      },
    };
  },
};
