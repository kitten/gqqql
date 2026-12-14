import { ExecutableRoot, ParsedRoot } from '@gqqql/ast/internal';
import { parserAdmissionBounds } from './admission';
import {
  EMPTY, Kind,
  type Argument, type ConstValue, type Directive, type Document, type ExecutableDefinition,
  type Fragment, type Operation, type OperationKind, type SchemaCoordinate,
  type Selection, type SelectionSet, type StringValue, type TypeRef, type Value, type VariableDefinition,
} from '@gqqql/ast';
import {
  admissionBounds, atEnd, consumeDelimiter, consumePunctuator, eat, eatDelimiter, eatKeyword, expect, expectDelimiter, expectRaw, fail, finish, isNameStart, name, noteDirectiveGroup, numericValue, omitAdmissionBounds, peek, position,
  rawName, significantTokens, skipIgnored, spread, start, stringValue, take,
} from './lexer';
import type { ParserLimits, ScannerLimits } from './lexer';

export { ParserLimitError, type ParserLimits } from './lexer';

const enum Punctuator {
  Bang = 33,
  Quote = 34,
  Dollar = 36,
  LeftParen = 40,
  RightParen = 41,
  Dot = 46,
  Colon = 58,
  Equals = 61,
  At = 64,
  LeftBracket = 91,
  RightBracket = 93,
  LeftBrace = 123,
  RightBrace = 125,
}

const lowerF = 102;
const lowerO = 111;

function readDescription(): StringValue | null {
  return peek() === Punctuator.Quote ? stringValue() : null;
}

let proposalArguments = false;
let usedFragmentArguments = false;

function readValue(constant: true): ConstValue;
function readValue(constant: boolean): Value;
function readValue(constant: boolean): Value {
  const code = peek();
  switch (code) {
    case Punctuator.Dollar:
      if (constant) fail('a constant value');
      consumePunctuator();
      return { kind: Kind.Variable, name: name() };
    case Punctuator.Quote:
      return stringValue();
    case Punctuator.LeftBracket: {
      consumeDelimiter(1);
      if (eatDelimiter(Punctuator.RightBracket, -1)) return { kind: Kind.List, items: EMPTY };
      const items: Value[] = [];
      do {
        items.push(readValue(constant));
      } while (!eatDelimiter(Punctuator.RightBracket, -1));
      return { kind: Kind.List, items };
    }
    case Punctuator.LeftBrace: {
      consumeDelimiter(1);
      if (eatDelimiter(Punctuator.RightBrace, -1)) return { kind: Kind.Object, fields: EMPTY };
      const fields = [];
      do {
        const field = name();
        expect(Punctuator.Colon);
        fields.push({ kind: Kind.ObjectField, name: field, value: readValue(constant) } as const);
      } while (!eatDelimiter(Punctuator.RightBrace, -1));
      return { kind: Kind.Object, fields };
    }
  }

  if (code === 45 || (code >= 48 && code <= 57)) return numericValue();
  if (!isNameStart(code)) fail('an input value');
  const value = name();
  switch (value) {
    case 'true': return { kind: Kind.Boolean, value: true };
    case 'false': return { kind: Kind.Boolean, value: false };
    case 'null': return { kind: Kind.Null };
    default: return { kind: Kind.Enum, value };
  }
}

function readType(): TypeRef {
  let lists = 0;
  while (eatDelimiter(Punctuator.LeftBracket, 1)) lists++;
  let type: TypeRef = { kind: Kind.NamedType, name: name() };
  if (eat(Punctuator.Bang)) type = { kind: Kind.NonNullType, type };
  while (lists-- > 0) {
    expectDelimiter(Punctuator.RightBracket, -1);
    type = { kind: Kind.ListType, type };
    if (eat(Punctuator.Bang)) type = { kind: Kind.NonNullType, type };
  }
  return type;
}

function readArguments(constant: true): readonly Argument<ConstValue>[];
function readArguments(constant: boolean): readonly Argument[];
function readArguments(constant: boolean): readonly Argument[] {
  if (!eatDelimiter(Punctuator.LeftParen, 1)) return EMPTY;
  const args = [readArgument(constant)];
  while (!eatDelimiter(Punctuator.RightParen, -1)) args.push(readArgument(constant));
  return args;
}

function readArgument(constant: boolean): Argument {
  const argument = name();
  expect(Punctuator.Colon);
  return { kind: Kind.Argument, name: argument, value: readValue(constant) };
}

function readDirectives(constant: true): readonly Directive<ConstValue>[];
function readDirectives(constant: boolean): readonly Directive[];
function readDirectives(constant: boolean): readonly Directive[] {
  if (!eat(Punctuator.At)) return EMPTY;
  const directives: Directive[] = [];
  do {
    directives.push({ kind: Kind.Directive, name: name(), arguments: readArguments(constant) });
  } while (eat(Punctuator.At));
  noteDirectiveGroup(directives.length);
  return directives;
}

