// @ref LLP 0007#sdl-parsing
import { maxParserNesting, namedValue, sharedArray } from '@gqqql/ast/internal';
import {
  EMPTY,
  Kind,
  type EnumValueDefinition,
  type FieldDefinition,
  type InputValueDefinition,
  type RootOperation,
  type SchemaDocument,
  type StringValue,
  type TypeSystemDefinition,
} from '@gqqql/ast';
import {
  atEnd,
  consumePunctuator,
  eat,
  eatKeyword,
  expect,
  fail,
  finish,
  isNameStart,
  name,
  numericValue,
  peek,
  position,
  start,
  stringValue,
} from './lexer';
import type { Argument, ConstValue, Directive, TypeRef } from '@gqqql/ast';

const enum Punctuator {
  Bang = 33,
  Quote = 34,
  Dollar = 36,
  Ampersand = 38,
  LeftParen = 40,
  RightParen = 41,
  Colon = 58,
  Equals = 61,
  At = 64,
  LeftBracket = 91,
  RightBracket = 93,
  LeftBrace = 123,
  Pipe = 124,
  RightBrace = 125,
}

const directiveLocations = new Set([
  'QUERY',
  'MUTATION',
  'SUBSCRIPTION',
  'FIELD',
  'FRAGMENT_DEFINITION',
  'FRAGMENT_SPREAD',
  'INLINE_FRAGMENT',
  'VARIABLE_DEFINITION',
  'SCHEMA',
  'SCALAR',
  'OBJECT',
  'FIELD_DEFINITION',
  'ARGUMENT_DEFINITION',
  'INTERFACE',
  'UNION',
  'ENUM',
  'ENUM_VALUE',
  'INPUT_OBJECT',
  'INPUT_FIELD_DEFINITION',
  'DIRECTIVE_DEFINITION',
]);

function readConstValue(depth = 0): ConstValue {
  const code = peek();
  if (
    depth >= maxParserNesting &&
    (code === Punctuator.LeftBracket || code === Punctuator.LeftBrace)
  ) {
    fail('a value within the syntax nesting limit');
  }
  switch (code) {
    case Punctuator.Dollar:
      return fail('a constant value');
    case Punctuator.Quote:
      return stringValue();
    case Punctuator.LeftBracket: {
      consumePunctuator();
      if (eat(Punctuator.RightBracket)) return { kind: Kind.List, items: EMPTY };
      const items: ConstValue[] = [];
      do {
        items.push(readConstValue(depth + 1));
      } while (!eat(Punctuator.RightBracket));
      return { kind: Kind.List, items };
    }
    case Punctuator.LeftBrace: {
      consumePunctuator();
      if (eat(Punctuator.RightBrace)) return { kind: Kind.Object, fields: EMPTY };
      const fields = [];
      do {
        const field = name();
        expect(Punctuator.Colon);
        fields.push({
          kind: Kind.ObjectField,
          name: field,
          value: readConstValue(depth + 1),
        } as const);
      } while (!eat(Punctuator.RightBrace));
      return { kind: Kind.Object, fields };
    }
  }

  if (code === 45 || (code >= 48 && code <= 57)) return numericValue();
  if (!isNameStart(code)) fail('an input value');
  return namedValue(name());
}

function readType(): TypeRef {
  let lists = 0;
  while (eat(Punctuator.LeftBracket)) lists++;
  let type: TypeRef = { kind: Kind.NamedType, name: name() };
  if (eat(Punctuator.Bang)) type = { kind: Kind.NonNullType, type };
  while (lists-- > 0) {
    expect(Punctuator.RightBracket);
    type = { kind: Kind.ListType, type };
    if (eat(Punctuator.Bang)) type = { kind: Kind.NonNullType, type };
  }

  return type;
}

function readArguments(): readonly Argument<ConstValue>[] {
  if (!eat(Punctuator.LeftParen)) return EMPTY;
  const args: Argument<ConstValue>[] = [];
  do {
    const argument = name();
    expect(Punctuator.Colon);
    args.push({ kind: Kind.Argument, name: argument, value: readConstValue() });
  } while (!eat(Punctuator.RightParen));
  return args;
}

