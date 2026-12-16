import {
  Kind as NativeKind,
  type Operation as NativeOperation,
  type SelectionSet,
} from '@gqqql/ast';
import { print as printNative } from '@gqqql/printer';
import { scanNumber } from '@gqqql/query-parser/internal';
import type { ASTNode, DefinitionNode, DocumentNode, OperationDefinitionNode } from './ast';
import { parsedDocument, toNativeNode, type NativeDocument } from './conversion';
import { Kind } from './kinds';
import { isPunctuatorTokenKind, Lexer } from './lexer';
import { Source, Token } from './source';
import { visitFragmentSpreads } from './spreads';
import { languageSyntaxError, rethrowSyntaxError } from './syntax';
import { TokenKind } from './tokenKind';

export * from './ast';
export {
  fromNativeDocument,
  fromNativeNode,
  isNode,
  QueryDocumentKeys,
  toNativeDocument,
  toNativeNode,
} from './conversion';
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
  BREAK,
  getEnterLeaveForKind,
  visit,
  visitInParallel,
  type ASTVisitFn,
  type ASTVisitor,
  type ASTReducer,
  type ASTVisitorKeyMap,
} from './visitor';

/** Renders a syntax node as GraphQL text. */
export function print(node: ASTNode): string {
  const native = toNativeNode(node);
  return typeof native === 'string' ? native : printNative(native);
}

function nameStart(code: number): boolean {
  return code === 95 || ((code | 32) >= 97 && (code | 32) <= 122);
}

const punctuatorCodes = new Uint8Array(128);
for (const kind of Object.values(TokenKind)) {
  if (kind.length === 1 && kind !== TokenKind.DOT && isPunctuatorTokenKind(kind)) {
    punctuatorCodes[kind.charCodeAt(0)] = 1;
  }
}

