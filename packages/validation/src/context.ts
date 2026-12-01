// @ref LLP 0008#design-notes
import {
  Kind, type Argument, type ConstValue, type Document, type ExecutableDefinition,
  type Fragment, type InputValueDefinition, type Node, type TypeRef, type TypeSystemDefinition, type Value,
} from '@gqqql/ast';
import {
  createSchemaPointer, inputType, type Directive, type Field,
  isCompositeType, unwrapType, type OutputType, type Schema, type SchemaPointer,
} from '@gqqql/schema';
import { Next, type Visitor } from '@gqqql/visitor';

export interface InputPosition {
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
  readonly coordinate?: string;
  readonly oneOf?: boolean;
}

interface Frame {
  node: Node;
  parentType?: OutputType;
  field?: Field;
  directive?: Directive;
  input?: InputPosition;
  owner?: string;
}

export interface RuleContext {
  readonly schema: Schema;
  readonly document: Document<ExecutableDefinition | TypeSystemDefinition>;
  readonly executableDocument: Document;
  readonly fragments: ReadonlyMap<string, Fragment>;
  readonly definition: ExecutableDefinition | undefined;
  readonly definitionChild: Node | undefined;
  readonly fragmentArguments: boolean;
  readonly frame: Readonly<Frame>;
  readonly parent: Readonly<Frame> | undefined;
  /** @internal */
  readonly checkScalarLiteral?: (name: string, literal: Value) => void;
  report(message: string, coordinate?: string): void;
}

export type ValidationRule = (context: RuleContext) => Visitor;

type RuleHook = NonNullable<Visitor['enter']>;
type BuiltInVisitor = { [K in keyof Visitor]: (...args: Parameters<RuleHook>) => typeof Next };
export type BuiltInValidationRule = (context: RuleContext) => BuiltInVisitor;

export function namedArgument(args: ReadonlyMap<string, InputValueDefinition>, argument: Argument, owner: string | undefined) {
  const input = args.get(argument.name);
  return input === undefined ? undefined : {
    type: input.type,
    defaultValue: input.defaultValue,
    coordinate: owner === undefined ? undefined : owner + '(' + input.name + ':)',
  };
}

export function reportUnknownField(name: string, parent: OutputType | undefined, report: RuleContext['report']): void {
  if (parent) report('Field ' + name + ' is not defined on ' + parent.name + '.', parent.name);
}

export function reportLeafShape(
  node: Extract<Node, { kind: typeof Kind.Field }>, composite: boolean,
  owner: string | undefined, report: RuleContext['report'],
): void {
  report(composite ? 'Field ' + node.name + ' requires a selection set.' :
    'Leaf field ' + node.name + ' must not have a selection set.', owner);
}

