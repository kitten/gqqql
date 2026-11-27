import { isSyntaxError } from '@gqqql/errors';
import { parseConstValue as nativeConstValue, parseSchemaCoordinate as nativeCoordinate,
  parseType as nativeType, parseValue as nativeValue, parse as nativeQuery } from '@gqqql/query-parser';
import { parseDocument as nativeDocument } from '@gqqql/schema-parser';
import type {
  ArgumentNode, ConstArgumentNode, ConstDirectiveNode, ConstValueNode, DefinitionNode, DirectiveNode,
  DocumentNode, FieldNode, FragmentArgumentNode, FragmentDefinitionNode, FragmentSpreadNode,
  InlineFragmentNode, NamedTypeNode, NameNode, OperationDefinitionNode, SchemaCoordinateNode,
  SelectionNode, SelectionSetNode, StringValueNode, TypeNode, ValueNode, VariableDefinitionNode, VariableNode,
} from './ast';
import { OperationTypeNode } from './ast';
import { viewNativeDocument, viewNativeNode } from './conversion';
import { Kind } from './kinds';
import { Lexer, type LexerInterface } from './lexer';
import { Source, type Location, type Token } from './source';
import { languageSyntaxError, rethrowSyntaxError } from './syntax';
import { TokenKind } from './tokenKind';

export interface ParseOptions {
  noLocation?: boolean | undefined;
  maxLexicalTokens?: number | undefined;
  maxTokens?: number | undefined;
  maxComments?: number | undefined;
  maxSourceLength?: number | undefined;
  experimentalFragmentArguments?: boolean | undefined;
  allowEmptySelectionSets?: boolean | undefined;
  lexer?: LexerInterface | undefined;
}

function asSource(source: string | Source): Source {
  return typeof source === 'string' ? new Source(source) : source;
}

function checkSourceLength(source: Source, options?: ParseOptions): void {
  if (source.body.length > (options?.maxSourceLength ?? Infinity)) {
    throw languageSyntaxError(source, 0, 'Document exceeds the maximum source length.');
  }
}

function maxTokens(options?: ParseOptions): number {
  return options?.maxLexicalTokens ?? options?.maxTokens ?? Infinity;
}

function checkTokens(source: Source, options?: ParseOptions): number | undefined {
  if (maxTokens(options) === Infinity && options?.maxComments === undefined) return undefined;
  const lexer = new Lexer(source);
  lexer._maxComments = options?.maxComments;
  let count = 0;
  for (let token = lexer.advance(); token.kind !== TokenKind.EOF; token = lexer.advance()) {
    if (++count > maxTokens(options)) throw languageSyntaxError(source, token.start, 'Document contains too many tokens.');
  }
  return count;
}

function readNative<T>(source: Source, read: (text: string) => T, start = 0, end = source.body.length): T {
  try {
    return read(source.body.slice(start, end));
  } catch (error) {
    return rethrowSyntaxError(error, source, start);
  }
}

export function parse(source: string | Source, options?: ParseOptions): DocumentNode {
  const input = asSource(source);
  if (options?.lexer) return new Parser(input, options).parseDocument();
  checkSourceLength(input, options);
  if (options?.experimentalFragmentArguments) {
    // The executable grammar has the flag today. The token-driven path handles
    // mixed documents until the native mixed parser exposes the same flag.
    const tokenCount = checkTokens(input, options);
    try {
      return viewNativeDocument(nativeQuery(input.body, { experimental: { fragmentArguments: true } }), tokenCount);
    } catch (error) {
      if (!isSyntaxError(error)) throw error;
      return new Parser(input, options).parseDocument();
    }
  }
  const tokenCount = checkTokens(input, options);
  return viewNativeDocument(readNative(input, nativeDocument), tokenCount);
}

export function parseValue(source: string | Source, options?: ParseOptions): ValueNode {
  if (options?.lexer) {
    const parser = new Parser(source, options);
    parser.expectToken(TokenKind.SOF);
    const node = parser.parseValueLiteral(false);
    parser.expectToken(TokenKind.EOF);
    return node;
  }
  const input = asSource(source);
  checkSourceLength(input, options);
  checkTokens(input, options);
  return viewNativeNode(readNative(input, nativeValue)) as ValueNode;
}

