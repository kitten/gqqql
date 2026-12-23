// @ref LLP 0011#shapes-at-the-boundary-decided
import { Kind as NativeKind } from '@gqqql/ast';
import { isCompositeType as isNativeCompositeType } from '@gqqql/schema';
import {
  specifiedRules as nativeRules,
  type ValidationRule as NativeRule,
} from '@gqqql/validation';
import { inputPlan, type InputPlan } from '@gqqql/values/internal';
import {
  configured,
  groupBuiltInRules,
  on,
  reportUnknownField,
  validate as validateNative,
  type validate as NativeValidation,
} from '@gqqql/validation/internal';
import { incrementalDeliveryRule } from './validation-incremental';
import { compatibilitySchema } from './feature-schema';
import { GraphQLError, fromErrorRecord } from './error';
import {
  visit,
  toNativeDocument,
  type ASTNode,
  type ASTVisitor,
  type DocumentNode,
  type FragmentDefinitionNode,
  type FragmentSpreadNode,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type VariableDefinitionNode,
  type VariableNode,
} from './language/index';
import { composite, getVisitFn, parallel } from './language/visitor';
import { visitFragmentSpreads } from './language/spreads';
import {
  parsedDocument,
  validationPasses,
  viewNativeNode,
  type ValidationPasses,
} from './language/conversion';
import {
  GraphQLEnumType,
  GraphQLInputObjectType,
  GraphQLList,
  getNamedType,
  getNullableType,
  isInputType,
  isOutputType,
  isCompositeType,
  type GraphQLArgument,
  type GraphQLCompositeType,
  type GraphQLDirective,
  type GraphQLEnumValue,
  type GraphQLField,
  type GraphQLInputType,
  type GraphQLOutputType,
  type GraphQLType,
} from './schema/types';
import { scalarHooks } from './schema/scalar-hooks';
import { toNativeSchema, type GraphQLSchema } from './schema/schema';
import { typeFromAST } from './value';

/** A fragment definition with its variable declarations indexed by name. */
export interface FragmentSignature {
  readonly definition: FragmentDefinitionNode;
  readonly variableDefinitions: Map<string, VariableDefinitionNode>;
}

interface Frame {
  readonly output?: GraphQLOutputType;
  readonly parent?: GraphQLCompositeType;
  readonly input?: GraphQLInputType;
  readonly parentInput?: GraphQLInputType;
  readonly field?: GraphQLField<any, any>;
  readonly directive?: GraphQLDirective;
  readonly argument?: GraphQLArgument;
  readonly enumValue?: GraphQLEnumValue;
  readonly defaultValue?: unknown;
  readonly fragment?: FragmentSignature;
  readonly fragmentArgument?: VariableDefinitionNode;
}

/** Tracks the types and schema elements in scope during document traversal. */
export class TypeInfo {
  private readonly frames: Frame[];
  constructor(
    private readonly schema: GraphQLSchema,
    initialType?: GraphQLType | null,
    private readonly fragments?: ((name: string) => FragmentSignature | null | undefined) | null,
  ) {
    this.frames = [
      {
        output: isOutputType(initialType) ? initialType : undefined,
        input: isInputType(initialType) ? initialType : undefined,
      },
    ];
  }

  private get current(): Frame {
    return this.frames[this.frames.length - 1];
  }
  get [Symbol.toStringTag]() {
    return 'TypeInfo';
  }
  getType() {
    return this.current.output;
  }
  getParentType() {
    return this.current.parent;
  }
  getInputType() {
    return this.current.input;
  }
  getParentInputType() {
    return this.current.parentInput;
  }
  getFieldDef() {
    return this.current.field;
  }
  getDirective() {
    return this.current.directive;
  }
  getArgument() {
    return this.current.argument;
  }
  getDefaultValue() {
    return this.current.defaultValue;
  }
  getEnumValue() {
    return this.current.enumValue;
  }
  getFragmentSignature() {
    return this.current.fragment;
  }
  getFragmentSignatureByName() {
    return this.fragments ?? (() => undefined);
  }
  getFragmentArgument() {
    return this.current.fragmentArgument;
  }

