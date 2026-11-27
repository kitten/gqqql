// @ref LLP 0007#schema-validation
import { EMPTY, Kind, type InputValueDefinition, type TypeRef } from '@gqqql/ast';
import { directiveLocations, introspectionTypes, scalarNames } from './builtins';
import { inputType, outputType, type Field, type Interface, type Object as ObjectType, type Schema, type SchemaError } from './model';
import { appliedNames, directiveArgumentsFit, directiveReachability, schemaDirectiveSites } from './validation-directives';
import { acceptsConstant, cyclicDefaults, hasDirective, isRequired, uninhabitableInputs } from './validation-values';

type Report = (message: string, coordinate?: string) => void;
type Check = (schema: Schema, report: Report) => void;
type Implementer = ObjectType | Interface;

const reserved = (name: string): boolean => name.startsWith('__');
const deprecated = (node: Parameters<typeof hasDirective>[0]): boolean => hasDirective(node, 'deprecated');
const builtinTypes = new Set<string>([...scalarNames, ...introspectionTypes.map(type => type.name)]);
const builtinScalars = new Set<string>(scalarNames);
const knownLocations = new Set<string>(directiveLocations);

function* implementers(schema: Schema): Iterable<Implementer> {
  for (const node of schema.document.definitions) {
    if (node.kind === Kind.ObjectType || node.kind === Kind.InterfaceType) {
      const type = schema.types.get(node.name);
      if (type?.kind === Kind.ObjectType || type?.kind === Kind.InterfaceType) yield type;
    }
  }
}

function* inputObjects(schema: Schema) {
  for (const type of schema.types.values()) if (type.kind === Kind.InputObjectType) yield type;
}

function* inputs(schema: Schema) {
  for (const type of inputObjects(schema)) {
    for (const field of type.fields) yield { field, type, coordinate: type.name + '.' + field.name };
  }
}

function* fields(schema: Schema) {
  for (const type of implementers(schema)) {
    for (const field of type.fields) yield { field, coordinate: type.name + '.' + field.name };
  }
}

function* argumentLists(schema: Schema): Iterable<readonly [string, readonly InputValueDefinition[]]> {
  for (const { field, coordinate } of fields(schema)) {
    if (field.arguments.length) yield [coordinate, field.arguments];
  }
  for (const directive of schema.directives.values()) {
    if (directive.arguments.length) yield ['@' + directive.name, directive.arguments];
  }
}

function argumentsRule(check: (schema: Schema, arg: InputValueDefinition, coordinate: string, report: Report) => void): Check {
  return (schema, report) => {
    for (const [owner, args] of argumentLists(schema)) {
      for (const arg of args) check(schema, arg, owner + '(' + arg.name + ':)', report);
    }
  };
}

function duplicateNames(names: Iterable<string>, report: (name: string) => void): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) report(name);
    else seen.add(name);
  }
}

function* implementations(schema: Schema) {
  for (const type of implementers(schema)) {
    for (const name of new Set(type.interfaces)) {
      const target = schema.types.get(name);
      if (target?.kind === Kind.InterfaceType && target !== type) yield { type, target };
    }
  }
}

function fieldImplementationRule(check: (schema: Schema, field: Field, expected: Field, site: string, report: Report) => void): Check {
  return (schema, report) => {
    for (const { type, target } of implementations(schema)) {
      for (const expected of target.fieldMap.values()) {
        const field = type.fieldMap.get(expected.name);
        if (field) check(schema, field, expected, type.name + '.' + field.name, report);
      }
    }
  };
}

function sameType(left: TypeRef, right: TypeRef): boolean {
  if (left.kind === Kind.NamedType) return right.kind === Kind.NamedType && left.name === right.name;
  return right.kind === left.kind && sameType(left.type, right.type);
}