function readVariables(): readonly VariableDefinition[] {
  if (!eatDelimiter(Punctuator.LeftParen, 1)) return EMPTY;
  const variables: VariableDefinition[] = [];
  do {
    const description = readDescription();
    expect(Punctuator.Dollar);
    const variable = name();
    expect(Punctuator.Colon);
    const type = readType();
    const defaultValue = eat(Punctuator.Equals) ? readValue(true) : null;
    const directives = readDirectives(true);
    variables.push({ kind: Kind.VariableDefinition, name: variable, description, type, defaultValue, directives });
  } while (!eatDelimiter(Punctuator.RightParen, -1));
  return variables;
}

function readOperation(operation: OperationKind, description: StringValue | null): Operation {
  return {
    kind: Kind.Operation,
    operation,
    name: isNameStart(peek()) ? name() : null,
    description,
    variables: readVariables(),
    directives: readDirectives(false),
    selectionSet: readSelectionSet(),
  };
}

function readFragment(description: StringValue | null): Fragment {
  omitAdmissionBounds();
  const startName = position();
  const fragment = name();
  if (fragment === 'on') fail('a fragment name other than "on"', startName);
  const variables = proposalArguments ? readVariables() : EMPTY;
  if (variables.length) usedFragmentArguments = true;
  if (!eatKeyword('on')) {
    const condition = position();
    name();
    fail('"on"', condition);
  }
  return {
    kind: Kind.Fragment,
    name: fragment,
    description,
    variables,
    typeCondition: name(),
    directives: readDirectives(false),
    selectionSet: readSelectionSet(),
  };
}

function readShorthandOperation(): Operation {
  return {
    kind: Kind.Operation,
    operation: 'query',
    name: null,
    description: null,
    variables: EMPTY,
    directives: EMPTY,
    selectionSet: readSelectionSet(),
  };
}

function readDefinition(): ExecutableDefinition {
  if (peek() === Punctuator.LeftBrace) return readShorthandOperation();
  const description = readDescription();
  if (peek() === lowerF && eatKeyword('fragment')) return readFragment(description);
  const startKeyword = position();
  return readExecutableDefinition(name(), description, startKeyword);
}

function readExecutableDefinition(keyword: string, description: StringValue | null, startKeyword: number): ExecutableDefinition {
  switch (keyword) {
    case 'query':
    case 'mutation':
    case 'subscription':
      return readOperation(keyword, description);
    case 'fragment':
      return readFragment(description);
    default:
      return fail('an executable definition', startKeyword);
  }
}

function readSpread(): Selection {
  spread();
  let typeCondition = null;
  const code = peek();
  if (code === lowerO && eatKeyword('on')) {
    typeCondition = name();
  } else if (isNameStart(code)) {
    const fragment = name();
    const args = proposalArguments ? readArguments(false) : EMPTY;
    if (args.length) usedFragmentArguments = true;
    return {
      kind: Kind.FragmentSpread,
      name: fragment,
      arguments: args,
      directives: readDirectives(false),
    };
  }
  return {
    kind: Kind.InlineFragment,
    typeCondition,
    directives: readDirectives(false),
    selectionSet: readSelectionSet(),
  };
}

function readSelectionSet(): SelectionSet {
  expectDelimiter(Punctuator.LeftBrace, 1);
  return readSelections();
}

function readSelections(): SelectionSet {
  if (eatDelimiter(Punctuator.RightBrace, -1)) return { kind: Kind.SelectionSet, selections: EMPTY };
  const first = readSelection();
  if (eatDelimiter(Punctuator.RightBrace, -1)) return { kind: Kind.SelectionSet, selections: [first] };
  const selections = [first, readSelection()];
  while (!eatDelimiter(Punctuator.RightBrace, -1)) selections.push(readSelection());
  return { kind: Kind.SelectionSet, selections };
}

function readSelection(): Selection {
  if (peek() === Punctuator.Dot) return readSpread();
  let field = name();
  let alias = null;
  let code = peek();
  if (code === Punctuator.Colon) {
    expect(Punctuator.Colon);
    alias = field;
    field = name();
    code = peek();
  }
  let args: readonly Argument[] = EMPTY;
  if (code === Punctuator.LeftParen) {
    args = readArguments(false);
    code = peek();
  }
  let directives: readonly Directive[] = EMPTY;
  if (code === Punctuator.At) {
    directives = readDirectives(false);
    code = peek();
  }
  return {
    kind: Kind.Field,
    name: field,
    alias,
    arguments: args,
    directives,
    selectionSet: code === Punctuator.LeftBrace ? readSelectionSet() : null,
  };
}