  enter(node: ASTNode): void {
    let frame = this.current;
    switch (node.kind) {
      case 'OperationDefinition':
        frame = {
          output:
            (node.operation === 'query'
              ? this.schema.getQueryType()
              : node.operation === 'mutation'
                ? this.schema.getMutationType()
                : this.schema.getSubscriptionType()) ?? undefined,
        };
        break;
      case 'SelectionSet': {
        const output = getNamedType(frame.output);
        frame = { ...frame, parent: isCompositeType(output) ? output : undefined };
        break;
      }
      case 'FragmentDefinition':
      case 'InlineFragment': {
        const type = node.typeCondition
          ? typeFromAST(this.schema, node.typeCondition)
          : frame.output;
        frame = { ...frame, output: isOutputType(type) ? type : undefined };
        break;
      }
      case 'FragmentSpread':
        frame = { ...frame, fragment: this.fragments?.(node.name.value) ?? undefined };
        break;
      case 'Field': {
        const name = node.name.value;
        const parent = frame.parent;
        const field = parent && this.schema.getField(parent, name);
        frame = { ...frame, field, output: field?.type };
        break;
      }
      case 'Directive':
        frame = { ...frame, directive: this.schema.getDirective(node.name.value) ?? undefined };
        break;
      case 'Argument': {
        const args = (frame.directive ?? frame.field)?.args;
        const argument = args?.find(arg => arg.name === node.name.value);
        frame = {
          ...frame,
          argument,
          input: argument?.type,
          parentInput: frame.input,
          defaultValue: argument?.defaultValue,
        };
        break;
      }
      case 'FragmentArgument': {
        const fragmentArgument = frame.fragment?.variableDefinitions.get(node.name.value);
        const type = fragmentArgument ? typeFromAST(this.schema, fragmentArgument.type) : undefined;
        frame = {
          ...frame,
          fragmentArgument,
          parentInput: frame.input,
          input: isInputType(type) ? type : undefined,
        };
        break;
      }
      case 'VariableDefinition': {
        const type = typeFromAST(this.schema, node.type);
        frame = { ...frame, input: isInputType(type) ? type : undefined };
        break;
      }
      case 'ListValue': {
        const list = getNullableType(frame.input);
        const item = list instanceof GraphQLList ? list.ofType : list;
        frame = {
          ...frame,
          input: isInputType(item) ? item : undefined,
          parentInput: frame.input,
          defaultValue: undefined,
        };
        break;
      }
      case 'ObjectField': {
        const object = getNamedType(frame.input);
        const field =
          object instanceof GraphQLInputObjectType
            ? object.getFields()[node.name.value]
            : undefined;
        frame = {
          ...frame,
          input: field?.type,
          parentInput: frame.input,
          defaultValue: field?.defaultValue,
        };
        break;
      }
      case 'EnumValue': {
        const type = getNamedType(frame.input);
        frame = {
          ...frame,
          enumValue: type instanceof GraphQLEnumType ? type.getValue(node.value) : undefined,
        };
        break;
      }
    }
    this.frames.push(frame);
  }

  leave(_node: ASTNode): void {
    if (this.frames.length > 1) this.frames.pop();
  }
}

/** Wraps a visitor to update type information as it enters and leaves nodes. */
export function visitWithTypeInfo(typeInfo: TypeInfo, visitor: ASTVisitor): ASTVisitor {
  return {
    [composite]: visitor[composite],
    enter(node, key, parent, path, ancestors) {
      typeInfo.enter(node);
      const update = getVisitFn(visitor, node.kind, false)?.call(
        visitor,
        node,
        key,
        parent,
        path,
        ancestors,
      );
      if (update !== undefined) {
        typeInfo.leave(node);
        if (update && typeof update === 'object' && 'kind' in update) {
          typeInfo.enter(update as ASTNode);
        }
      }
      return update;
    },
    leave(node, key, parent, path, ancestors) {
      try {
        return getVisitFn(visitor, node.kind, true)?.call(
          visitor,
          node,
          key,
          parent,
          path,
          ancestors,
        );
      } finally {
        typeInfo.leave(node);
      }
    },
  };
}

/** The error limit and compatibility options for document validation. */
export interface ValidationOptions {
  readonly maxErrors?: number;
  readonly hideSuggestions?: boolean | null;
  readonly allowEmptySelectionSets?: boolean;
  /** @internal */
  readonly [inputPlan]?: InputPlan;
}