export function createContext(
  schema: Schema, document: RuleContext['document'], report: RuleContext['report'], fragmentArguments: boolean,
  checkFields: boolean, checkScalarLiteral?: RuleContext['checkScalarLiteral'],
) {
  const fragments = new Map<string, Fragment>();
  let mixed = false;
  let operations = 0;
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment) {
      if (!fragments.has(definition.name)) fragments.set(definition.name, definition);
    } else if (definition.kind === Kind.Operation) {
      operations++;
    } else {
      mixed = true;
    }
  }
  const executableDocument: Document = mixed ? {
    kind: Kind.Document,
    definitions: document.definitions.filter(item => item.kind === Kind.Operation || item.kind === Kind.Fragment),
  } : document as Document;

  const frames: Frame[] = [];
  let definition: ExecutableDefinition | undefined;
  let pointer: SchemaPointer | undefined;

  const context: RuleContext = {
    schema,
    document,
    executableDocument,
    fragments,
    fragmentArguments,
    get definition() { return definition; },
    get definitionChild() { return frames[2]?.node; },
    get frame() { return frames[frames.length - 1]; },
    get parent() { return frames[frames.length - 2]; },
    checkScalarLiteral,
    report,
  };

  function argumentInput(node: Argument, parent: Frame | undefined): InputPosition | undefined {
    if (parent?.field) return namedArgument(parent.field.argumentMap, node, parent.owner);
    if (parent?.directive) return namedArgument(parent.directive.argumentMap, node, parent.owner);
    return undefined;
  }

  function objectFieldInput(node: Extract<Node, { kind: typeof Kind.ObjectField }>, parent: Frame | undefined): InputPosition | undefined {
    const position = parent?.input;
    if (!position) return;
    const type = inputType(schema, singletonType(position.type));
    if (type?.kind !== Kind.InputObjectType) return;
    const field = type.fieldMap.get(node.name);
    if (field) return {
      type: field.type, defaultValue: field.defaultValue, coordinate: type.name + '.' + field.name,
      oneOf: type.isOneOf,
    };
  }

  const findArgumentInput = fragmentArguments
    ? (node: Argument, parent: Frame | undefined) => {
      if (parent?.node.kind !== Kind.FragmentSpread) return argumentInput(node, parent);
      const variable = fragments.get(parent.node.name)?.variables.find(item => item.name === node.name);
      if (variable && inputType(schema, variable.type)) {
        return { type: variable.type, defaultValue: variable.defaultValue };
      }
    }
    : argumentInput;

  const enter: Required<Pick<Visitor, 'enter'>> = {
    enter(node) {
      const previous = frames[frames.length - 1];
      const frame: Frame = { node, parentType: pointer?.current };
      switch (node.kind) {
        case Kind.Operation:
          definition = node;
          pointer = createSchemaPointer(schema, node.operation);
          break;
        case Kind.Fragment:
          definition = node;
          pointer = createSchemaPointer(schema, { typeCondition: node.typeCondition });
          break;
        case Kind.InlineFragment:
          pointer?.selectCondition(node.typeCondition);
          break;
        case Kind.Field: {
          const field = frame.field = pointer?.selectField(node.name);
          if (field && !field.name.startsWith('__') && frame.parentType) {
            frame.owner = frame.parentType.name + '.' + field.name;
          }
          if (checkFields) {
            if (field) {
              const type = pointer?.current ?? schema.types.get(unwrapType(field.type));
              if (type && isCompositeType(type) !== (node.selectionSet !== null)) {
                reportLeafShape(node, isCompositeType(type), frame.owner, report);
              }
            } else {
              reportUnknownField(node.name, frame.parentType, report);
            }
          }
          break;
        }
        case Kind.Directive:
          frame.directive = schema.directives.get(node.name);
          if (frame.directive) frame.owner = '@' + frame.directive.name;
          break;
        case Kind.Argument:
          frame.input = findArgumentInput(node, previous);
          break;
        case Kind.VariableDefinition:
          frame.input = { type: node.type, defaultValue: null };
          break;
        case Kind.ObjectField:
          frame.input = objectFieldInput(node, previous);
          break;
        default:
          if (previous?.node.kind === Kind.List && previous.input) {
            const type = nullable(previous.input.type);
            if (type.kind === Kind.ListType) frame.input = {
              type: type.type, defaultValue: null, coordinate: previous.input.coordinate,
            };
          } else if (previous?.node.kind === Kind.Argument || previous?.node.kind === Kind.ObjectField ||
              (previous?.node.kind === Kind.VariableDefinition && previous.node.defaultValue === node)) {
            frame.input = previous.input;
          }
      }
      frames.push(frame);
      return Next;
    },
  };
  const leave: Required<Pick<Visitor, 'leave'>> = {
    leave(node) {
      if (node.kind === Kind.Field || node.kind === Kind.InlineFragment) pointer?.leave();
      if (node.kind === Kind.Fragment || node.kind === Kind.Operation) {
        definition = undefined;
        pointer = undefined;
      }
      frames.pop();
      return Next;
    },
  };
  return { context, enter, leave, operations };
}

export function nullable(type: TypeRef): Exclude<TypeRef, { kind: typeof Kind.NonNullType }> {
  return type.kind === Kind.NonNullType ? type.type : type;
}

export function singletonType(type: TypeRef): TypeRef {
  while (true) {
    const inner = nullable(type);
    if (inner.kind !== Kind.ListType) return type;
    type = inner.type;
  }
}
