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

function declaredFunction(statement) {
  const node = statement.declaration ?? statement;
  if (node.type === 'FunctionDeclaration' || node.type === 'TSDeclareFunction') return node;
}

export default {
  meta: {
    schema: [],
    fixable: 'whitespace',
    messages: { separate: 'Separate these statements with a blank line.' },
  },
  create(context) {
    function separate(previous, next, before = next) {
      const gap = context.sourceCode.text.slice(previous.range[1], before.range[0]);
      if (!/^\r?\n[ \t]*$/.test(gap)) return;
      context.report({
        node: next,
        messageId: 'separate',
        fix: fixer => fixer.insertTextAfter(previous, gap.startsWith('\r') ? '\r\n' : '\n'),
      });
    }

    return {
      Program({ body }) {
        for (let i = 1; i < body.length; i++) {
          const previous = declaredFunction(body[i - 1]);
          const next = declaredFunction(body[i]);
          if (!previous || !next) continue;
          if (previous.type === 'TSDeclareFunction' && previous.id?.name === next.id?.name) continue;
          let after = body[i - 1];
          let before = body[i];
          for (const comment of context.sourceCode.getCommentsBefore(body[i])) {
            if (comment.loc.start.line !== after.loc.end.line) {
              before = comment;
              break;
            }
            after = comment;
          }
          separate(after, body[i], before);
        }
      },
      BlockStatement({ body }) {
        for (let i = 1; i < body.length; i++) {
          const previous = body[i - 1];
          const next = body[i];
          if (boundary(previous, next, body.length >= 6)) separate(previous, next);
        }
      },
    };
  },
};
