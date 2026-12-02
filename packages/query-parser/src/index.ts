import {
  EMPTY, Kind,
  type Argument, type ConstValue, type Directive, type Document, type ExecutableDefinition,
  type Fragment, type Operation, type OperationKind, type SchemaCoordinate,
  type Selection, type SelectionSet, type StringValue, type TypeRef, type TypeSystemDefinition, type Value, type VariableDefinition,
} from '@gqqql/ast';
import { isSyntaxError, type SourceLocation } from '@gqqql/errors';
import { fragmentGrammar } from './fragment-grammar';
import {
  admissionBounds, atEnd, consumeDelimiter, consumePunctuator, eat, eatDelimiter, eatKeyword, expect, expectDelimiter, expectRaw, fail, finish, isNameStart, name, noteDirectiveGroup, numericValue, omitAdmissionBounds, peek, position,
  rawName, skipIgnored, spread, start, stringValue, take,
} from './lexer';
import type { ParserLimits } from './lexer';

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

let readValue = readValueUntracked;

function readValueUntracked(constant: true): ConstValue;
function readValueUntracked(constant: boolean): Value;
function readValueUntracked(constant: boolean): Value {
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
  const variables = EMPTY;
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
    return {
      kind: Kind.FragmentSpread,
      name: name(),
      arguments: EMPTY,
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

function parseOne<T>(source: string, read: () => T, ignored = true, limits?: ParserLimits, trackBounds = false): T {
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
  return { kind: Kind.Document, definitions: readDefinitions() };
}

function readInputValue(): Value {
  return readValue(false);
}

function readConstValue(): ConstValue {
  return readValue(true);
}

const executableRoot = Symbol.for('gqqql.ast.executableRoot');
const ExecutableRoot = (Kind as typeof Kind & {
  readonly [executableRoot]: new (definitions: readonly ExecutableDefinition[]) => Document;
})[executableRoot];

function readExecutableRoot(): Document {
  return new ExecutableRoot(readDefinitions());
}

export function parse(source: string): Document {
  return parseOne(source, readExecutableRoot);
}

/** @internal */
export function parseWithFragmentArguments(source: string): Document {
  return parseProposed(source, readDocument, proposalGrammar.readDocument);
}

const parserAdmissionBounds = Symbol.for('gqqql.parser.admissionBounds');

function readDocumentWithBounds(): Document {
  const definitions = readDefinitions();
  const document = { kind: Kind.Document, definitions, [parserAdmissionBounds]: admissionBounds() } as const;
  return document;
}

/** @internal */
export function parseBounded(source: string, limits: ParserLimits, fragmentArguments: boolean, trackBounds = false): Document {
  const bounds = trackBounds && limits.maxTokens !== Infinity && limits.maxSyntaxNesting !== Infinity;
  const read = bounds ? readDocumentWithBounds : readDocument;
  return fragmentArguments
    ? parseProposed(source, read, proposalGrammar.readDocument, limits, bounds)
    : parseOne(source, read, true, limits, bounds);
}

/** @internal */
export function literalLocations(
  source: string, document: Document<ExecutableDefinition | TypeSystemDefinition>, fragmentArguments = false,
): (literal: Value) => SourceLocation | undefined {
  const span = literalSpans(source, document, fragmentArguments);
  return literal => {
    const range = span(literal);
    if (!range) return;
    const [offset] = range;
    let line = 1;
    let lineStart = 0;
    const newline = /\r\n|\r|\n/g;
    for (let match = newline.exec(source); match && match.index < offset; match = newline.exec(source)) {
      line++;
      lineStart = newline.lastIndex;
    }
    return { line, column: offset - lineStart + 1 };
  };
}

type LiteralSpan = readonly [start: number, next: number];

/** @internal */
export function literalSpans(
  source: string, document: Document<ExecutableDefinition | TypeSystemDefinition>, fragmentArguments: boolean,
): (literal: Value) => LiteralSpan | undefined {
  let spans: WeakMap<object, LiteralSpan> | undefined;
  return literal => (spans ??= replayOffsets(source, document, fragmentArguments)).get(literal);
}

function replayOffsets(source: string, document: object, fragmentArguments: boolean): WeakMap<object, LiteralSpan> {
  const replayed = new WeakMap<object, LiteralSpan>();
  const offsets = new WeakMap<object, LiteralSpan>();
  function tracked(constant: true): ConstValue;
  function tracked(constant: boolean): Value;
  function tracked(constant: boolean): Value {
    const offset = position();
    const value = readValueUntracked(constant);
    replayed.set(value, [offset, position()]);
    return value;
  }
  let replay: Document;
  readValue = tracked;
  try {
    replay = fragmentArguments ? parseWithFragmentArguments(source) : parse(source);
  } catch (cause) {
    if (isSyntaxError(cause)) return offsets;
    throw cause;
  } finally {
    readValue = readValueUntracked;
  }

  function pair(original: unknown, copy: unknown): boolean {
    if (original === copy) return true;
    if (!original || typeof original !== 'object' || !copy || typeof copy !== 'object') return false;
    const left = original as Record<string, unknown>;
    const right = copy as Record<string, unknown>;
    const keys = Object.keys(right);
    for (const key of keys) {
      if (!pair(left[key], right[key])) return false;
    }
    const offset = replayed.get(copy);
    if (offset !== undefined) offsets.set(original, offset);
    return true;
  }
  return pair(document, replay) ? offsets : new WeakMap();
}

const proposalGrammar = fragmentGrammar({ readArguments, readDescription, readDirectives, readVariables });

function parseProposed<T>(source: string, read: () => T, readExperimental: () => T, limits?: ParserLimits, trackBounds = false): T {
  try {
    return parseOne(source, read, true, limits, trackBounds);
  } catch (cause) {
    if (!isSyntaxError(cause) || source.charCodeAt(cause.offset) !== Punctuator.LeftParen) throw cause;
    return parseOne(source, readExperimental, true, limits);
  }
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

// @ref LLP 0006#design-notes
/** @internal */
export const schemaGrammar = {
  parse<T>(source: string, read: () => T): T {
    return parseOne(source, read);
  },
  parseWithFragmentArguments: parseProposed,
  proposalGrammar,
  atEnd, consumePunctuator, eat, expect, fail, name, peek, position,
  readDescription, readConstValue, readDirectives, readType,
  readExecutableDefinition, readShorthandOperation,
};