export function parseConstValue(source: string | Source, options?: ParseOptions): ConstValueNode {
  if (options?.lexer) {
    const parser = new Parser(source, options);
    parser.expectToken(TokenKind.SOF);
    const node = parser.parseValueLiteral(true);
    parser.expectToken(TokenKind.EOF);
    return node;
  }
  const input = asSource(source);
  checkSourceLength(input, options);
  checkTokens(input, options);
  return viewNativeNode(readNative(input, nativeConstValue)) as ConstValueNode;
}

export function parseType(source: string | Source, options?: ParseOptions): TypeNode {
  if (options?.lexer) {
    const parser = new Parser(source, options);
    parser.expectToken(TokenKind.SOF);
    const node = parser.parseTypeReference();
    parser.expectToken(TokenKind.EOF);
    return node;
  }
  const input = asSource(source);
  checkSourceLength(input, options);
  checkTokens(input, options);
  return viewNativeNode(readNative(input, nativeType)) as TypeNode;
}

export function parseSchemaCoordinate(source: string | Source): SchemaCoordinateNode {
  return viewNativeNode(readNative(asSource(source), nativeCoordinate)) as SchemaCoordinateNode;
}

/** Token-driven entry points for consumers that extend the executable grammar or supply a lexer. */
export class Parser {
  protected _options: Omit<ParseOptions, 'lexer'>;
  protected _lexer: LexerInterface;
  protected _tokenCounter = 0;

  constructor(source: string | Source, { lexer, ...options }: ParseOptions = {}) {
    const input = lexer?.source ?? asSource(source);
    checkSourceLength(input, options);
    this._options = { ...options, noLocation: true };
    this._lexer = lexer ?? new Lexer(input);
    if (options.maxComments !== undefined) this._lexer._maxComments = options.maxComments;
  }

  get tokenCount(): number { return this._tokenCounter; }

  parseDocument(): DocumentNode {
    const definitions = this.many(TokenKind.SOF, () => this.parseDefinition(), TokenKind.EOF);
    return { kind: Kind.DOCUMENT, definitions, tokenCount: this.tokenCount };
  }

  parseDefinition(): DefinitionNode {
    const keyword = this.peekDescription() ? this._lexer.lookahead() : this._lexer.token;
    switch (keyword.kind === TokenKind.NAME ? keyword.value : keyword.kind) {
      case TokenKind.BRACE_L:
      case 'query':
      case 'mutation':
      case 'subscription':
        return this.parseOperationDefinition();
      case 'fragment':
        return this.parseFragmentDefinition();
      default:
        return this.readTypeSystemDefinition();
    }
  }

  parseOperationDefinition(): OperationDefinitionNode {
    if (this.peek(TokenKind.BRACE_L)) {
      return { kind: Kind.OPERATION_DEFINITION, operation: OperationTypeNode.QUERY, selectionSet: this.parseSelectionSet() };
    }
    const description = this.parseDescription();
    const operation = this.parseOperationType();
    const name = this.peek(TokenKind.NAME) ? this.parseName() : undefined;
    const variableDefinitions = this.parseVariableDefinitions();
    const directives = this.parseDirectives();
    return { kind: Kind.OPERATION_DEFINITION, description, operation, name, variableDefinitions, directives, selectionSet: this.parseSelectionSet() };
  }

  parseOperationType(): OperationTypeNode {
    const token = this.expectToken(TokenKind.NAME);
    switch (token.value) {
      case 'query':
      case 'mutation':
      case 'subscription':
        return token.value;
      default:
        throw this.unexpected(token);
    }
  }

  parseName(): NameNode {
    return { kind: Kind.NAME, value: this.expectToken(TokenKind.NAME).value };
  }

  parseVariableDefinitions(): VariableDefinitionNode[] | undefined {
    return this.optionalMany(TokenKind.PAREN_L, () => this.parseVariableDefinition(), TokenKind.PAREN_R);
  }

  parseVariableDefinition(): VariableDefinitionNode {
    const description = this.parseDescription();
    const variable = this.parseVariable();
    this.expectToken(TokenKind.COLON);
    const type = this.parseTypeReference();
    const defaultValue = this.expectOptionalToken(TokenKind.EQUALS) ? this.parseConstValueLiteral() : undefined;
    return { kind: Kind.VARIABLE_DEFINITION, description, variable, type, defaultValue, directives: this.parseConstDirectives() };
  }

