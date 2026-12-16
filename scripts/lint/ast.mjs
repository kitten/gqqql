// @ref LLP 0001#tooling-rules
export const functions = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);
export const loops = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);

export function unwrap(node) {
  while (['TSAsExpression', 'TSTypeAssertion', 'TSNonNullExpression', 'ChainExpression'].includes(node?.type)) {
    node = node.expression;
  }
  return node;
}

export function member(node) {
  if (node?.type !== 'MemberExpression') return;
  return node.computed ? node.property.value : node.property.name;
}

export function variable(source, node) {
  if (node?.type !== 'Identifier') return;
  let scope = source.getScope(node);
  while (scope && !scope.set.has(node.name)) scope = scope.upper;
  return scope?.set.get(node.name);
}

export function stable(binding) {
  return binding?.defs.length === 1 && !binding.references.some(ref => ref.isWrite() && !ref.init);
}