function isSubtype(schema: Schema, actual: TypeRef, expected: TypeRef): boolean {
  if (actual.kind === Kind.NonNullType) {
    return isSubtype(schema, actual.type, expected.kind === Kind.NonNullType ? expected.type : expected);
  }
  if (actual.kind === Kind.ListType) {
    return expected.kind === Kind.ListType && isSubtype(schema, actual.type, expected.type);
  }
  if (expected.kind !== Kind.NamedType) return false;
  if (actual.name === expected.name) return true;
  const child = schema.types.get(actual.name);
  const parent = schema.types.get(expected.name);
  if (parent?.kind === Kind.InterfaceType && (child?.kind === Kind.ObjectType || child?.kind === Kind.InterfaceType)) {
    return child.interfaces.includes(parent.name);
  }
  return parent?.kind === Kind.UnionType && child?.kind === Kind.ObjectType && parent.members.includes(child.name);
}

const buildCodes = [
  'schemaDefinitionUnique', 'directiveNamesUnique', 'typeNamesUnique', 'rootOperationUnique',
  'extensionTargetDefined', 'extensionTargetKind', 'extensionItemsUnique', 'extensionItemsNew',
  'extensionInterfacesNew', 'extensionDirectivesNotReapplied', 'extensionOneOf',
  'directiveExtensionDefined', 'directiveExtensionNotReapplied', 'directiveExtensionUsesPrevious',
] as const;

