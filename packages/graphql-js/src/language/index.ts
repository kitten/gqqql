import { Kind as NativeKind, type Operation as NativeOperation } from '@gqqql/ast';
import { print as printNative } from '@gqqql/printer';
import type { ASTNode, DocumentNode, OperationDefinitionNode } from './ast';
import { nativeDocumentView, toNativeNode, viewNativeNode } from './conversion';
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
export * from './visitor';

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
      const block = printNative({ kind: NativeKind.String, value: token.value!, block: true });
      compact += block.startsWith('"""') ? block : raw;
    } else {
      compact += raw;
    }
    previousIsValue = isValue;
  }
  return compact;
}

interface OperationIndex {
  readonly only: OperationDefinitionNode | null;
  readonly name: string | null;
  readonly named?: ReadonlyMap<string, NativeOperation>;
}

const operationIndexes = new WeakMap<DocumentNode, OperationIndex>();

function indexOperations(document: DocumentNode): OperationIndex | undefined {
  const native = nativeDocumentView(document);
  if (!native) return undefined;
  let first: NativeOperation | undefined;
  let named: Map<string, NativeOperation> | undefined;
  for (const definition of native.definitions) {
    if (definition.kind !== NativeKind.Operation) continue;
    if (!first) {
      first = definition;
      continue;
    }
    if (!named) {
      named = new Map();
      if (first.name !== null) named.set(first.name, first);
    }
    if (definition.name !== null && !named.has(definition.name)) named.set(definition.name, definition);
  }
  const index = {
    only: first && !named ? viewNativeNode(first) as OperationDefinitionNode : null,
    name: first?.name ?? null,
    named,
  };
  operationIndexes.set(document, index);
  return index;
}

export function getOperationAST(
  document: DocumentNode, operationName?: string | null,
): OperationDefinitionNode | null {
  const index = operationIndexes.get(document) ?? indexOperations(document);
  if (index) {
    if (operationName == null) return index.only;
    if (!index.named) return index.name === operationName ? index.only : null;
    const operation = index.named.get(operationName);
    return operation ? viewNativeNode(operation) as OperationDefinitionNode : null;
  }
  let operation: OperationDefinitionNode | null = null;
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) continue;
    if (operationName != null) {
      if (definition.name?.value === operationName) return definition;
    } else {
      if (operation) return null;
      operation = definition;
    }
  }
  return operation;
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
