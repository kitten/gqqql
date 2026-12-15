import { Kind as NativeKind, type Operation as NativeOperation, type SelectionSet } from '@gqqql/ast';
import { print as printNative } from '@gqqql/printer';
import { scanNumber } from '@gqqql/query-parser/internal';
import type { ASTNode, DefinitionNode, DocumentNode, OperationDefinitionNode, SelectionSetNode } from './ast';
import { parsedDocument, toNativeNode, viewNativeNode } from './conversion';
import { Kind } from './kinds';
import { isPunctuatorTokenKind, Lexer } from './lexer';
import { Source, Token } from './source';
import { languageSyntaxError, rethrowSyntaxError } from './syntax';
import { TokenKind } from './tokenKind';

export * from './ast';
export { fromNativeDocument, fromNativeNode, isNode, QueryDocumentKeys, toNativeDocument, toNativeNode } from './conversion';
export type { NativeDocument } from './conversion';
export { Kind } from './kinds';
export { Lexer } from './lexer';
export type { LexerInterface } from './lexer';
export { parse, parseConstValue, parseSchemaCoordinate, parseType, parseValue } from './parser';
export type { ParseOptions } from './parser';
export { getLocation, isSource, Source } from './source';
export type { SourceLocation } from './source';
export { TokenKind } from './tokenKind';
export {
  BREAK, getEnterLeaveForKind, visit, visitInParallel, type ASTVisitFn, type ASTVisitor, type ASTReducer, type ASTVisitorKeyMap,
} from './visitor';

export function print(node: ASTNode): string {
  const native = toNativeNode(node);
  return typeof native === 'string' ? native : printNative(native);
}

function nameStart(code: number): boolean {
  return code === 95 || ((code | 32) >= 97 && (code | 32) <= 122);
}

export function stripIgnoredCharacters(source: string | Source): string {
  const input = typeof source === 'string' ? new Source(source) : source;
  const { body } = input;
  let compact = '';
  let previousIsValue = false;
  scan: for (let i = 0; i < body.length;) {
    const start = i;
    const code = body.charCodeAt(i++);
    if (code === 32 || code === 44 || code === 9 || code === 10 || code === 13 || code === 0xfeff) continue;
    if (code === 35) {
      while (i < body.length && body[i] !== '\r' && body[i] !== '\n') {
        const point = body.codePointAt(i)!;
        if (point >= 0xd800 && point <= 0xdfff) throw languageSyntaxError(input, i, 'Invalid Unicode source character.');
        i += point > 0xffff ? 2 : 1;
      }
      continue;
    }
    if (isPunctuatorTokenKind(body[start] as TokenKind)) {
      if (code === 46 && body.startsWith('...', start)) {
        if (previousIsValue) compact += ' ';
        i += 2;
      }
      compact += body.slice(start, i);
      previousIsValue = false;
      continue;
    }
    if (previousIsValue) compact += ' ';
    previousIsValue = true;
    if (nameStart(code)) {
      while (i < body.length) {
        const next = body.charCodeAt(i);
        if (!nameStart(next) && (next < 48 || next > 57)) break;
        i++;
      }
    } else if (code === 45 || (code >= 48 && code <= 57)) {
      try { i = start + scanNumber(body, start).value.length; }
      catch (error) { rethrowSyntaxError(error, input); }
    } else {
      if (code === 34 && !body.startsWith('"""', start)) {
        while (i < body.length) {
          const next = body.charCodeAt(i++);
          if (next === 34) {
            compact += body.slice(start, i);
            continue scan;
          }
          if (next === 92 || next < 32 || next >= 0xd800) break;
        }
      }
      const lexer = new Lexer(input);
      lexer.token = new Token(TokenKind.SOF, start, start, 0, 0);
      const token = lexer.advance();
      i = token.end;
      if (token.kind === TokenKind.BLOCK_STRING) {
        const block = printNative({ kind: NativeKind.String, value: token.value, block: true });
        if (block.startsWith('"""')) {
          compact += block;
          continue;
        }
      }
    }
    compact += body.slice(start, i);
  }
  return compact;
}

export function getOperationAST(
  document: DocumentNode, operationName?: string | null,
): OperationDefinitionNode | null {
  const definitions = parsedDocument(document)?.definitions ?? document.definitions;
  let selected: NativeOperation | OperationDefinitionNode | undefined;
  for (const definition of definitions) {
    if (definition.kind !== NativeKind.Operation && definition.kind !== Kind.OPERATION_DEFINITION) continue;
    if (operationName != null) {
      const name = definition.kind === NativeKind.Operation ? definition.name : definition.name?.value;
      if (name !== operationName) continue;
      selected = definition;
      break;
    }
    if (selected) return null;
    selected = definition;
  }
  return selected?.kind === NativeKind.Operation ? viewNativeNode(selected) as OperationDefinitionNode : selected ?? null;
}

const nativeSpread = NativeKind.FragmentSpread;

function collectSpreads(set: SelectionSet | SelectionSetNode, spreads: string[]): void {
  for (const selection of set.selections) {
    if (selection.kind === nativeSpread) spreads.push(selection.name);
    else if (selection.kind === 'FragmentSpread') spreads.push(selection.name.value);
    else if (selection.selectionSet) collectSpreads(selection.selectionSet, spreads);
  }
}

export function separateOperations(document: DocumentNode): Record<string, DocumentNode> {
  const definitions = parsedDocument(document)?.definitions ?? document.definitions;
  const fragmentSpreads = new Map<string, readonly string[]>();
  const operations = new Map<NativeOperation | OperationDefinitionNode, readonly string[]>();
  for (const node of definitions) {
    if (node.kind !== NativeKind.Fragment && node.kind !== NativeKind.Operation &&
        node.kind !== Kind.FRAGMENT_DEFINITION && node.kind !== Kind.OPERATION_DEFINITION) continue;
    const spreads: string[] = [];
    collectSpreads(node.selectionSet, spreads);
    if (node.kind === NativeKind.Fragment) fragmentSpreads.set(node.name, spreads);
    else if (node.kind === Kind.FRAGMENT_DEFINITION) fragmentSpreads.set(node.name.value, spreads);
    else operations.set(node, spreads);
  }

  const separated: Record<string, DocumentNode> = Object.create(null);
  for (const [operation, spreads] of operations) {
    const fragments = new Set(spreads);
    for (const name of fragments) {
      for (const nested of fragmentSpreads.get(name) ?? []) fragments.add(nested);
    }
    const included = [];
    for (const node of definitions) {
      if (node === operation || (node.kind === NativeKind.Fragment && fragments.has(node.name)) ||
          (node.kind === Kind.FRAGMENT_DEFINITION && fragments.has(node.name.value))) {
        included.push(node.kind === NativeKind.Operation || node.kind === NativeKind.Fragment
          ? viewNativeNode(node) as DefinitionNode : node);
      }
    }
    const name = operation.kind === NativeKind.Operation ? operation.name : operation.name?.value;
    separated[name ?? ''] = { kind: Kind.DOCUMENT, definitions: included };
  }
  return separated;
}
export * from './predicates';
