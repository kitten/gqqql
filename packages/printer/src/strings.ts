import type { StringValue } from '@gqqql/ast';

const blockDelimiter = '"""';
const nonblank = /[^ \t]/;
const unindented = /^[^ \t]/;

function quoted(value: string): string {
  return JSON.stringify(value).replace(/[\u007f-\u009f]/g, char =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

export function printString(node: StringValue, indent: string, prefix?: number): string {
  const value = node.value;
  // @ref LLP 0008#custom-scalar-literals
  const visible = prefix === undefined ? value : value.slice(0, prefix + 2);
  if (!node.block || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(value)) return quoted(visible);
  if (!value) return blockDelimiter + blockDelimiter;

  if (!value.includes('\n')) {
    if (!nonblank.test(value)) return quoted(visible);
    const end = /["\\]$/.test(value) ? '\n' + indent : '';
    return blockDelimiter + visible.replace(/"""/g, '\\"""') + end + blockDelimiter;
  }

  if (/^[ \t]*\n/.test(value) || /\n[ \t]*$/.test(value)) return quoted(visible);
  const laterLineSetsIndent = /\n[^ \t\n]/.test(value);
  if (!laterLineSetsIndent && !unindented.test(value)) return quoted(visible);
  const newline = '\n' + indent;
  const start = laterLineSetsIndent ? '' : newline;
  const escaped = visible.replace(/"""/g, '\\"""');
  return blockDelimiter + start + escaped.replaceAll('\n', newline) + newline + blockDelimiter;
}
