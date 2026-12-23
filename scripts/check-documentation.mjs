// @ref LLP 0001#documentation-checks
import ts from 'typescript';

const ruleHeading = /^\s{0,3}#{1,6}\s+(?:\p{L}+[ -]+){0,4}(?:rules|policy|exceptions?|requirements|rationale|decisions?)(?:\s|$)/iu;
const projectRule = /\b(?:gqqql|the (?:project|repository)|contributors|agents)\s+(?:must|shall|should|may only|never)\b/i;
const instruction = /^\s*(?:[-*+]\s+|\d+\.\s+)?(?:\*\*)?(?:(?:must|never|do not)\b|(?:tie-breaker|(?:required )?exception|decision|rationale|policy):)/i;
const supportDirective = /^\s*(?:[-*+]\s+|\d+\.\s+)?(?:\*\*)?(?:keep|retain|adopt|reject|revert)\s+(?:the|a|an|this|these|existing|current)\b/i;
const sourceDirective = /^\s*(?:[-*+]\s+|\d+\.\s+)?(?:\*\*)?(?:(?:always|please)\s+)?(?:keep|retain|adopt|reject|revert|run|use|install|publish|deploy|commit|push|merge|execute|ensure|avoid|add|remove|change|update|check|test|follow)\b/i;
const notePolicy = /\b(?:must|shall|should|never|except(?:ion)?|unless|because|workaround)\b|\b(?:so that|in order to)\b/i;
const note = /^NOTE\(@kitten\):\s+\S/;
const reference = /^@ref\s+LLP\s+\d{4}(?:#[a-zA-Z0-9._-]+)?$/;
const annotation = /^(?:@ts-(?:expect-error|ignore|nocheck)$|@internal$|[@#]__PURE__$|\/\s*<reference\s)/;

export function markdownIssues(text, support = false) {
  const issues = [];
  let fence;
  let previous = '';
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      previous = '';
      continue;
    }
    if (fence || /^\s*>/.test(line)) {
      previous = '';
      continue;
    }
    const prose = line.replace(/`[^`]*`/g, '').replace(/\]\([^)]*\)/g, ']');
    const wrappedRule = !projectRule.test(previous) && projectRule.test(previous + ' ' + prose);
    if (ruleHeading.test(prose) || projectRule.test(prose) || wrappedRule || instruction.test(prose) || (support && supportDirective.test(prose))) {
      issues.push(index + 1);
    }
    previous = prose.trim();
  }
  return issues;
}

function sourceComments(path, text) {
  const comments = new Map();
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false);
  const exportDocs = new Set();
  function add(ranges) {
    for (const range of ranges ?? []) comments.set(range.pos, range);
  }
  function visit(node) {
    if (node.jsDoc && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const doc of node.jsDoc) exportDocs.add(doc.pos);
    }
    add(ts.getLeadingCommentRanges(text, node.pos));
    add(ts.getTrailingCommentRanges(text, node.pos));
    add(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(file)) visit(child);
  }
  visit(file);
  return [...comments.values()].sort((left, right) => left.pos - right.pos).map(range => {
    const raw = text.slice(range.pos, range.end);
    return { ...range, raw, exportDoc: exportDocs.has(range.pos), line: file.getLineAndCharacterOfPosition(range.pos).line + 1 };
  });
}

function commentBody(raw) {
  const line = raw.startsWith('//');
  const text = line ? raw.slice(2) : raw.slice(2, -2);
  return text.replace(/^\s*\*+\s?/gm, '').trim();
}

export function leadingAlgorithmNotes(text, comments) {
  const allowed = new Set();
  let previousEnd = 0;
  let open = false;
  for (const comment of comments) {
    const gap = text.slice(previousEnd, comment.pos);
    if (gap.trim() || (open && !/^\r?\n[ \t]*$/.test(gap))) break;
    const body = commentBody(comment.raw);
    if (!open) {
      if (!comment.raw.startsWith('//') || !reference.test(body)) break;
      open = true;
    } else if (
      comment.raw.startsWith('//') &&
      body &&
      !note.test(body) &&
      !notePolicy.test(body) &&
      !projectRule.test(body) &&
      body.split(/(?<=[.!?]) +/).every(sentence => !instruction.test(sentence) && !sourceDirective.test(sentence))
    ) {
      allowed.add(comment.pos);
    } else break;
    previousEnd = comment.end;
  }
  return allowed;
}

export function acceptsSourceComment(raw, exportDoc) {
  const line = raw.startsWith('//');
  const body = commentBody(raw);
  if (reference.test(body)) return line;
  if (annotation.test(body)) return true;
  if (note.test(body)) return !notePolicy.test(body);
  if (!exportDoc || !raw.startsWith('/**') || !body || body.includes('@ref')) return false;
  const summary = body.replace(/\s+/g, ' ');
  return !notePolicy.test(summary) && !projectRule.test(summary) &&
    summary.split(/(?<=[.!?]) /).every(sentence => !instruction.test(sentence));
}

export function commentIssues(path, text) {
  const comments = sourceComments(path, text);
  const leading = leadingAlgorithmNotes(text, comments);
  return comments.filter(({ pos, raw, exportDoc }) => !leading.has(pos) && !acceptsSourceComment(raw, exportDoc));
}