const checks = {
  typeNameNotBuiltin(schema, report) {
    for (const node of schema.source.definitions) {
      if (node.kind !== Kind.Schema && node.kind !== Kind.DirectiveDefinition && !node.extension &&
          builtinTypes.has(node.name) && !builtinScalars.has(node.name)) {
        report('A built-in type name is reserved.', node.name);
      }
    }
  },
  typeNameReserved(schema, report) {
    for (const node of schema.source.definitions) {
      if (node.kind !== Kind.Schema && node.kind !== Kind.DirectiveDefinition && !node.extension && reserved(node.name)) {
        report('Type names cannot begin with "__".', node.name);
      }
    }
  },
  directiveNameReserved(schema, report) {
    for (const directive of schema.directives.values()) {
      if (reserved(directive.name)) report('Directive names cannot begin with "__".', '@' + directive.name);
    }
  },
  queryRootProvided(schema, report) {
    if (schema.roots.query === undefined) report('The schema must provide a query root.');
  },
  rootTypesAreObjects(schema, report) {
    for (const [operation, name] of Object.entries(schema.roots)) {
      if (schema.types.get(name)?.kind !== Kind.ObjectType) report('The ' + operation + ' root must be an object type.', name);
    }
  },
  rootTypesDifferent(schema, report) {
    duplicateNames(Object.values(schema.roots), name => report('Root operation types must be different.', name));
  },
  schemaExtensionDefined(schema, report) {
    const definitions = schema.source.definitions;
    if (definitions.some(node => node.kind === Kind.Schema && node.extension) &&
        !definitions.some(node => !node.extension && (node.kind === Kind.Schema || (node.kind === Kind.ObjectType && node.name === 'Query')))) {
      report('A schema extension requires a previous schema.');
    }
  },
  fieldsDefined(schema, report) {
    for (const type of implementers(schema)) {
      if (!type.fields.length) report('An object or interface must define at least one field.', type.name);
    }
  },
  fieldNamesUnique(schema, report) {
    for (const node of schema.source.definitions) {
      if (!node.extension && (node.kind === Kind.ObjectType || node.kind === Kind.InterfaceType)) {
        duplicateNames(node.fields.map(field => field.name), name => report('Duplicate field.', node.name + '.' + name));
      }
    }
  },
  fieldNameReserved(schema, report) {
    for (const { field, coordinate } of fields(schema)) {
      if (reserved(field.name)) report('Field names cannot begin with "__".', coordinate);
    }
  },
  fieldOutputType(schema, report) {
    for (const { field, coordinate } of fields(schema)) {
      if (!outputType(schema, field.type)) report('A field must return a defined output type.', coordinate);
    }
  },
  argNameReserved: argumentsRule((_schema, arg, site, report) => {
    if (reserved(arg.name)) report('Argument names cannot begin with "__".', site);
  }),
  argNamesUnique(schema, report) {
    for (const [owner, args] of argumentLists(schema)) {
      duplicateNames(args.map(arg => arg.name), name => report('Duplicate argument.', owner + '(' + name + ':)'));
    }
  },
  argInputType: argumentsRule((schema, arg, site, report) => {
    if (!inputType(schema, arg.type)) report('An argument must accept a defined input type.', site);
  }),
  requiredArgNotDeprecated: argumentsRule((_schema, arg, site, report) => {
    if (isRequired(arg) && deprecated(arg)) report('A required argument cannot be deprecated.', site);
  }),
  argDefaultCompatible: argumentsRule((schema, arg, site, report) => {
    if (arg.defaultValue !== null && inputType(schema, arg.type) && !acceptsConstant(schema, arg.type, arg.defaultValue)) {
      report('The argument default is incompatible with its type.', site);
    }
  }),
  implementsUnique(schema, report) {
    for (const type of implementers(schema)) {
      if (type.kind === Kind.InterfaceType) {
        duplicateNames(type.interfaces, name => report('Duplicate implemented interface ' + name + '.', type.name));
      }
    }
    for (const node of schema.source.definitions) {
      if (node.kind === Kind.ObjectType) {
        duplicateNames(node.interfaces, name => report('Duplicate implemented interface ' + name + '.', node.name));
      }
    }
  },
  implementsInterfaces(schema, report) {
    for (const type of implementers(schema)) {
      for (const name of type.interfaces) {
        if (schema.types.get(name)?.kind !== Kind.InterfaceType) report('Implemented type ' + name + ' must be a defined interface.', type.name);
      }
    }
  },
  implementsItself(schema, report) {
    for (const type of implementers(schema)) {
      if (type.kind === Kind.InterfaceType && type.interfaces.includes(type.name)) {
        report('An interface cannot implement itself.', type.name);
      }
    }
  },
  implTransitive(schema, report) {
    for (const { type, target } of implementations(schema)) {
      for (const name of target.interfaces) {
        if (name !== target.name && (name === type.name || !type.interfaces.includes(name))) {
          report('Implementing ' + target.name + ' also requires implementing ' + name + '.', type.name);
        }
      }
    }
  },
  implFieldProvided(schema, report) {
    for (const { type, target } of implementations(schema)) {
      for (const name of target.fieldMap.keys()) {
        if (!type.fieldMap.has(name)) report('Missing field required by interface ' + target.name + '.', type.name);
      }
    }
  },
  implArgProvided: fieldImplementationRule((_schema, field, expected, site, report) => {
    for (const name of expected.argumentMap.keys()) {
      if (!field.argumentMap.has(name)) report('Missing interface argument ' + name + '.', site);
    }
  }),
  implArgInvariant: fieldImplementationRule((_schema, field, expected, site, report) => {
    for (const arg of expected.argumentMap.values()) {
      const actual = field.argumentMap.get(arg.name);
      if (actual && !sameType(actual.type, arg.type)) report('The argument must have the same type as the interface argument.', site + '(' + arg.name + ':)');
    }
  }),
  implExtraArgOptional: fieldImplementationRule((_schema, field, expected, site, report) => {
    for (const arg of field.argumentMap.values()) {
      if (!expected.argumentMap.has(arg.name) && isRequired(arg)) report('An extra argument on an implementing field must be optional.', site + '(' + arg.name + ':)');
    }
  }),
  implFieldCovariant: fieldImplementationRule((schema, field, expected, site, report) => {
    if (!isSubtype(schema, field.type, expected.type)) report('The field must return a subtype of the interface field’s type.', site);
  }),
  implDeprecation: fieldImplementationRule((_schema, field, expected, site, report) => {
    if (deprecated(field) && !deprecated(expected)) report('A deprecated field must implement a deprecated interface field.', site);
  }),
  unionMembersDefined(schema, report) {
    for (const type of schema.types.values()) {
      if (type.kind === Kind.UnionType && !type.members.length) report('A union must define at least one member.', type.name);
    }
  },
  unionMembersUnique(schema, report) {
    for (const node of schema.source.definitions) {
      if (node.kind === Kind.UnionType && !node.extension) {
        duplicateNames(node.members, name => report('Duplicate union member ' + name + '.', node.name));
      }
    }
  },
  unionMembersObjects(schema, report) {
    for (const node of schema.source.definitions) {
      if (node.kind !== Kind.UnionType) continue;
      for (const name of node.members) {
        if (schema.types.get(name)?.kind !== Kind.ObjectType) report('Union member ' + name + ' must be a defined object type.', node.name);
      }
    }
  },
  enumValuesDefined(schema, report) {
    for (const type of schema.types.values()) {
      if (type.kind === Kind.EnumType && !type.values.length) report('An enum must define at least one value.', type.name);
    }
  },
  enumValuesUnique(schema, report) {
    for (const node of schema.source.definitions) {
      if (node.kind === Kind.EnumType && !node.extension) {
        duplicateNames(node.values.map(value => value.name), name => report('Duplicate enum value.', node.name + '.' + name));
      }
    }
  },
  enumValueNameReserved(schema, report) {
    for (const type of schema.types.values()) {
      if (type.kind !== Kind.EnumType) continue;
      for (const value of type.values) {
        if (reserved(value.name)) report('Enum value names cannot begin with "__".', type.name + '.' + value.name);
      }
    }
  },
  inputFieldsDefined(schema, report) {
    for (const type of inputObjects(schema)) {
      if (!type.fields.length) report('An input object must define at least one field.', type.name);
    }
  },
  inputFieldNamesUnique(schema, report) {
    for (const node of schema.source.definitions) {
      if (node.kind === Kind.InputObjectType && !node.extension) {
        duplicateNames(node.fields.map(field => field.name), name => report('Duplicate input field.', node.name + '.' + name));
      }
    }
  },
  inputFieldNameReserved(schema, report) {
    for (const { field, coordinate } of inputs(schema)) {
      if (reserved(field.name)) report('Input field names cannot begin with "__".', coordinate);
    }
  },
  inputFieldInputType(schema, report) {
    for (const { field, coordinate } of inputs(schema)) {
      if (!inputType(schema, field.type)) report('An input field must accept a defined input type.', coordinate);
    }
  },
  requiredInputFieldNotDeprecated(schema, report) {
    for (const { field, coordinate } of inputs(schema)) {
      if (isRequired(field) && deprecated(field)) report('A required input field cannot be deprecated.', coordinate);
    }
  },
  inputFieldDefaultCompatible(schema, report) {
    for (const { field, coordinate } of inputs(schema)) {
      if (field.defaultValue !== null && inputType(schema, field.type) && !acceptsConstant(schema, field.type, field.defaultValue)) {
        report('The input field default is incompatible with its type.', coordinate);
      }
    }
  },
  oneOfFieldNullable(schema, report) {
    for (const { type, field, coordinate } of inputs(schema)) {
      if (field.type.kind === Kind.NonNullType && hasDirective(type, 'oneOf')) report('A OneOf field must be nullable.', coordinate);
    }
  },
  oneOfFieldNoDefault(schema, report) {
    for (const { type, field, coordinate } of inputs(schema)) {
      if (field.defaultValue !== null && hasDirective(type, 'oneOf')) report('A OneOf field cannot have a default.', coordinate);
    }
  },
  inputObjectUnbreakableCycle(schema, report) {
    for (const type of uninhabitableInputs(schema)) report('An input object must admit a finite value.', type.name);
  },
  inputObjectDefaultValueCycle(schema, report) {
    for (const coordinate of cyclicDefaults(schema)) report('The input field default expands recursively.', coordinate);
  },
  directiveLocationsDefined(schema, report) {
    for (const directive of schema.directives.values()) {
      if (!directive.locations.length) report('A directive must declare at least one location.', '@' + directive.name);
    }
  },
  directiveLocationKnown(schema, report) {
    for (const directive of schema.directives.values()) {
      for (const location of directive.locations) {
        if (!knownLocations.has(location)) report('Unknown directive location ' + location + '.', '@' + directive.name);
      }
    }
  },
  directiveUsesItself(schema, report) {
    for (const node of schema.source.definitions) {
      if (node.kind !== Kind.DirectiveDefinition || node.extension) continue;
      for (const name of appliedNames(node)) {
        if (name === node.name) {
          report('A directive definition cannot apply itself.', '@' + name);
          break;
        }
      }
    }
  },
  directiveReferencesItselfIndirectly(schema, report) {
    const reaches = directiveReachability(schema, false);
    for (const node of schema.source.definitions) {
      if (node.kind !== Kind.DirectiveDefinition || node.extension) continue;
      if (reaches(node.name, node.name, true)) report('The directive definition references itself indirectly.', '@' + node.name);
    }
  },
  directiveExtensionReferencesPrevious(schema, report) {
    const reaches = directiveReachability(schema, true);
    for (const node of schema.source.definitions) {
      if (node.kind !== Kind.DirectiveDefinition || !node.extension) continue;
      for (const use of node.directives) {
        if (use.name !== node.name && reaches(use.name, node.name, false)) {
          report('The extension indirectly references the directive it extends.', '@' + node.name);
        }
      }
    }
  },
  directivesDefined(schema, report) {
    for (const { coordinate, directives } of schemaDirectiveSites(schema)) {
      for (const use of directives) {
        if (!schema.directives.has(use.name)) report('Undefined directive @' + use.name + '.', coordinate);
      }
    }
  },
  directiveLocationsValid(schema, report) {
    for (const { coordinate, directives, location } of schemaDirectiveSites(schema)) {
      for (const use of directives) {
        const definition = schema.directives.get(use.name);
        if (definition && !definition.locations.includes(location)) report('@' + use.name + ' cannot be applied at ' + location + '.', coordinate);
      }
    }
  },
  directiveNotRepeated(schema, report) {
    for (const { coordinate, directives } of schemaDirectiveSites(schema)) {
      duplicateNames(directives.map(use => use.name), name => {
        if (schema.directives.get(name)?.repeatable === false) report('@' + name + ' is not repeatable.', coordinate);
      });
    }
  },
  appliedDirectiveArguments(schema, report) {
    for (const { coordinate, directives } of schemaDirectiveSites(schema)) {
      for (const use of directives) {
        if (!directiveArgumentsFit(schema, use)) report('Invalid arguments for @' + use.name + '.', coordinate);
      }
    }
  },
  specifiedByNotBuiltin(schema, report) {
    for (const node of schema.source.definitions) {
      if (node.kind === Kind.ScalarType && !node.extension && builtinScalars.has(node.name) && hasDirective(node, 'specifiedBy')) {
        report('A built-in scalar cannot use @specifiedBy.', node.name);
      }
    }
  },
} satisfies Record<string, Check>;

type CheckName = keyof typeof checks;
const checkNames = Object.keys(checks) as CheckName[];

export type SchemaValidationRule = CheckName | (typeof buildCodes)[number];
export const schemaValidationRules: readonly SchemaValidationRule[] = Object.freeze([
  ...buildCodes,
  ...checkNames,
]);

const results = new WeakMap<Schema, readonly SchemaError[]>();

export function validateSchema(schema: Schema, rules?: readonly SchemaValidationRule[]): readonly SchemaError[] {
  if (rules === undefined) {
    const cached = results.get(schema);
    if (cached) return cached;
  }
  const selected = rules === undefined ? null : new Set(rules);
  const errors = schema.buildErrors.filter(error => selected === null || selected.has(error.code as SchemaValidationRule));
  for (const code of checkNames) {
    if (selected !== null && !selected.has(code)) continue;
    checks[code](schema, (message, coordinate) => {
      errors.push(Object.freeze({ code, message, ...(coordinate === undefined ? {} : { coordinate }) }));
    });
  }
  const result = errors.length ? Object.freeze(errors) : EMPTY;
  if (rules === undefined) results.set(schema, result);
  return result;
}
