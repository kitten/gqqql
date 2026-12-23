import type { StringValue } from '@gqqql/ast';

const blockDelimiter = '"""';

function quoted(value: string): string {
  let escape = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x7f && code <= 0x9f) {
      return JSON.stringify(value).replace(
        /[\u007f-\u009f]/g,
        char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
      );
    }
    if (code < 32 || code === 34 || code === 92 || (code >= 0xd800 && code <= 0xdfff)) {
      escape = true;
    }
  }
  return escape ? JSON.stringify(value) : '"' + value + '"';
}

export function printString(node: StringValue, indent: string, prefix?: number): string {
  const value = node.value;
  // @ref LLP 0008#custom-scalar-literals
  const visible = prefix === undefined ? value : value.slice(0, prefix + 2);
  if (!node.block) return quoted(visible);
  if (!value) return blockDelimiter + blockDelimiter;

  let lineStart = 0;
  let blank = true;
  let laterLineSetsIndent = false;
  let tripleQuote = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 32 || code === 9) continue;
    if (code === 10) {
      if (!lineStart && blank) return quoted(visible);
      lineStart = i + 1;
      blank = true;
      continue;
    }
    if (code < 32 || (code >= 0x7f && code <= 0x9f)) return quoted(visible);
    if (lineStart && i === lineStart) laterLineSetsIndent = true;
    if (code === 34 && value.startsWith(blockDelimiter, i)) tripleQuote = true;
    blank = false;
  }

  if (blank || (lineStart && !laterLineSetsIndent && (value[0] === ' ' || value[0] === '\t'))) {
    return quoted(visible);
  }

  const escaped = tripleQuote ? visible.replace(/"""/g, '\\"""') : visible;
  if (!lineStart) {
    const last = value[value.length - 1];
    const end = last === '"' || last === '\\' ? '\n' + indent : '';
    return blockDelimiter + escaped + end + blockDelimiter;
  }
  const newline = '\n' + indent;
  const start = laterLineSetsIndent ? '' : newline;
  return (
    blockDelimiter +
    start +
    (indent ? escaped.replaceAll('\n', newline) : escaped) +
    newline +
    blockDelimiter
  );
}