interface VariableUsage {
  readonly node: VariableNode;
  readonly type?: GraphQLInputType;
  readonly parentType?: GraphQLInputType;
  readonly defaultValue?: unknown;
  readonly fragmentVariableDefinition?: VariableDefinitionNode;
}

type NodeWithSelectionSet = OperationDefinitionNode | FragmentDefinitionNode;

/** Schema, document, type information and error reporting shared by validation visitors. */
export class ValidationContext {
  private readonly signatures = new Map<string, FragmentSignature>();
  private readonly variableUsages = new WeakMap<NodeWithSelectionSet, readonly VariableUsage[]>();
  readonly hideSuggestions: boolean;
  readonly allowEmptySelectionSets: boolean;

  constructor(
    private readonly schema: GraphQLSchema,
    private readonly document: DocumentNode,
    private readonly info: TypeInfo,
    private readonly onError: (error: GraphQLError) => void,
    options?: ValidationOptions | boolean | null,
  ) {
    this.hideSuggestions =
      typeof options === 'boolean' ? options : (options?.hideSuggestions ?? true);
    this.allowEmptySelectionSets =
      typeof options === 'object' && options?.allowEmptySelectionSets === true;
    for (const node of document.definitions) {
      if (node.kind !== 'FragmentDefinition' || this.signatures.has(node.name.value)) continue;
      this.signatures.set(node.name.value, {
        definition: node,
        variableDefinitions: new Map(
          (node.variableDefinitions ?? []).map(def => [def.variable.name.value, def]),
        ),
      });
    }
  }

  get [Symbol.toStringTag]() {
    return 'ValidationContext';
  }
  getSchema() {
    return this.schema;
  }
  getDocument() {
    return this.document;
  }
  reportError(error: GraphQLError): void {
    this.onError(error);
  }
  getType() {
    return this.info.getType();
  }
  getParentType() {
    return this.info.getParentType();
  }
  getInputType() {
    return this.info.getInputType();
  }
  getParentInputType() {
    return this.info.getParentInputType();
  }
  getFieldDef() {
    return this.info.getFieldDef();
  }
  getDirective() {
    return this.info.getDirective();
  }
  getArgument() {
    return this.info.getArgument();
  }
  getEnumValue() {
    return this.info.getEnumValue();
  }
  getFragment(name: string) {
    return this.signatures.get(name)?.definition;
  }
  getFragmentSignature() {
    return this.info.getFragmentSignature();
  }
  getFragmentSignatureByName() {
    return (name: string) => this.signatures.get(name);
  }

  getFragmentSpreads(set: SelectionSetNode): readonly FragmentSpreadNode[] {
    const spreads: FragmentSpreadNode[] = [];
    visitFragmentSpreads(set, spread => {
      spreads.push(spread);
    });
    return spreads;
  }

  getRecursivelyReferencedFragments(
    operation: OperationDefinitionNode,
  ): readonly FragmentDefinitionNode[] {
    return this.getRecursivelyReferencedFragmentsForOperations([operation]);
  }

  getRecursivelyReferencedFragmentsForOperations(
    operations: readonly OperationDefinitionNode[],
  ): readonly FragmentDefinitionNode[] {
    const seen = new Set<string>();
    const found: FragmentDefinitionNode[] = [];
    const queue: NodeWithSelectionSet[] = [...operations];
    for (let cursor = 0; cursor < queue.length; cursor++) {
      for (const spread of this.getFragmentSpreads(queue[cursor].selectionSet)) {
        const name = spread.name.value;
        if (seen.has(name)) continue;
        seen.add(name);
        const fragment = this.getFragment(name);
        if (fragment) {
          found.push(fragment);
          queue.push(fragment);
        }
      }
    }
    return found;
  }

  getVariableUsages(node: NodeWithSelectionSet): readonly VariableUsage[] {
    const previous = this.variableUsages.get(node);
    if (previous) return previous;

    const usages: VariableUsage[] = [];
    const info = new TypeInfo(this.schema, undefined, this.getFragmentSignatureByName());
    visit(
      node,
      visitWithTypeInfo(info, {
        VariableDefinition: () => false,
        Variable(variable) {
          usages.push({
            node: variable,
            type: info.getInputType(),
            parentType: info.getParentInputType(),
            defaultValue: info.getDefaultValue(),
          });
        },
      }),
    );
    this.variableUsages.set(node, usages);
    return usages;
  }

