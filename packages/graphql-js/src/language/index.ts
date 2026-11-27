import { print as printNative } from '@gqqql/printer';
import type { ASTNode, DocumentNode, OperationDefinitionNode } from './ast';
import { toNativeNode } from './conversion';
import { Kind } from './kinds';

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

export function getOperationAST(
  document: DocumentNode, operationName?: string | null,
): OperationDefinitionNode | null {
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
export * from './predicates';
