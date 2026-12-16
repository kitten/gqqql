// @ref LLP 0001#tooling-rules
const loops = new Set([
  'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement',
]);
const exits = new Set(['ReturnStatement', 'ThrowStatement', 'ContinueStatement', 'BreakStatement']);

function guard(statement) {
  if (statement.type !== 'IfStatement' || statement.alternate) return false;
  const { consequent } = statement;
  return consequent.type === 'BlockStatement'
    ? consequent.body.length === 1 && exits.has(consequent.body[0].type)
    : exits.has(consequent.type);
}

function boundary(previous, next, long) {
  if (next.type === 'LabeledStatement' || next.directive) return false;
  if (long && next.type === 'VariableDeclaration' && guard(previous)) return true;
  return loops.has(previous.type) && previous.body.type === 'BlockStatement'
    && previous.loc.start.line !== previous.loc.end.line && (long || loops.has(next.type));
}

export default {
  meta: {
    schema: [],
    fixable: 'whitespace',
    messages: { separate: 'Separate these statements with a blank line.' },
  },
  create(context) {
    return {
      BlockStatement({ body }) {
        for (let i = 1; i < body.length; i++) {
          const previous = body[i - 1];
          const next = body[i];
          if (!boundary(previous, next, body.length >= 6)) continue;
          const gap = context.sourceCode.text.slice(previous.range[1], next.range[0]);
          if (!/^\r?\n[ \t]*$/.test(gap)) continue;
          context.report({
            node: next,
            messageId: 'separate',
            fix: fixer => fixer.insertTextAfter(previous, gap.startsWith('\r') ? '\r\n' : '\n'),
          });
        }
      },
    };
  },
};