  getRecursiveVariableUsages(operation: OperationDefinitionNode): readonly VariableUsage[] {
    return [operation, ...this.getRecursivelyReferencedFragments(operation)].flatMap(node =>
      this.getVariableUsages(node),
    );
  }
}

/** A function that creates a document visitor from a validation context. */
export type ValidationRule = (context: ValidationContext) => ASTVisitor;

const aborted = Symbol('validation aborted');

function isAbort(cause: unknown): cause is GraphQLError {
  return cause instanceof GraphQLError && aborted in cause;
}

// @ref LLP 0011#field-merge-budget
function onMergeLimit(): never {
  throw Object.defineProperty(new GraphQLError('Validation aborted.'), aborted, { value: true });
}

// @ref LLP 0011#dispatch-for-specified-validation-rules
const documentLimits = { maxDiagnosticCodeUnits: Infinity };
const adapters = new Map<ValidationRule, NativeRule>();
function rule(name: string, implementation: NativeRule): ValidationRule {
  const wrapper: ValidationRule = context => ({
    [composite]: true,
    Document: {
      leave() {
        const issues = runRules(context.getSchema(), context.getDocument(), [wrapper], Infinity);
        for (const issue of issues) context.reportError(issue);
      },
    },
  });
  Object.defineProperty(wrapper, 'name', { value: name });
  adapters.set(wrapper, implementation);
  return wrapper;
}