/** Compacts GraphQL source by removing comments and redundant separators. */
export function stripIgnoredCharacters(source: string | Source): string {
  const body = typeof source === 'string' ? source : source.body;
  let input = typeof source === 'string' ? undefined : source;
  let compact = '';
  let previousIsValue = false;
  scan: for (let i = 0; i < body.length;) {
    const start = i;
    const code = body.charCodeAt(i++);
    if (code === 32 || code === 44 || code === 9 || code === 10 || code === 13 || code === 0xfeff) {
      continue;
    }
    if (code === 35) {
      while (i < body.length && body[i] !== '\r' && body[i] !== '\n') {
        const point = body.codePointAt(i)!;
        if (point >= 0xd800 && point <= 0xdfff) {
          throw languageSyntaxError(
            input ?? new Source(body),
            i,
            'Invalid Unicode source character.',
          );
        }
        i += point > 0xffff ? 2 : 1;
      }
      continue;
    }
    const name = nameStart(code);
    if (!name && punctuatorCodes[code]) {
      compact += body.slice(start, i);
      previousIsValue = false;
      continue;
    }
    if (code === 46 && body.startsWith('...', start)) {
      if (previousIsValue) compact += ' ';
      i += 2;
      compact += '...';
      previousIsValue = false;
      continue;
    }
    if (previousIsValue) compact += ' ';
    previousIsValue = true;
    if (name) {
      while (i < body.length) {
        const next = body.charCodeAt(i);
        if (!nameStart(next) && (next < 48 || next > 57)) break;
        i++;
      }
    } else if (code === 45 || (code >= 48 && code <= 57)) {
      try {
        i = start + scanNumber(body, start).value.length;
      } catch (error) {
        rethrowSyntaxError(error, input ?? new Source(body));
      }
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
      const lexer = new Lexer((input ??= new Source(body)));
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

/** Returns the selected operation or `null` if the name is unknown or the choice is ambiguous. */
export function getOperationAST(
  document: DocumentNode,
  operationName?: string | null,
): OperationDefinitionNode | null {
  const definitions = parsedDocument(document)?.definitions ?? document.definitions;
  let selected: OperationDefinitionNode | undefined;
  for (let index = 0; index < definitions.length; index++) {
    const definition = definitions[index];
    if (definition.kind !== NativeKind.Operation && definition.kind !== Kind.OPERATION_DEFINITION) {
      continue;
    }
    if (operationName != null) {
      const name =
        definition.kind === NativeKind.Operation ? definition.name : definition.name?.value;
      if (name !== operationName) continue;
    }
    if (selected) return null;
    selected =
      definition.kind === NativeKind.Operation
        ? (document.definitions[index] as OperationDefinitionNode)
        : definition;
    if (operationName != null) break;
  }
  return selected ?? null;
}

function collectNativeSpreads(set: SelectionSet, spreads: string[]): void {
  for (const selection of set.selections) {
    if (selection.kind === NativeKind.FragmentSpread) spreads.push(selection.name);
    else if (selection.selectionSet) collectNativeSpreads(selection.selectionSet, spreads);
  }
}

function collectFragments(
  spreads: readonly string[],
  fragmentSpreads: Map<string, readonly string[]>,
): Set<string> {
  const fragments = new Set(spreads);
  for (const name of fragments) {
    for (const nested of fragmentSpreads.get(name) ?? []) fragments.add(nested);
  }
  return fragments;
}

function separateNativeOperations(
  document: NativeDocument,
  owner: DocumentNode,
): Record<string, DocumentNode> {
  const fragmentSpreads = new Map<string, readonly string[]>();
  const operations = new Map<NativeOperation, readonly string[]>();
  for (const node of document.definitions) {
    if (node.kind !== NativeKind.Fragment && node.kind !== NativeKind.Operation) continue;
    const spreads: string[] = [];
    collectNativeSpreads(node.selectionSet, spreads);
    if (node.kind === NativeKind.Fragment) fragmentSpreads.set(node.name, spreads);
    else operations.set(node, spreads);
  }

  const separated: Record<string, DocumentNode> = Object.create(null);
  for (const [operation, spreads] of operations) {
    const fragments = collectFragments(spreads, fragmentSpreads);
    const definitions: DefinitionNode[] = [];
    for (let index = 0; index < document.definitions.length; index++) {
      const node = document.definitions[index];
      if (node === operation || (node.kind === NativeKind.Fragment && fragments.has(node.name))) {
        definitions.push(owner.definitions[index]);
      }
    }
    separated[operation.name ?? ''] = { kind: Kind.DOCUMENT, definitions };
  }

  return separated;
}

/** Groups each operation with the fragments it uses, keyed by operation name. */
export function separateOperations(document: DocumentNode): Record<string, DocumentNode> {
  const native = parsedDocument(document);
  if (native) return separateNativeOperations(native, document);

  const fragmentSpreads = new Map<string, readonly string[]>();
  const operations = new Map<OperationDefinitionNode, readonly string[]>();
  for (const node of document.definitions) {
    if (node.kind !== Kind.FRAGMENT_DEFINITION && node.kind !== Kind.OPERATION_DEFINITION) continue;
    const spreads: string[] = [];
    visitFragmentSpreads(node.selectionSet, spread => {
      spreads.push(spread.name.value);
    });
    if (node.kind === Kind.FRAGMENT_DEFINITION) fragmentSpreads.set(node.name.value, spreads);
    else operations.set(node, spreads);
  }

  const separated: Record<string, DocumentNode> = Object.create(null);
  for (const [operation, spreads] of operations) {
    const fragments = collectFragments(spreads, fragmentSpreads);
    separated[operation.name?.value ?? ''] = {
      kind: Kind.DOCUMENT,
      definitions: document.definitions.filter(
        node =>
          node === operation ||
          (node.kind === Kind.FRAGMENT_DEFINITION && fragments.has(node.name.value)),
      ),
    };
  }

  return separated;
}
export * from './predicates';