  parseVariable(): VariableNode {
    this.expectToken(TokenKind.DOLLAR);
    return { kind: Kind.VARIABLE, name: this.parseName() };
  }

  parseSelectionSet(): SelectionSetNode {
    return { kind: Kind.SELECTION_SET, selections: this.any(TokenKind.BRACE_L, () => this.parseSelection(), TokenKind.BRACE_R) };
  }

  parseSelection(): SelectionNode {
    return this.peek(TokenKind.SPREAD) ? this.parseFragment() : this.parseField();
  }

  parseField(): FieldNode {
    const first = this.parseName();
    const alias = this.expectOptionalToken(TokenKind.COLON) ? first : undefined;
    const name = alias ? this.parseName() : first;
    const args = this.parseArguments();
    const directives = this.parseDirectives();
    const selectionSet = this.peek(TokenKind.BRACE_L) ? this.parseSelectionSet() : undefined;
    return { kind: Kind.FIELD, alias, name, arguments: args, directives, selectionSet };
  }

  parseArguments(isConst: true): ConstArgumentNode[] | undefined;
  parseArguments(isConst?: boolean): ArgumentNode[] | undefined;
  parseArguments(isConst = false): ArgumentNode[] | undefined {
    return this.optionalMany(TokenKind.PAREN_L, () => this.parseArgument(isConst), TokenKind.PAREN_R);
  }

  parseArgument(isConst: true): ConstArgumentNode;
  parseArgument(isConst?: boolean): ArgumentNode;
  parseArgument(isConst = false): ArgumentNode {
    const name = this.parseName();
    this.expectToken(TokenKind.COLON);
    return { kind: Kind.ARGUMENT, name, value: this.parseValueLiteral(isConst) };
  }

  parseConstArgument(): ConstArgumentNode { return this.parseArgument(true); }

  parseFragmentArguments(): FragmentArgumentNode[] | undefined {
    return this.optionalMany(TokenKind.PAREN_L, () => this.parseFragmentArgument(), TokenKind.PAREN_R);
  }

  parseFragmentArgument(): FragmentArgumentNode {
    return { ...this.parseArgument(), kind: Kind.FRAGMENT_ARGUMENT };
  }

  parseFragment(): FragmentSpreadNode | InlineFragmentNode {
    this.expectToken(TokenKind.SPREAD);
    const hasCondition = this.expectOptionalKeyword('on');
    if (!hasCondition && this.peek(TokenKind.NAME)) {
      const name = this.parseFragmentName();
      const args = this._options.experimentalFragmentArguments ? this.parseFragmentArguments() : undefined;
      return { kind: Kind.FRAGMENT_SPREAD, name, arguments: args, directives: this.parseDirectives() };
    }
    const typeCondition = hasCondition ? this.parseNamedType() : undefined;
    const directives = this.parseDirectives();
    return { kind: Kind.INLINE_FRAGMENT, typeCondition, directives, selectionSet: this.parseSelectionSet() };
  }

  parseFragmentDefinition(): FragmentDefinitionNode {
    const description = this.parseDescription();
    this.expectKeyword('fragment');
    const name = this.parseFragmentName();
    const variableDefinitions = this._options.experimentalFragmentArguments ? this.parseVariableDefinitions() : undefined;
    this.expectKeyword('on');
    const typeCondition = this.parseNamedType();
    const directives = this.parseDirectives();
    return { kind: Kind.FRAGMENT_DEFINITION, description, name, variableDefinitions, typeCondition, directives, selectionSet: this.parseSelectionSet() };
  }

  parseFragmentName(): NameNode {
    if (this.peekKeyword('on')) throw this.unexpected();
    return this.parseName();
  }