/** Reports non-executable definitions in a request document. */
export const ExecutableDefinitionsRule = rule(
  'ExecutableDefinitionsRule',
  nativeRules.executableDefinitions,
);
/** Checks that the schema has a root type for each operation kind used. */
export const KnownOperationTypesRule = rule(
  'KnownOperationTypesRule',
  nativeRules.operationTypeExistence,
);
/** Reports duplicate operation names in a document. */
export const UniqueOperationNamesRule = rule(
  'UniqueOperationNamesRule',
  nativeRules.operationNameUniqueness,
);
/** Reports anonymous operations that share a document with other operations. */
export const LoneAnonymousOperationRule = rule(
  'LoneAnonymousOperationRule',
  nativeRules.loneAnonymousOperation,
);
/** Checks that a subscription selects one non-introspection root field. */
export const SingleFieldSubscriptionsRule = rule(
  'SingleFieldSubscriptionsRule',
  nativeRules.singleRootField,
);
/** Checks field selections against the enclosing type. */
export const FieldsOnCorrectTypeRule = rule(
  'FieldsOnCorrectTypeRule',
  configured(
    on([NativeKind.Field], context => node => {
      const { field, parentType } = context.frame;
      if (!field && isNativeCompositeType(parentType)) {
        reportUnknownField(node.name, parentType, context.report);
      }
    }),
  ),
);
/** Checks that fields sharing a response name can be merged. */
export const OverlappingFieldsCanBeMergedRule = rule(
  'OverlappingFieldsCanBeMergedRule',
  nativeRules.fieldSelectionMerging,
);
/** Checks for missing selections on composite fields and extra selections on leaf fields. */
export const ScalarLeafsRule = rule('ScalarLeafsRule', nativeRules.leafFieldSelections);
/** Checks argument names against the field or directive definition. */
export const KnownArgumentNamesRule = rule('KnownArgumentNamesRule', nativeRules.argumentNames);
/** Reports duplicate arguments on a field or directive. */
export const UniqueArgumentNamesRule = rule(
  'UniqueArgumentNamesRule',
  nativeRules.argumentUniqueness,
);
/** Reports missing required arguments on fields and directives. */
export const ProvidedRequiredArgumentsRule = rule(
  'ProvidedRequiredArgumentsRule',
  nativeRules.requiredArguments,
);
/** Reports duplicate fragment names. */
export const UniqueFragmentNamesRule = rule(
  'UniqueFragmentNamesRule',
  nativeRules.fragmentNameUniqueness,
);
/** Reports unknown types in fragment type conditions. */
export const KnownTypeNamesRule = rule(
  'KnownTypeNamesRule',
  nativeRules.fragmentSpreadTypeExistence,
);
/** Checks that fragment type conditions refer to composite types. */
export const FragmentsOnCompositeTypesRule = rule(
  'FragmentsOnCompositeTypesRule',
  nativeRules.fragmentsOnCompositeTypes,
);
/** Finds fragments unreachable from any operation. */
export const NoUnusedFragmentsRule = rule('NoUnusedFragmentsRule', nativeRules.fragmentsMustBeUsed);
/** Reports fragment spreads with no matching definition. */
export const KnownFragmentNamesRule = rule(
  'KnownFragmentNamesRule',
  nativeRules.fragmentSpreadTargetDefined,
);
/** Detects cycles among fragment spreads. */
export const NoFragmentCyclesRule = rule(
  'NoFragmentCyclesRule',
  nativeRules.fragmentSpreadsMustNotFormCycles,
);
/** Checks whether the fragment and its parent selection can match the same object. */
export const PossibleFragmentSpreadsRule = rule(
  'PossibleFragmentSpreadsRule',
  nativeRules.fragmentSpreadIsPossible,
);
/** Reports duplicate fields in input object literals. */
export const UniqueInputFieldNamesRule = rule(
  'UniqueInputFieldNamesRule',
  nativeRules.inputObjectFieldUniqueness,
);
const valueChecks = groupBuiltInRules([
  nativeRules.valuesOfCorrectType,
  nativeRules.inputObjectFieldNames,
  nativeRules.inputObjectRequiredFields,
]);
/** Checks input literals against their expected types, including input object fields. */
export const ValuesOfCorrectTypeRule = rule('ValuesOfCorrectTypeRule', valueChecks);
/** Checks directive names and the locations where they appear. */
export const KnownDirectivesRule = rule(
  'KnownDirectivesRule',
  groupBuiltInRules([nativeRules.directivesAreDefined, nativeRules.directivesAreInValidLocations]),
);
/** Reports repeated uses of a non-repeatable directive at one location. */
export const UniqueDirectivesPerLocationRule = rule(
  'UniqueDirectivesPerLocationRule',
  nativeRules.directivesAreUniquePerLocation,
);
/** Reports duplicate variable declarations in the same scope. */
export const UniqueVariableNamesRule = rule(
  'UniqueVariableNamesRule',
  nativeRules.variableUniqueness,
);
/** Checks that variable declarations use input types. */
export const VariablesAreInputTypesRule = rule(
  'VariablesAreInputTypesRule',
  nativeRules.variablesAreInputTypes,
);
/** Reports variable references without a matching declaration. */
export const NoUndefinedVariablesRule = rule(
  'NoUndefinedVariablesRule',
  nativeRules.allVariableUsesDefined,
);
/** Reports variables declared but unused. */
export const NoUnusedVariablesRule = rule('NoUnusedVariablesRule', nativeRules.allVariablesUsed);
/** Checks that variable types are compatible with their input positions. */
export const VariablesInAllowedPositionRule = rule(
  'VariablesInAllowedPositionRule',
  nativeRules.allVariableUsagesAreAllowed,
);

rule('IncrementalDeliveryRule', incrementalDeliveryRule);

/** Detects excessive nesting of list fields in introspection queries. */
export function MaxIntrospectionDepthRule(context: ValidationContext): ASTVisitor {
  const admitted = new Map<string, number>();
  return {
    Field(root) {
      if (root.name.value !== '__schema' && root.name.value !== '__type') return;
      const reached = new Map<string, number>();
      const pending: { node: ASTNode; depth: number }[] = [{ node: root, depth: 0 }];
      while (pending.length) {
        let { node, depth } = pending.pop()!;
        if (node.kind === 'FragmentSpread') {
          const name = node.name.value;
          if (Math.max(reached.get(name) ?? -1, admitted.get(name) ?? -1) >= depth) continue;
          reached.set(name, depth);
          const target = context.getFragment(name);
          if (!target) continue;
          node = target;
        } else if (node.kind === 'Field') {
          switch (node.name.value) {
            case 'fields':
            case 'interfaces':
            case 'possibleTypes':
            case 'inputFields':
              if (++depth >= 3) {
                const parent = context.getParentType();
                context.reportError(
                  new GraphQLError('Maximum introspection depth exceeded', {
                    nodes: root,
                    extensions: parent && { coordinate: parent.name + '.' + root.name.value },
                  }),
                );
                return false;
              }
          }
        }
        if ('selectionSet' in node && node.selectionSet) {
          for (const child of node.selectionSet.selections) pending.push({ node: child, depth });
        }
      }

      for (const [name, depth] of reached) {
        if ((admitted.get(name) ?? -1) < depth) admitted.set(name, depth);
      }
    },
  };
}

