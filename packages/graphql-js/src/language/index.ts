import { Kind as NativeKind, type Operation as NativeOperation } from '@gqqql/ast';
import { print as printNative } from '@gqqql/printer';
import type { ASTNode, DocumentNode, OperationDefinitionNode } from './ast';
import { parsedDocument, toNativeNode, viewNativeNode } from './conversion';
import { Kind } from './kinds';
import { isPunctuatorTokenKind, Lexer } from './lexer';
import { Source } from './source';
import { visitFragmentSpreads } from './spreads';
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

export function stripIgnoredCharacters(source: string | Source): string {
  const input = typeof source === 'string' ? new Source(source) : source;
  const lexer = new Lexer(input);
  let compact = '';
  let previousIsValue = false;
  for (let token = lexer.advance(); token.kind !== TokenKind.EOF; token = lexer.advance()) {
    const isValue = !isPunctuatorTokenKind(token.kind);
    if (previousIsValue && (isValue || token.kind === TokenKind.SPREAD)) compact += ' ';
    const raw = input.body.slice(token.start, token.end);
    if (token.kind === TokenKind.BLOCK_STRING) {
      const block = printNative({ kind: NativeKind.String, value: token.value, block: true });
      compact += block.startsWith('"""') ? block : raw;
    } else {
      compact += raw;
    }
    previousIsValue = isValue;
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

export function separateOperations(document: DocumentNode): Record<string, DocumentNode> {
  const fragmentSpreads = new Map<string, readonly string[]>();
  const operations = new Map<OperationDefinitionNode, readonly string[]>();
  for (const node of document.definitions) {
    if (node.kind !== Kind.FRAGMENT_DEFINITION && node.kind !== Kind.OPERATION_DEFINITION) continue;
    const spreads: string[] = [];
    visitFragmentSpreads(node.selectionSet, spread => { spreads.push(spread.name.value); });
    if (node.kind === Kind.FRAGMENT_DEFINITION) fragmentSpreads.set(node.name.value, spreads);
    else operations.set(node, spreads);
  }

  const separated: Record<string, DocumentNode> = Object.create(null);
  for (const [operation, spreads] of operations) {
    const fragments = new Set(spreads);
    for (const name of fragments) {
      for (const nested of fragmentSpreads.get(name) ?? []) fragments.add(nested);
    }
    separated[operation.name?.value ?? ''] = {
      kind: Kind.DOCUMENT,
      definitions: document.definitions.filter(node =>
        node === operation || (node.kind === Kind.FRAGMENT_DEFINITION && fragments.has(node.name.value)),
      ),
    };
  }
  return separated;
}
export * from './predicates';
