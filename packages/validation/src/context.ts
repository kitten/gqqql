// @ref LLP 0008#design-notes
import {
  EMPTY, Kind, type Argument, type ConstValue, type Document, type ExecutableDefinition,
  type Fragment, type InputValueDefinition, type Node, type TypeRef, type TypeSystemDefinition, type Value,
} from '@gqqql/ast';
import {
  createSchemaPointer, inputType, type Directive, type InputType,
  isCompositeType, unwrapType, type OutputType, type Schema, type SchemaPointer,
} from '@gqqql/schema/internal';
import { Next, type Visitor } from '@gqqql/visitor';
import { Admission, admitVariableType, createAdmissionPointer, pendingAdmissionChecks, type AdmissionFrame, type AdmissionPointer } from './admission';
import type { ValidationOptions } from './validate';

export interface InputPosition {
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
  readonly coordinate?: string;
  readonly oneOf?: boolean;
}

export interface Frame extends AdmissionFrame {
  node: Node;
  directive?: Directive;
  input?: InputPosition;
  owner?: string;
  /** @internal */
  item?: number;
  /** @internal */
  objectType?: InputType;
  /** @internal */
  supplied?: Map<string, Value>;
  /** @internal */
  duplicates?: string[];
  /** @internal */
  missing?: readonly string[];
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
  readonly maxErrors?: number;
  /** @internal */
  readonly loneAnonymousViolation?: boolean;
  /** @internal */
  readonly multipleNamedOperations?: boolean;
  /** @internal */
  readonly checkScalarLiteral?: (name: string, literal: Value) => void;
  /** @internal */
  readonly compareFields?: () => void;
  /** @internal */
  readonly flattenFields?: (work: number) => void;
  /** @internal */
  readonly mergeComparisonLimit?: number;
  /** @internal */
  readonly incrementalLabelLimit?: number;
  /** @internal */
  merging?: true | ReturnType<typeof import('./merge').createMerging>;
  report(message: string, coordinate?: string): void;
}

export type ValidationRule = (context: RuleContext) => Visitor;

export { configured, on, onDocumentEnd, type BuiltInRule } from './rules';