/** The default set of executable document validation rules. */
export const specifiedRules: readonly ValidationRule[] = Object.freeze([
  ...adapters.keys(),
  MaxIntrospectionDepthRule,
]);

// @ref LLP 0011#dispatch-for-specified-validation-rules
const specifiedAdapters = Array.from(adapters.values());
const groupedSpecifiedRules = [groupBuiltInRules(specifiedAdapters)];

/** Reports selections of the `__schema` and `__type` introspection fields. */
export const NoSchemaIntrospectionCustomRule: ValidationRule = context => ({
  Field(node) {
    if (node.name.value === '__schema' || node.name.value === '__type') {
      context.reportError(new GraphQLError('GraphQL introspection is disabled.', { nodes: node }));
    }
  },
});

function validationLimitError(): GraphQLError {
  return new GraphQLError('Too many validation errors, error limit reached. Validation aborted.');
}

/** Checks a document against a schema and returns the validation errors. */
export function validate(
  schema: GraphQLSchema,
  documentAST: DocumentNode,
  rules: readonly ValidationRule[] = specifiedRules,
  options?: ValidationOptions,
): readonly GraphQLError[] {
  const max = options?.maxErrors ?? 100;
  if (max !== Infinity && (!Number.isSafeInteger(max) || max < 0)) {
    throw new RangeError('maxErrors must be a non-negative integer.');
  }

  if (!rules.length) return [];

  const mode =
    (options?.hideSuggestions === false ? 1 : 0) |
    (options?.allowEmptySelectionSets === true ? 2 : 0);
  const known = validationPasses(documentAST, schema, false, mode);
  if (rules === specifiedRules && known?.has(specifiedRules)) return [];
  try {
    const issues = runRules(schema, documentAST, rules, max, options, known, mode);
    if (rules === specifiedRules && max > 0 && !issues.length) {
      const passed = known ?? validationPasses(documentAST, schema, false, mode);
      if (passed?.has(ValuesOfCorrectTypeRule) && passed.has(MaxIntrospectionDepthRule)) {
        passed.add(specifiedRules);
      }
    }
    return issues;
  } catch (cause) {
    if (isAbort(cause)) return [cause];
    throw cause;
  }
}

