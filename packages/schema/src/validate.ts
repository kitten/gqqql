// @ref LLP 0007#schema-validation
import { EMPTY, Kind, type InputValueDefinition, type TypeRef, type TypeSystemDefinition } from '@gqqql/ast';
import { directiveLocations, introspectionTypes, scalarNames } from './builtins';
import { inputType, outputType, schemaValidationRequired, type Interface, type NamedType, type Object as ObjectType, type Schema, type SchemaError } from './model';
import { importSchema } from './build';
import { declarations, declarationSites, definitionFacts, extensions, isImplicit } from './definitions';
import { appliedNames, directiveArgumentsFit, directiveReachability, schemaDirectiveSites, siteCoordinate, type DirectiveSite } from './validation-directives';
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
  for (const type of schema.types.values()) {
    if ((type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) && !isImplicit(schema, type)) yield type;
  }
}

function duplicateNames(names: readonly (string | { readonly name: string })[], report: (name: string) => void): void {
  if (names.length < 2) return;
  const seen = new Set<string>();
  for (const item of names) {
    const name = typeof item === 'string' ? item : item.name;
    if (seen.has(name)) report(name);
    else seen.add(name);
  }
}

function checkRepeatedDirectives(schema: Schema, site: DirectiveSite, report: Report): void {
  duplicateNames(site.directives, name => {
    if (schema.directives.get(name)?.repeatable === false) report('@' + name + ' is not repeatable.', siteCoordinate(site));
  });
}

function uniqueMembers(
  subject: string, members: (node: TypeSystemDefinition) => readonly { readonly name: string }[] | undefined,
): Check {
  return (schema, report) => {
    for (const node of declarations(schema)) {
      if (node.kind === Kind.Schema) continue;
      const values = members(node);
      if (values && values.length > 1) duplicateNames(values, name => report('Duplicate ' + subject + '.', node.name + '.' + name));
    }
  };
}

function requireMembers(message: string, count: (type: NamedType) => number | undefined): Check {
  return (schema, report) => {
    for (const type of schema.types.values()) if (count(type) === 0) report(message, type.name);
  };
}

function argumentSite(owner: string, field: string | null, name: string): string {
  return (field === null ? '@' + owner : owner + '.' + field) + '(' + name + ':)';
}

export function sameType(left: TypeRef, right: TypeRef): boolean {
  if (left === right) return true;
  if (left.kind === Kind.NamedType) return right.kind === Kind.NamedType && left.name === right.name;
  return right.kind === left.kind && sameType(left.type, right.type);
}