function readCoordinateArgument(): string {
  const argument = rawName();
  expectRaw(Punctuator.Colon);
  expectRaw(Punctuator.RightParen);
  return argument;
}

function readCoordinate(): SchemaCoordinate {
  if (take(Punctuator.At)) {
    const directive = rawName();
    return take(Punctuator.LeftParen)
      ? { kind: Kind.DirectiveArgumentCoordinate, name: directive, argument: readCoordinateArgument() }
      : { kind: Kind.DirectiveCoordinate, name: directive };
  }

  const type = rawName();
  if (!take(Punctuator.Dot)) return { kind: Kind.TypeCoordinate, name: type };
  const member = rawName();
  return take(Punctuator.LeftParen)
    ? { kind: Kind.ArgumentCoordinate, type, member, argument: readCoordinateArgument() }
    : { kind: Kind.MemberCoordinate, type, member };
}

function parseOne<T>(source: string, read: () => T, ignored = true, limits?: ScannerLimits, trackBounds = false): T {
  start(source, limits, trackBounds);
  try {
    if (ignored) skipIgnored();
    const value = read();
    if (!atEnd()) fail('the end of input');
    return value;
  } finally {
    finish();
  }
}

function readDefinitions(): ExecutableDefinition[] {
  const definitions: ExecutableDefinition[] = [];
  do {
    definitions.push(readDefinition());
  } while (!atEnd());
  return definitions;
}

function readDocument(): Document {
  return new ParsedRoot(readDefinitions(), usedFragmentArguments);
}

function readInputValue(): Value {
  return readValue(false);
}

function readConstValue(): ConstValue {
  return readValue(true);
}


function readExecutableRoot(): Document {
  return new ExecutableRoot(readDefinitions(), usedFragmentArguments);
}

export function parse(source: string): Document {
  return parseOne(source, readExecutableRoot);
}

/** @internal */
export function parseWithFragmentArguments(source: string): Document {
  return parseProposed(source, readDocument);
}


function readDocumentWithBounds(): Document {
  const document: Document & { [parserAdmissionBounds]?: number } = readDocument();
  if (!usedFragmentArguments) document[parserAdmissionBounds] = admissionBounds();
  return document;
}

/** @internal */
export function parseBounded(source: string, limits: ParserLimits, fragmentArguments: boolean, trackBounds = false): Document {
  const bounds = trackBounds && limits.maxTokens !== Infinity && limits.maxSyntaxNesting !== Infinity;
  const read = bounds ? readDocumentWithBounds : readDocument;
  return fragmentArguments
    ? parseProposed(source, read, limits, bounds)
    : parseOne(source, read, true, limits, bounds);
}

function parseProposed<T>(source: string, read: () => T, limits?: ScannerLimits, trackBounds = false): T {
  proposalArguments = true;
  try {
    return parseOne(source, read, true, limits, trackBounds);
  } finally {
    proposalArguments = false;
    usedFragmentArguments = false;
  }
}

function readCountedDocument() {
  return { document: readExecutableRoot(), tokenCount: significantTokens() };
}

function tokenLimits(maxTokens: number, maxComments?: number): ScannerLimits {
  return { maxTokens, maxComments, maxSourceCodeUnits: Infinity, maxSyntaxNesting: Infinity };
}

/** @internal */
export function parseCounted(source: string, fragmentArguments: boolean, maxTokens: number, maxComments?: number) {
  // NOTE(@kitten): A finite ceiling enables counting even when only comments are limited.
  const limits = tokenLimits(Math.min(maxTokens, source.length), maxComments);
  return fragmentArguments
    ? parseProposed(source, readCountedDocument, limits)
    : parseOne(source, readCountedDocument, true, limits);
}

/** @internal */
export function parseStandalone(source: string, mode: 'value' | 'const' | 'type', maxTokens: number, maxComments?: number): Value | TypeRef {
  const limits = maxTokens === Infinity && maxComments === undefined ? undefined : tokenLimits(maxTokens, maxComments);
  const read = mode === 'value' ? readInputValue : mode === 'const' ? readConstValue : readType;
  return parseOne<Value | TypeRef>(source, read, true, limits);
}

export function parseValue(source: string): Value {
  return parseOne(source, readInputValue);
}

export function parseConstValue(source: string): ConstValue {
  return parseOne(source, readConstValue);
}

export function parseType(source: string): TypeRef {
  return parseOne(source, readType);
}

export function parseSchemaCoordinate(source: string): SchemaCoordinate {
  return parseOne(source, readCoordinate, false);
}