function runRules(
  schema: GraphQLSchema,
  documentAST: DocumentNode,
  rules: readonly ValidationRule[],
  max: number,
  options?: ValidationOptions,
  known?: ValidationPasses,
  mode?: number,
): readonly GraphQLError[] {
  let native: NativeRule[];
  const custom: ValidationRule[] = [];
  if (rules === specifiedRules && !known) {
    native = specifiedAdapters;
    custom.push(MaxIntrospectionDepthRule);
  } else {
    native = [];
    const mayEdit =
      rules !== specifiedRules &&
      known?.has(MaxIntrospectionDepthRule) &&
      rules.some(rule => !known.has(rule) && !adapters.has(rule));
    for (const rule of rules) {
      if (known?.has(rule) && !(mayEdit && rule === MaxIntrospectionDepthRule)) continue;
      const implementation = adapters.get(rule);
      if (implementation) native.push(implementation);
      else custom.push(rule);
    }
  }
  if (!native.length && !custom.length) return [];

  const parsed = parsedDocument(documentAST);
  const traversal: NativeValidation.Options['traversal'] =
    parsed && native.length ? { checkedCustomLiteral: true, schemaIntrospection: true } : undefined;
  const plan = options?.[inputPlan];
  const hooks = native.includes(valueChecks) ? (plan?.scalars ?? scalarHooks(schema)) : undefined;
  const scalars = hooks?.size ? hooks : undefined;
  const replay =
    !plan && scalars && native.length === 1 && native[0] === valueChecks && !custom.length
      ? (known?.literals ?? undefined)
      : undefined;
  if (
    traversal &&
    mode !== undefined &&
    known?.literals === undefined &&
    !plan &&
    scalars &&
    max > 0 &&
    native.indexOf(valueChecks) === native.lastIndexOf(valueChecks)
  ) {
    traversal.literals = [];
  }
  const document = native.length ? (parsed ?? toNativeDocument(documentAST)) : undefined;
  const nativeOptions: NativeValidation.Options | undefined = document
    ? {
        rules:
          native === specifiedAdapters ||
          (native.length === specifiedAdapters.length &&
            native.every((rule, i) => rule === specifiedAdapters[i]))
            ? groupedSpecifiedRules
            : native,
        onMergeLimit,
        traversal,
        documentLimits,
        maxErrors: max < Number.MAX_SAFE_INTEGER ? max + 1 : max,
        scalars,
        [inputPlan]: plan,
        maskLiteralErrors: scalars
          ? (cause, reported) => reported >= max || cause instanceof GraphQLError
          : undefined,
        literalError:
          scalars && !parsed
            ? (issue, literal) => {
                const node = viewNativeNode(literal);
                if (!node.loc) return issue;
                const cause = new GraphQLError(issue.message, {
                  nodes: node,
                  cause: issue.cause,
                  extensions: { coordinate: issue.coordinate },
                });
                return { message: issue.message, cause };
              }
            : undefined,
      }
    : undefined;
  const records = document
    ? validateNative(
        compatibilitySchema(toNativeSchema(schema), document),
        document,
        nativeOptions,
        replay,
      )
    : [];
  const passed =
    mode !== undefined &&
    max > 0 &&
    parsed &&
    (custom.length || !records.length) &&
    (!mode || native.length || custom.includes(MaxIntrospectionDepthRule))
      ? (known ?? validationPasses(documentAST, schema, true, mode))
      : undefined;
  if (
    traversal &&
    !traversal.schemaIntrospection &&
    custom.length === 1 &&
    custom[0] === MaxIntrospectionDepthRule
  ) {
    passed?.add(MaxIntrospectionDepthRule);
    custom.length = 0;
  }
  if (passed && traversal && !records.length) {
    if (traversal.literals === null || traversal.literals?.length) {
      passed.literals = traversal.literals;
    }
    for (const rule of rules) {
      if (
        adapters.has(rule) &&
        (rule !== ValuesOfCorrectTypeRule || !traversal.checkedCustomLiteral)
      ) {
        passed.add(rule);
      }
    }
  }
  const overflow = records.length > max;
  const count = overflow ? max : records.length;
  const issues: GraphQLError[] = [];
  for (let index = 0; index < count; index++) {
    const record = records[index];
    issues.push(record.cause instanceof GraphQLError ? record.cause : fromErrorRecord(record));
  }

  if (overflow) {
    issues.push(validationLimitError());
    return issues;
  }
  if (!custom.length) return issues;

  const stop = {};
  const track = passed && {
    current: 0,
    edited: false,
    pending: new Set(custom),
    interrupt() {
      this.pending.delete(custom[this.current]);
    },
  };
  const typeInfo: TypeInfo = new TypeInfo(schema, undefined, name => lookup(name));
  const context: ValidationContext = new ValidationContext(
    schema,
    documentAST,
    typeInfo,
    error => {
      track?.interrupt();
      if (issues.length === max) {
        issues.push(validationLimitError());
        throw stop;
      }
      issues.push(error);
    },
    options,
  );
  const lookup = context.getFragmentSignatureByName();
  try {
    const visitors = custom.map((rule, index) => {
      if (track) track.current = index;
      const visitor = rule(context);
      if (visitor[composite]) track?.interrupt();
      return visitor;
    });
    visit(documentAST, visitWithTypeInfo(typeInfo, parallel(visitors, track)));
    if (passed && track && !track.edited) {
      for (const rule of track.pending) {
        if (!mode || rule === MaxIntrospectionDepthRule) passed.add(rule);
      }
    }
  } catch (cause) {
    if (cause !== stop) throw cause;
  }
  return issues;
}