export function isSubtype(schema: Schema, actual: TypeRef, expected: TypeRef): boolean {
  if (actual === expected) return true;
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

type Family = { run(schema: Schema, selected: ReadonlySet<string> | null, errors: SchemaError[]): void };

function error(code: string, message: string, coordinate?: string): SchemaError {
  return coordinate === undefined ? { code, message } : { code, message, coordinate };
}

function family<const Codes extends readonly string[]>(
  codes: Codes, visit: (schema: Schema, reports: Partial<Record<NoInfer<Codes[number]>, Report>>) => void,
): Record<Codes[number], Family> {
  const group: Family = { run(schema, selected, errors) {
    const reports: Partial<Record<Codes[number], Report>> = {};
    const buckets: SchemaError[][] = [];
    for (let index = 0; index < codes.length; index++) {
      const code: Codes[number] = codes[index];
      if (!selected || selected.has(code)) reports[code] = (message, coordinate) => {
        (buckets[index] ??= []).push(error(code, message, coordinate));
      };
    }
    visit(schema, reports);
    for (const bucket of buckets) if (bucket) for (const issue of bucket) errors.push(issue);
  } };
  return Object.fromEntries(codes.map(code => [code, group])) as Record<Codes[number], Family>;
}

const checks = {
  ...family(['typeNameNotBuiltin', 'typeNameReserved'], (schema, report) => {
    for (const node of declarations(schema)) {
      if (node.kind === Kind.Schema || node.kind === Kind.DirectiveDefinition) continue;
      if (report.typeNameNotBuiltin && builtinTypes.has(node.name)) {
        const scalar = builtinScalars.has(node.name);
        if (!scalar || !schema.buildErrors.some(issue => issue.code === 'typeNameNotBuiltin' && issue.coordinate === node.name)) {
          report.typeNameNotBuiltin(scalar ? 'A built-in scalar name is reserved.' : 'A built-in type name is reserved.', node.name);
        }
      }
      if (report.typeNameReserved && reserved(node.name)) report.typeNameReserved('Type names cannot begin with "__".', node.name);
    }
  }),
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
    const facts = definitionFacts(schema);
    if (facts?.groups?.has('') && !facts.schema && schema.types.get('Query')?.kind !== Kind.ObjectType) {
      report('A schema extension requires a previous schema.');
    }
  },
  fieldsDefined(schema, report) {
    for (const type of implementers(schema)) {
      if (!type.fields.length) report('An object or interface must define at least one field.', type.name);
    }
  },
  fieldNamesUnique: uniqueMembers('field', node =>
    node.kind === Kind.ObjectType || node.kind === Kind.InterfaceType ? node.fields : undefined),
  ...family([
    'fieldNameReserved', 'fieldOutputType', 'argNameReserved', 'argNamesUnique', 'argInputType',
    'requiredArgNotDeprecated', 'argDefaultCompatible',
  ], (schema, report) => {
    function check(args: readonly InputValueDefinition[], owner: string, field: string | null) {
      if (report.argNamesUnique && args.length > 1) {
        duplicateNames(args, name => report.argNamesUnique!('Duplicate argument.', argumentSite(owner, field, name)));
      }
      for (const arg of args) {
        if (report.argNameReserved && reserved(arg.name)) {
          report.argNameReserved('Argument names cannot begin with "__".', argumentSite(owner, field, arg.name));
        }
        if (report.argInputType && !inputType(schema, arg.type)) {
          report.argInputType('An argument must accept a defined input type.', argumentSite(owner, field, arg.name));
        }
        if (report.requiredArgNotDeprecated && isRequired(arg) && deprecated(arg)) {
          report.requiredArgNotDeprecated('A required argument cannot be deprecated.', argumentSite(owner, field, arg.name));
        }
        if (report.argDefaultCompatible && arg.defaultValue !== null && inputType(schema, arg.type) && !acceptsConstant(schema, arg.type, arg.defaultValue)) {
          report.argDefaultCompatible('The argument default is incompatible with its type.', argumentSite(owner, field, arg.name));
        }
      }
    }
    const checkArgs = report.argNameReserved || report.argNamesUnique || report.argInputType || report.requiredArgNotDeprecated || report.argDefaultCompatible;
    for (const type of implementers(schema)) for (const field of type.fields) {
      if (report.fieldNameReserved && reserved(field.name)) {
        report.fieldNameReserved('Field names cannot begin with "__".', type.name + '.' + field.name);
      }
      if (report.fieldOutputType && !outputType(schema, field.type)) {
        report.fieldOutputType('A field must return a defined output type.', type.name + '.' + field.name);
      }
      if (checkArgs && field.arguments.length) check(field.arguments, type.name, field.name);
    }
    if (checkArgs) for (const directive of schema.directives.values()) {
      if (directive.arguments.length) check(directive.arguments, directive.name, null);
    }
  }),
  ...family(['implementsUnique', 'implementsInterfaces', 'implementsItself'], (schema, report) => {
    const unique = report.implementsUnique;
    for (const type of implementers(schema)) {
      if (unique && type.kind === Kind.InterfaceType) {
        duplicateNames(type.interfaces, name => unique('Duplicate implemented interface ' + name + '.', type.name));
      }
      if (report.implementsInterfaces) for (const name of type.interfaces) {
        if (schema.types.get(name)?.kind !== Kind.InterfaceType) {
          report.implementsInterfaces('Implemented type ' + name + ' must be a defined interface.', type.name);
        }
      }
      if (report.implementsItself && type.kind === Kind.InterfaceType && type.interfaces.includes(type.name)) {
        report.implementsItself('An interface cannot implement itself.', type.name);
      }
    }
    if (unique) for (const node of declarationSites(schema)) {
      if (node.kind === Kind.ObjectType) duplicateNames(node.interfaces, name => unique('Duplicate implemented interface ' + name + '.', node.name));
    }
  }),
  ...family([
    'implTransitive', 'implFieldProvided', 'implArgProvided', 'implArgInvariant', 'implExtraArgOptional', 'implFieldCovariant', 'implDeprecation',
  ], (schema, report) => {
    const checkFields = report.implFieldProvided || report.implArgProvided || report.implArgInvariant ||
      report.implExtraArgOptional || report.implFieldCovariant || report.implDeprecation;
    for (const type of implementers(schema)) for (const implemented of new Set(type.interfaces)) {
      const target = schema.types.get(implemented);
      if (target?.kind !== Kind.InterfaceType || target === type) continue;
      if (report.implTransitive) for (const name of target.interfaces) {
        if (name !== target.name && (name === type.name || !type.interfaces.includes(name))) {
          report.implTransitive('Implementing ' + target.name + ' also requires implementing ' + name + '.', type.name);
        }
      }
      if (!checkFields) continue;
      for (const expected of target.fieldMap.values()) {
        const field = type.fieldMap.get(expected.name);
        if (!field) {
          report.implFieldProvided?.('Missing field required by interface ' + target.name + '.', type.name);
          continue;
        }
        if (report.implArgProvided || report.implArgInvariant) for (const arg of expected.argumentMap.values()) {
          const actual = field.argumentMap.get(arg.name);
          if (!actual) report.implArgProvided?.('Missing interface argument ' + arg.name + '.', type.name + '.' + field.name);
          else if (report.implArgInvariant && !sameType(actual.type, arg.type)) {
            report.implArgInvariant('The argument must have the same type as the interface argument.', argumentSite(type.name, field.name, arg.name));
          }
        }
        if (report.implExtraArgOptional) for (const arg of field.argumentMap.values()) {
          if (!expected.argumentMap.has(arg.name) && isRequired(arg)) {
            report.implExtraArgOptional('An extra argument on an implementing field must be optional.', argumentSite(type.name, field.name, arg.name));
          }
        }
        if (report.implFieldCovariant && !isSubtype(schema, field.type, expected.type)) {
          report.implFieldCovariant('The field must return a subtype of the interface field’s type.', type.name + '.' + field.name);
        }
        if (report.implDeprecation && deprecated(field) && !deprecated(expected)) {
          report.implDeprecation('A deprecated field must implement a deprecated interface field.', type.name + '.' + field.name);
        }
      }
    }
  }),
  unionMembersDefined: requireMembers('A union must define at least one member.',
    type => type.kind === Kind.UnionType ? type.members.length : undefined),
  ...family(['unionMembersUnique', 'unionMembersObjects'], (schema, report) => {
    for (const node of declarationSites(schema)) {
      if (node.kind !== Kind.UnionType) continue;
      const unique = report.unionMembersUnique;
      if (unique && !node.extension) duplicateNames(node.members, name => unique('Duplicate union member ' + name + '.', node.name));
      if (report.unionMembersObjects) for (const name of node.members) {
        if (schema.types.get(name)?.kind !== Kind.ObjectType) {
          report.unionMembersObjects('Union member ' + name + ' must be a defined object type.', node.name);
        }
      }
    }
  }),
  enumValuesDefined: requireMembers('An enum must define at least one value.',
    type => type.kind === Kind.EnumType ? type.values.length : undefined),
  enumValuesUnique: uniqueMembers('enum value', node => node.kind === Kind.EnumType ? node.values : undefined),
  enumValueNameReserved(schema, report) {
    for (const type of schema.types.values()) {
      if (type.kind !== Kind.EnumType) continue;
      for (const value of type.values) {
        if (reserved(value.name)) report('Enum value names cannot begin with "__".', type.name + '.' + value.name);
      }
    }
  },
  inputFieldsDefined: requireMembers('An input object must define at least one field.',
    type => type.kind === Kind.InputObjectType ? type.fields.length : undefined),
  inputFieldNamesUnique: uniqueMembers('input field', node => node.kind === Kind.InputObjectType ? node.fields : undefined),
  ...family([
    'inputFieldNameReserved', 'inputFieldInputType', 'requiredInputFieldNotDeprecated',
    'inputFieldDefaultCompatible', 'oneOfFieldNullable', 'oneOfFieldNoDefault',
  ], (schema, report) => {
    for (const type of schema.types.values()) {
      if (type.kind !== Kind.InputObjectType) continue;
      const oneOf = type.isOneOf;
      for (const field of type.fields) {
        if (report.inputFieldNameReserved && reserved(field.name)) {
          report.inputFieldNameReserved('Input field names cannot begin with "__".', type.name + '.' + field.name);
        }
        if (report.inputFieldInputType || (report.inputFieldDefaultCompatible && field.defaultValue !== null)) {
          if (!inputType(schema, field.type)) {
            report.inputFieldInputType?.('An input field must accept a defined input type.', type.name + '.' + field.name);
          } else if (report.inputFieldDefaultCompatible && field.defaultValue !== null && !acceptsConstant(schema, field.type, field.defaultValue)) {
            report.inputFieldDefaultCompatible('The input field default is incompatible with its type.', type.name + '.' + field.name);
          }
        }
        if (report.requiredInputFieldNotDeprecated && isRequired(field) && deprecated(field)) {
          report.requiredInputFieldNotDeprecated('A required input field cannot be deprecated.', type.name + '.' + field.name);
        }
        if (oneOf) {
          if (field.type.kind === Kind.NonNullType) report.oneOfFieldNullable?.('A OneOf field must be nullable.', type.name + '.' + field.name);
          if (field.defaultValue !== null) report.oneOfFieldNoDefault?.('A OneOf field cannot have a default.', type.name + '.' + field.name);
        }
      }
    }
  }),
  inputObjectUnbreakableCycle(schema, report) {
    for (const type of uninhabitableInputs(schema)) report('An input object must admit a finite value.', type.name);
  },
  inputObjectDefaultValueCycle(schema, report) {
    for (const coordinate of cyclicDefaults(schema)) report('The input field default expands recursively.', coordinate);
  },
  ...family(['directiveLocationsDefined', 'directiveLocationKnown'], (schema, report) => {
    for (const directive of schema.directives.values()) {
      if (!directive.locations.length) report.directiveLocationsDefined?.('A directive must declare at least one location.', '@' + directive.name);
      if (report.directiveLocationKnown) for (const location of directive.locations) {
        if (!knownLocations.has(location)) report.directiveLocationKnown('Unknown directive location ' + location + '.', '@' + directive.name);
      }
    }
  }),
  directiveUsesItself(schema, report) {
    for (const node of declarations(schema)) {
      if (node.kind !== Kind.DirectiveDefinition) continue;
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
    for (const node of declarations(schema)) {
      if (node.kind !== Kind.DirectiveDefinition) continue;
      if (reaches(node.name, node.name, true)) report('The directive definition references itself indirectly.', '@' + node.name);
    }
  },
  directiveExtensionReferencesPrevious(schema, report) {
    const reaches = directiveReachability(schema, true);
    for (const node of extensions(schema)) {
      if (node.kind !== Kind.DirectiveDefinition) continue;
      for (const use of node.directives) {
        if (use.name !== node.name && reaches(use.name, node.name, false)) {
          report('The extension indirectly references the directive it extends.', '@' + node.name);
        }
      }
    }
  },
  ...family(['directivesDefined', 'directiveLocationsValid', 'directiveNotRepeated', 'appliedDirectiveArguments'], (schema, reports) => {
    const { directivesDefined, directiveLocationsValid, directiveNotRepeated, appliedDirectiveArguments } = reports;
    for (const site of schemaDirectiveSites(schema)) {
      const { directives, location } = site;
      if (directiveNotRepeated && directives.length > 1) checkRepeatedDirectives(schema, site, directiveNotRepeated);
      for (const use of directives) {
        const definition = schema.directives.get(use.name);
        if (!definition) {
          directivesDefined?.('Undefined directive @' + use.name + '.', siteCoordinate(site));
          continue;
        }
        if (directiveLocationsValid && !definition.locations.includes(location)) {
          directiveLocationsValid('@' + use.name + ' cannot be applied at ' + location + '.', siteCoordinate(site));
        }
        if (appliedDirectiveArguments && !directiveArgumentsFit(schema, definition, use)) {
          appliedDirectiveArguments('Invalid arguments for @' + use.name + '.', siteCoordinate(site));
        }
      }
    }
  }),
  specifiedByNotBuiltin(schema, report) {
    for (const node of declarations(schema)) {
      if (node.kind === Kind.ScalarType && builtinScalars.has(node.name) && hasDirective(node, 'specifiedBy')) {
        report('A built-in scalar cannot use @specifiedBy.', node.name);
      }
    }
  },
} satisfies Record<string, Check | Family>;

type CheckName = keyof typeof checks;
const checkNames = Object.keys(checks) as CheckName[];

export type SchemaValidationRule = CheckName | (typeof buildCodes)[number];
export const schemaValidationRules: readonly SchemaValidationRule[] = Object.freeze([
  ...buildCodes,
  ...checkNames,
]);

const results = new WeakMap<Schema, { graph: Schema; errors: readonly SchemaError[] }>();

export function schemaForUse(schema: Schema): Schema {
  if (definitionFacts(schema)) return schema;
  validateSchema(schema);
  return results.get(schema)!.graph;
}

export function reuseSchemaValidation(schema: Schema, variant: Schema): void {
  const cached = results.get(schema);
  if (cached) results.set(variant, { graph: variant, errors: cached.errors });
}

export function validateSchema(schema: Schema, rules?: readonly SchemaValidationRule[]): readonly SchemaError[] {
  if (!schemaValidationRequired(schema)) return EMPTY;
  const cached = results.get(schema);
  if (rules === undefined && cached) return cached.errors;
  const input = schema;
  schema = cached?.graph ?? importSchema(schema);
  const selected = rules === undefined ? null : new Set(rules);
  const errors = schema.buildErrors.filter(error => selected === null || selected.has(error.code as SchemaValidationRule));
  let previous: Family | undefined;
  for (const code of checkNames) {
    if (selected !== null && !selected.has(code)) continue;
    const check = checks[code];
    if (typeof check === 'function') check(schema, (message, coordinate) => errors.push(error(code, message, coordinate)));
    else if (check !== previous) {
      check.run(schema, selected, errors);
      previous = check;
    }
  }
  const result = errors.length ? errors : EMPTY;
  if (rules === undefined) {
    const entry = { graph: schema, errors: result };
    results.set(input, entry);
    if (input !== schema) results.set(schema, entry);
  }
  return result;
}
