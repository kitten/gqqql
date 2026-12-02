import {
  EMPTY, Kind, type Argument, type Directive, type Document, type ExecutableDefinition,
  type Fragment, type Operation, type OperationKind, type Selection, type SelectionSet,
  type StringValue, type VariableDefinition,
} from '@gqqql/ast';
import { atEnd, eatDelimiter, expect, expectDelimiter, fail, isNameStart, name, peek, position, spread } from './lexer';

const enum Punctuator {
  At = 64,
  Colon = 58,
  Dot = 46,
  LeftBrace = 123,
  LeftParen = 40,
  RightBrace = 125,
}

export function fragmentGrammar({ readArguments, readDescription, readDirectives, readVariables }: {
  readonly readArguments: (constant: boolean) => readonly Argument[];
  readonly readDescription: () => StringValue | null;
  readonly readDirectives: (constant: boolean) => readonly Directive[];
  readonly readVariables: () => readonly VariableDefinition[];
}) {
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
    const startName = position();
    const fragment = name();
    if (fragment === 'on') fail('a fragment name other than "on"', startName);
    const variables = readVariables();
    const condition = position();
    if (name() !== 'on') fail('"on"', condition);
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
    if (isNameStart(peek())) {
      const target = name();
      if (target !== 'on') {
        return {
          kind: Kind.FragmentSpread,
          name: target,
          arguments: readArguments(false),
          directives: readDirectives(false),
        };
      }
      typeCondition = name();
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
    const selections = [readSelection()];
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

  function readDocument(): Document {
    const definitions: ExecutableDefinition[] = [];
    do {
      definitions.push(readDefinition());
    } while (!atEnd());
    return { kind: Kind.Document, definitions };
  }

  return { readDocument, readExecutableDefinition, readShorthandOperation };
}