function readDirectives(): readonly Directive<ConstValue>[] {
  if (!eat(Punctuator.At)) return EMPTY;
  const directives: Directive<ConstValue>[] = [];
  do {
    directives.push({ kind: Kind.Directive, name: name(), arguments: readArguments() });
  } while (eat(Punctuator.At));
  return directives;
}

function readDescription(): StringValue | null {
  return peek() === Punctuator.Quote ? stringValue() : null;
}

function readInputValueDefinition(): InputValueDefinition {
  const description = readDescription();
  const field = name();
  expect(Punctuator.Colon);
  const type = readType();
  const defaultValue = eat(Punctuator.Equals) ? readConstValue() : null;
  return {
    kind: Kind.InputValueDefinition,
    name: field,
    description,
    type,
    defaultValue,
    directives: readDirectives(),
  };
}

function readInputs(open: Punctuator, close: Punctuator): readonly InputValueDefinition[] {
  if (!eat(open)) return EMPTY;
  const inputs: InputValueDefinition[] = [];
  do {
    inputs.push(readInputValueDefinition());
  } while (!eat(close));
  return inputs;
}

function readFields(): readonly FieldDefinition[] {
  if (!eat(Punctuator.LeftBrace)) return EMPTY;
  const items: FieldDefinition[] = [];
  do {
    items.push(readFieldDefinition());
  } while (!eat(Punctuator.RightBrace));
  return items;
}

function readFieldDefinition(): FieldDefinition {
  const description = readDescription();
  const field = name();
  const args = readInputs(Punctuator.LeftParen, Punctuator.RightParen);
  expect(Punctuator.Colon);
  return {
    kind: Kind.FieldDefinition,
    name: field,
    description,
    arguments: args,
    type: readType(),
    directives: readDirectives(),
  };
}

function readEnumValues(): readonly EnumValueDefinition[] {
  if (!eat(Punctuator.LeftBrace)) return EMPTY;
  const items: EnumValueDefinition[] = [];
  do {
    items.push(readEnumValueDefinition());
  } while (!eat(Punctuator.RightBrace));
  return items;
}

function readEnumValueDefinition(): EnumValueDefinition {
  const description = readDescription();
  const offset = position();
  const value = name();
  if (value === 'true' || value === 'false' || value === 'null') {
    fail('an enum value other than "true", "false" or "null"', offset);
  }
  return { kind: Kind.EnumValueDefinition, name: value, description, directives: readDirectives() };
}

function readRootOperations(): readonly RootOperation[] {
  if (!eat(Punctuator.LeftBrace)) return EMPTY;
  const items: RootOperation[] = [];
  do {
    items.push(readRootOperation());
  } while (!eat(Punctuator.RightBrace));
  return items;
}

function readRootOperation(): RootOperation {
  const offset = position();
  const operation = name();
  if (operation !== 'query' && operation !== 'mutation' && operation !== 'subscription') {
    return fail('a root operation type', offset);
  }
  expect(Punctuator.Colon);
  return { kind: Kind.RootOperation, operation, type: name() };
}

function readNames(separator: Punctuator): string[] {
  eat(separator);
  const names: string[] = [];
  do {
    names.push(name());
  } while (eat(separator));
  return names;
}

function readDirectiveLocation(): string {
  const offset = position();
  const location = name();
  if (!directiveLocations.has(location)) fail('a directive location', offset);
  return location;
}