  parseValueLiteral(isConst: true): ConstValueNode;
  parseValueLiteral(isConst: boolean): ValueNode;
  parseValueLiteral(isConst: boolean): ValueNode {
    const { token } = this._lexer;
    switch (token.kind) {
      case TokenKind.DOLLAR:
        if (isConst) throw this.unexpected();
        return this.parseVariable();
      case TokenKind.INT:
      case TokenKind.FLOAT:
        this.advanceLexer();
        return { kind: token.kind === TokenKind.INT ? Kind.INT : Kind.FLOAT, value: token.value };
      case TokenKind.STRING:
      case TokenKind.BLOCK_STRING:
        return this.parseStringLiteral();
      case TokenKind.NAME:
        this.advanceLexer();
        switch (token.value) {
          case 'true':
          case 'false': return { kind: Kind.BOOLEAN, value: token.value === 'true' };
          case 'null': return { kind: Kind.NULL };
          default: return { kind: Kind.ENUM, value: token.value };
        }
      case TokenKind.BRACKET_L:
        return { kind: Kind.LIST, values: this.any(TokenKind.BRACKET_L, () => this.parseValueLiteral(isConst), TokenKind.BRACKET_R) };
      case TokenKind.BRACE_L:
        return {
          kind: Kind.OBJECT,
          fields: this.any(TokenKind.BRACE_L, () => {
            const name = this.parseName();
            this.expectToken(TokenKind.COLON);
            return { kind: Kind.OBJECT_FIELD, name, value: this.parseValueLiteral(isConst) };
          }, TokenKind.BRACE_R),
        };
      default:
        throw this.unexpected();
    }
  }

  parseConstValueLiteral(): ConstValueNode { return this.parseValueLiteral(true); }

  parseStringLiteral(): StringValueNode {
    const block = this.peek(TokenKind.BLOCK_STRING);
    const token = this.expectToken(block ? TokenKind.BLOCK_STRING : TokenKind.STRING);
    return { kind: Kind.STRING, value: token.value, block };
  }

  parseDirectives(isConst: true): ConstDirectiveNode[] | undefined;
  parseDirectives(isConst?: boolean): DirectiveNode[] | undefined;
  parseDirectives(isConst = false): DirectiveNode[] | undefined {
    if (!this.peek(TokenKind.AT)) return undefined;
    const directives = [];
    do {
      directives.push(this.parseDirective(isConst));
    } while (this.peek(TokenKind.AT));
    return directives;
  }

  parseConstDirectives(): ConstDirectiveNode[] | undefined { return this.parseDirectives(true); }

  parseDirective(isConst: true): ConstDirectiveNode;
  parseDirective(isConst: boolean): DirectiveNode;
  parseDirective(isConst: boolean): DirectiveNode {
    this.expectToken(TokenKind.AT);
    const name = this.parseName();
    return { kind: Kind.DIRECTIVE, name, arguments: this.parseArguments(isConst) };
  }

  parseNamedType(): NamedTypeNode { return { kind: Kind.NAMED_TYPE, name: this.parseName() }; }

  parseTypeReference(): TypeNode {
    let type: TypeNode;
    if (this.expectOptionalToken(TokenKind.BRACKET_L)) {
      type = { kind: Kind.LIST_TYPE, type: this.parseTypeReference() };
      this.expectToken(TokenKind.BRACKET_R);
    } else {
      type = this.parseNamedType();
    }
    return this.expectOptionalToken(TokenKind.BANG) ? { kind: Kind.NON_NULL_TYPE, type } : type;
  }

  peekDescription(): boolean { return this.peek(TokenKind.STRING) || this.peek(TokenKind.BLOCK_STRING); }

  parseDescription(): StringValueNode | undefined {
    return this.peekDescription() ? this.parseStringLiteral() : undefined;
  }

  node<T extends { loc?: Location | undefined }>(_startToken: Token, node: T): T { return node; }

  peek(kind: TokenKind): boolean { return this._lexer.token.kind === kind; }

  expectToken(kind: TokenKind): Token {
    const { token, source } = this._lexer;
    if (token.kind !== kind) throw languageSyntaxError(source, token.start, 'Expected ' + kind + ', found ' + token.kind + '.');
    this.advanceLexer();
    return token;
  }

  expectOptionalToken(kind: TokenKind): boolean {
    if (!this.peek(kind)) return false;
    this.advanceLexer();
    return true;
  }

  private peekKeyword(value: string): boolean {
    return this.peek(TokenKind.NAME) && this._lexer.token.value === value;
  }

  expectKeyword(value: string): void {
    if (!this.expectOptionalKeyword(value)) {
      const { token, source } = this._lexer;
      throw languageSyntaxError(source, token.start, 'Expected "' + value + '".');
    }
  }