class Position implements InputPosition {
  readonly type: TypeRef;
  readonly defaultValue: ConstValue | null;
  readonly #object?: string;
  readonly #field?: Frame['field'];
  readonly #parent?: OutputType;
  readonly #directive?: Directive;
  readonly #name: string;
  constructor(input: InputValueDefinition, owner: Frame | string, readonly oneOf?: boolean) {
    this.type = input.type;
    this.defaultValue = input.defaultValue;
    // NOTE(@kitten): Variable diagnostics outlive the argument's parent frame.
    if (typeof owner === 'string') this.#object = owner;
    else {
      this.#field = owner.field;
      this.#parent = owner.parentType;
      this.#directive = owner.directive;
    }
    this.#name = input.name;
  }
  get coordinate() {
    if (this.#object !== undefined) return this.#object + '.' + this.#name;
    const owner = ownerCoordinate(this.#field, this.#parent, this.#directive);
    if (owner !== undefined) return owner + '(' + this.#name + ':)';
  }
}

class ListItem implements InputPosition {
  readonly defaultValue = null;
  readonly #parent: InputPosition;
  constructor(readonly type: TypeRef, parent: InputPosition) {
    this.#parent = parent instanceof ListItem ? parent.#parent : parent;
  }
  get coordinate() { return this.#parent.coordinate; }
}

type Supplied = readonly Pick<Argument, 'name' | 'value'>[];

function supplied(frame: Frame, items: Supplied) {
  if (frame.supplied) return frame.supplied;
  const values = frame.supplied = new Map<string, Value>();
  for (const { name, value } of items) {
    if (values.has(name)) (frame.duplicates ??= []).push(name);
    else values.set(name, value);
  }
  return values;
}

export function findSupplied(frame: Frame, items: Supplied, name: string) {
  if (items.length > 8) return supplied(frame, items).get(name);
  for (let i = 0; i < items.length; i++) if (items[i].name === name) return items[i].value;
}

export function duplicateSupplied(frame: Frame, items: Supplied) {
  if (items.length > 8) supplied(frame, items);
  else if (!frame.duplicates) {
    for (let i = 1; i < items.length; i++) {
      const name = items[i].name;
      for (let j = 0; j < i; j++) {
        if (items[j].name === name) {
          (frame.duplicates ??= []).push(name);
          break;
        }
      }
    }
  }
  return frame.duplicates ?? EMPTY;
}

export function frameOwner(frame: Readonly<Frame> | undefined): string | undefined {
  if (!frame) return;
  return frame.owner ?? ownerCoordinate(frame.field, frame.parentType, frame.directive);
}

function ownerCoordinate(field?: Frame['field'], parentType?: OutputType, directive?: Directive) {
  if (field && parentType && !field.name.startsWith('__')) return parentType.name + '.' + field.name;
  if (directive) return '@' + directive.name;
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

class AdmittedWalk extends Admission {
  context!: RuleContext;
  enter!: Required<Pick<Visitor, 'enter'>>;
  leave!: Required<Pick<Visitor, 'leave'>>;
  operations = 0;
  readonly admission: Admission = this;
}

let noFragments: ReadonlyMap<string, Fragment> | undefined;

export function createContext(
  schema: Schema, document: RuleContext['document'], report: RuleContext['report'], fragmentArguments: boolean,
  checkFields: boolean, checkScalarLiteral?: RuleContext['checkScalarLiteral'], options?: ValidationOptions,
  external = !checkFields, maxErrors = Infinity, frames: Frame[] = [],
) {
  const admissionPolicy = options?.admission;
  const limits = checkFields ? options?.documentLimits : undefined;
  const variableListLimit = limits?.maxVariableListDepth ?? Infinity;
  let fragmentIndex = external ? new Map<string, Fragment>() : undefined;
  let mixed = false;
  let operations = 0;
  let anonymous = 0;
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment) {
      const fragments = fragmentIndex ??= new Map();
      if (!fragments.has(definition.name)) fragments.set(definition.name, definition);
    } else if (definition.kind === Kind.Operation) {
      operations++;
      if (definition.name === null) anonymous++;
    } else {
      mixed = true;
    }
  }
  const fragments = fragmentIndex ?? (noFragments ??= new Map<string, Fragment>());
  const executableDocument: Document = mixed ? {
    kind: Kind.Document,
    definitions: document.definitions.filter(item => item.kind === Kind.Operation || item.kind === Kind.Fragment),
  } : document as Document;

  const checks = checkFields && admissionPolicy && pendingAdmissionChecks(executableDocument, admissionPolicy);
  const admission = admissionPolicy && checks ? new AdmittedWalk(fragments, admissionPolicy, checks) : undefined;
  let definition: ExecutableDefinition | undefined;
  let pointer: SchemaPointer | undefined;

  const context: RuleContext = {
    schema,
    document,
    executableDocument,
    fragments,
    fragmentArguments,
    maxErrors,
    loneAnonymousViolation: operations > 1 && anonymous > 0,
    multipleNamedOperations: operations - anonymous > 1,
    get definition() { return definition; },
    get definitionChild() { return frames[2]?.node; },
    get frame() { return frames[frames.length - 1]; },
    get parent() { return frames[frames.length - 2]; },
    checkScalarLiteral,
    compareFields: options?.compareFields,
    flattenFields: options?.flattenFields,
    mergeComparisonLimit: admissionPolicy?.limits.maxFieldMergeComparisons,
    incrementalLabelLimit: limits?.maxIncrementalLabelCodeUnits,
    report,
  };

  function argumentInput(node: Argument, parent: Frame | undefined): InputPosition | undefined {
    const input = (parent?.field ?? parent?.directive)?.argumentMap.get(node.name);
    if (input) return new Position(input, parent!);
  }

  function objectFieldInput(node: Extract<Node, { kind: typeof Kind.ObjectField }>, parent: Frame | undefined): InputPosition | undefined {
    const type = parent?.objectType;
    if (type?.kind !== Kind.InputObjectType) return;
    const field = type.fieldMap.get(node.name);
    if (field) return new Position(field, type.name, type.isOneOf);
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

  const pool: Frame[] | undefined = external ? undefined : [];
  const enter: Required<Pick<Visitor, 'enter'>> = {
    enter(node) {
      const previous = frames.length ? frames[frames.length - 1] : undefined;
      const parentType = pointer?.current;
      let frame = pool?.pop();
      if (frame) {
        frame.node = node;
        frame.parentType = parentType;
        frame.field = frame.directive = frame.input = frame.objectType = undefined;
        frame.item = frame.supplied = frame.duplicates = frame.missing = undefined;
        if (admission) {
          frame.admissionDepth = frame.admissionLists = frame.admissionRepeats = 0;
          frame.admissionIntrospection = false;
          frame.admissionParent = undefined;
        }
      } else if (external) {
        frame = { node, parentType };
      } else {
        frame = {
          node, parentType, field: undefined, directive: undefined, input: undefined, objectType: undefined,
          item: undefined, supplied: undefined, duplicates: undefined, missing: undefined,
          admissionDepth: 0, admissionLists: 0, admissionRepeats: 0,
          admissionIntrospection: false, admissionParent: undefined,
        };
      }
      switch (node.kind) {
        case Kind.Operation:
          admission?.start(node);
          definition = node;
          pointer = admission && admissionPolicy ? createAdmissionPointer(schema, admissionPolicy, node.operation) : createSchemaPointer(schema, node.operation);
          break;
        case Kind.Fragment:
          admission?.start(node);
          definition = node;
          pointer = admission && admissionPolicy
            ? createAdmissionPointer(schema, admissionPolicy, { typeCondition: node.typeCondition })
            : createSchemaPointer(schema, { typeCondition: node.typeCondition });
          break;
        case Kind.FragmentSpread:
          admission?.selection(node);
          break;
        case Kind.InlineFragment:
          admission?.selection(node);
          pointer?.selectCondition(node.typeCondition);
          break;
        case Kind.Field: {
          const field = frame.field = pointer?.selectField(node.name);
          if (external) {
            const owner = frameOwner(frame);
            if (owner !== undefined) frame.owner = owner;
          }
          admission?.field(node, frame, (pointer as AdmissionPointer | undefined)?.selected);
          if (checkFields) {
            if (field) {
              const type = pointer?.current ?? schema.types.get(unwrapType(field.type));
              if (type && isCompositeType(type) !== (node.selectionSet !== null)) {
                reportLeafShape(node, isCompositeType(type), frameOwner(frame), report);
              }
            } else {
              reportUnknownField(node.name, frame.parentType, report);
            }
          }
          break;
        }
        case Kind.Directive:
          frame.directive = schema.directives.get(node.name);
          if (external && frame.directive) frame.owner = '@' + frame.directive.name;
          break;
        case Kind.Argument:
          frame.input = findArgumentInput(node, previous);
          break;
        case Kind.VariableDefinition:
          if (variableListLimit !== Infinity) admitVariableType(node.type, variableListLimit);
          if (node.directives.length) admission?.countDirectives(node.directives.length);
          frame.input = { type: node.type, defaultValue: null };
          break;
        case Kind.ObjectField:
          frame.input = objectFieldInput(node, previous);
          break;
        default:
          if (previous?.node.kind === Kind.List && previous.input) {
            if (checkScalarLiteral) previous.item = (previous.item ?? -1) + 1;
            const type = nullable(previous.input.type);
            if (type.kind === Kind.ListType) frame.input = new ListItem(type.type, previous.input);
          } else if (previous?.node.kind === Kind.Argument || previous?.node.kind === Kind.ObjectField ||
              (previous?.node.kind === Kind.VariableDefinition && previous.node.defaultValue === node)) {
            frame.input = previous.input;
          }
          if (node.kind === Kind.Object && frame.input) frame.objectType = inputType(schema, frame.input.type);
      }
      frames.push(frame);
      return Next;
    },
  };
  const leave: Required<Pick<Visitor, 'leave'>> = {
    leave(node) {
      if (node.kind === Kind.Field && node.selectionSet) admission?.leaveField(frames[frames.length - 1]);
      if (node.kind === Kind.Field || node.kind === Kind.InlineFragment) pointer?.leave();
      if (node.kind === Kind.Fragment || node.kind === Kind.Operation) {
        definition = undefined;
        pointer = undefined;
      }
      const frame = frames.pop()!;
      pool?.push(frame);
      return Next;
    },
  };
  if (admission) {
    admission.context = context;
    admission.enter = enter;
    admission.leave = leave;
    admission.operations = operations;
    return admission;
  }
  return { context, enter, leave, operations, admission: undefined };
}

export function nullable(type: TypeRef): Exclude<TypeRef, { kind: typeof Kind.NonNullType }> {
  return type.kind === Kind.NonNullType ? type.type : type;
}