function readSchemaDefinition(
  keyword: string,
  description: StringValue | null,
  offset: number,
  allowExtension: boolean,
): TypeSystemDefinition {
  const extension = keyword === 'extend';
  if (extension) {
    if (!allowExtension || description !== null) fail('a type system definition', offset);
    offset = position();
    keyword = name();
  }

  switch (keyword) {
    case 'schema': {
      const directives = readDirectives();
      const operations = readRootOperations();
      if (!operations.length && (!extension || !directives.length)) {
        fail(extension ? 'schema directives or root operation types' : 'root operation types');
      }
      return { kind: Kind.Schema, description, extension, directives, operations };
    }
    case 'scalar': {
      const type = name();
      const directives = readDirectives();
      if (extension && !directives.length) fail('scalar directives');
      return { kind: Kind.ScalarType, name: type, description, extension, directives };
    }
    case 'type':
    case 'interface': {
      const type = name();
      const interfaces = eatKeyword('implements') ? readNames(Punctuator.Ampersand) : EMPTY;
      const directives = readDirectives();
      const fields = readFields();
      if (extension && !interfaces.length && !directives.length && !fields.length) {
        fail('implemented interfaces, directives or fields');
      }
      const kind = keyword === 'type' ? Kind.ObjectType : Kind.InterfaceType;
      return { kind, name: type, description, extension, interfaces, directives, fields };
    }
    case 'union': {
      const type = name();
      const directives = readDirectives();
      const members = eat(Punctuator.Equals) ? readNames(Punctuator.Pipe) : EMPTY;
      if (extension && !directives.length && !members.length) fail('union directives or members');
      return { kind: Kind.UnionType, name: type, description, extension, directives, members };
    }
    case 'enum': {
      const type = name();
      const directives = readDirectives();
      const values = readEnumValues();
      if (extension && !directives.length && !values.length) fail('enum directives or values');
      return { kind: Kind.EnumType, name: type, description, extension, directives, values };
    }
    case 'input': {
      const type = name();
      const directives = readDirectives();
      const fields = readInputs(Punctuator.LeftBrace, Punctuator.RightBrace);
      if (extension && !directives.length && !fields.length) {
        fail('input object directives or fields');
      }
      return { kind: Kind.InputObjectType, name: type, description, extension, directives, fields };
    }
    case 'directive': {
      expect(Punctuator.At);
      const directive = name();
      if (extension) {
        const directives = readDirectives();
        if (!directives.length) fail('directives on the directive extension');
        return {
          kind: Kind.DirectiveDefinition,
          name: directive,
          description,
          extension,
          arguments: EMPTY,
          directives,
          repeatable: false,
          locations: EMPTY,
        };
      }

      const args = readInputs(Punctuator.LeftParen, Punctuator.RightParen);
      const directives = readDirectives();
      let onOffset = position();
      let on = name();
      const repeatable = on === 'repeatable';
      if (repeatable) {
        onOffset = position();
        on = name();
      }
      if (on !== 'on') fail('"on"', onOffset);
      eat(Punctuator.Pipe);
      const locations: string[] = [];
      do {
        locations.push(readDirectiveLocation());
      } while (eat(Punctuator.Pipe));

      return {
        kind: Kind.DirectiveDefinition,
        name: directive,
        description,
        extension,
        arguments: args,
        directives,
        repeatable,
        locations: sharedArray(locations),
      };
    }
    default:
      return fail(extension ? 'a type system extension' : 'a type system definition', offset);
  }
}

function readSchema(allowExtension: boolean): SchemaDocument {
  const definitions: TypeSystemDefinition[] = [];
  do {
    const description = readDescription();
    const offset = position();
    definitions.push(readSchemaDefinition(name(), description, offset, allowExtension));
  } while (!atEnd());
  return { kind: Kind.SchemaDocument, definitions };
}

function parseOne<T>(source: string, read: () => T): T {
  start(source);
  try {
    const result = read();
    if (!atEnd()) fail('the end of input');
    return result;
  } finally {
    finish();
  }
}

/** Parses an SDL document containing definitions only. */
export function parseSchema(source: string): SchemaDocument {
  return parseOne(source, () => readSchema(false));
}

/** Parses an SDL document that can mix extensions with new definitions. */
export function parseSchemaExtension(source: string): SchemaDocument {
  return parseOne(source, () => readSchema(true));
}

/** Parses a standalone SDL constant such as an argument default. */
export function parseConstValue(source: string): ConstValue {
  return parseOne(source, readConstValue);
}