  expectOptionalKeyword(value: string): boolean {
    if (!this.peekKeyword(value)) return false;
    this.advanceLexer();
    return true;
  }

  unexpected(atToken: Token | null = this._lexer.token) {
    const token = atToken ?? this._lexer.token;
    const value = token.value === undefined ? '' : ' ' + JSON.stringify(token.value);
    return languageSyntaxError(this._lexer.source, token.start, 'Unexpected ' + token.kind + value + '.');
  }

  any<T>(openKind: TokenKind, read: () => T, closeKind: TokenKind): T[] {
    this.expectToken(openKind);
    const values: T[] = [];
    while (!this.expectOptionalToken(closeKind)) values.push(read());
    return values;
  }

  optionalMany<T>(openKind: TokenKind, read: () => T, closeKind: TokenKind): T[] | undefined {
    return this.peek(openKind) ? this.many(openKind, read, closeKind) : undefined;
  }

  many<T>(openKind: TokenKind, read: () => T, closeKind: TokenKind): T[] {
    this.expectToken(openKind);
    const values: T[] = [];
    do {
      values.push(read());
    } while (!this.expectOptionalToken(closeKind));
    return values;
  }

  delimitedMany<T>(delimiter: TokenKind, read: () => T): T[] {
    this.expectOptionalToken(delimiter);
    const values: T[] = [];
    do {
      values.push(read());
    } while (this.expectOptionalToken(delimiter));
    return values;
  }

  advanceLexer(): void {
    const { kind, start } = this._lexer.advance();
    if (kind !== TokenKind.EOF && kind !== TokenKind.SOF && ++this._tokenCounter > maxTokens(this._options)) {
      throw languageSyntaxError(this._lexer.source, start, 'Document contains too many tokens.');
    }
  }

  private readTypeSystemDefinition(): DefinitionNode {
    // Find the production's extent in the lexer. Native SDL parsing owns its
    // grammar and validates the contents of each delimited body.
    const start = this._lexer.token.start;
    this.parseDescription();
    this.expectOptionalKeyword('extend');
    const keyword = this.expectToken(TokenKind.NAME);
    switch (keyword.value) {
      case 'directive':
        this.expectToken(TokenKind.AT);
        this.expectToken(TokenKind.NAME);
        this.skipBody(TokenKind.PAREN_L, TokenKind.PAREN_R);
        break;
      case 'schema':
        break;
      case 'scalar':
      case 'type':
      case 'interface':
      case 'union':
      case 'enum':
      case 'input':
        this.expectToken(TokenKind.NAME);
        break;
      default:
        throw this.unexpected(keyword);
    }
    if ((keyword.value === 'type' || keyword.value === 'interface') && this.expectOptionalKeyword('implements')) {
      this.delimitedMany(TokenKind.AMP, () => this.expectToken(TokenKind.NAME));
    }
    while (this.expectOptionalToken(TokenKind.AT)) {
      this.expectToken(TokenKind.NAME);
      this.skipBody(TokenKind.PAREN_L, TokenKind.PAREN_R);
    }
    switch (keyword.value) {
      case 'directive':
        this.expectOptionalKeyword('repeatable');
        if (this.expectOptionalKeyword('on')) this.delimitedMany(TokenKind.PIPE, () => this.expectToken(TokenKind.NAME));
        break;
      case 'union':
        if (this.expectOptionalToken(TokenKind.EQUALS)) this.delimitedMany(TokenKind.PIPE, () => this.expectToken(TokenKind.NAME));
        break;
      case 'schema':
      case 'type':
      case 'interface':
      case 'enum':
      case 'input':
        this.skipBody(TokenKind.BRACE_L, TokenKind.BRACE_R);
        break;
    }
    const document = readNative(this._lexer.source, nativeDocument, start, this._lexer.lastToken.end);
    return viewNativeNode(document.definitions[0]) as DefinitionNode;
  }

  private skipBody(open: TokenKind, close: TokenKind): void {
    if (!this.expectOptionalToken(open)) return;
    let depth = 1;
    while (depth) {
      if (this.peek(TokenKind.EOF)) throw this.unexpected();
      if (this.peek(open)) depth++;
      if (this.peek(close)) depth--;
      this.advanceLexer();
    }
  }
}
