// @ref LLP 0007#schema-validation
import {
  EMPTY,
  Kind,
  type InputValueDefinition,
  type TypeRef,
  type TypeSystemDefinition,
} from '@gqqql/ast';
import { directiveLocations, scalarNames } from './builtins';
import {
  inputType,
  outputType,
  unwrapType,
  type Interface,
  type NamedType,
  type Object as ObjectType,
  type Schema,
  type SchemaError,
} from './model';
import {
  declarations,
  definitionFacts,
  forEachExtension,
  isImplicit,
  standardTypes,
} from './definitions';
import {
  directiveArgumentsFit,
  directiveCycles,
  siteCoordinate,
  visitDirectives,
} from './validation-directives';
import {
  acceptsConstant,
  cyclicDefaults,
  hasDirective,
  isRequired,
  uninhabitableInputs,
} from './validation-values';

type Report = (message: string, coordinate?: string) => void;
type Batch = { types: Schema['types']; sites: readonly TypeSystemDefinition[] };
type Scope = Batch & {
  declarations: readonly TypeSystemDefinition[];
  implementers: Implementer[];
  local: boolean;
};
type Check = (schema: Schema, report: Report, batch: Scope) => void;
type Implementer = ObjectType | Interface;

const reserved = (name: string): boolean => name.startsWith('__');
const deprecated = (node: Parameters<typeof hasDirective>[0]): boolean =>
  hasDirective(node, 'deprecated');
const knownLocations = new Set<string>(directiveLocations);

function itemName(item: string | { readonly name: string }) {
  return typeof item === 'string' ? item : item.name;
}

function duplicateNames(
  names: readonly (string | { readonly name: string })[],
  report: (name: string) => void,
): void {
  if (names.length < 2) return;
  if (names.length <= 8) {
    for (let i = 1; i < names.length; i++) {
      const name = itemName(names[i]);
      for (let j = 0; j < i; j++) {
        if (itemName(names[j]) === name) {
          report(name);
          break;
        }
      }
    }
    return;
  }
  const seen = new Set<string>();
  for (const item of names) {
    const name = itemName(item);
    if (seen.has(name)) report(name);
    else seen.add(name);
  }
}

function uniqueMembers(
  subject: string,
  members: (node: TypeSystemDefinition) => readonly { readonly name: string }[] | undefined,
): Check {
  return (_schema, report, batch) => {
    for (const node of batch.declarations) {
      if (node.kind === Kind.Schema || node.extension) continue;
      const values = members(node);
      if (values && values.length > 1) {
        duplicateNames(values, name =>
          report('Duplicate ' + subject + '.', node.name + '.' + name),
        );
      }
    }
  };
}

function requireMembers(message: string, count: (type: NamedType) => number | undefined): Check {
  return (_schema, report, batch) => {
    for (const type of batch.types.values()) if (count(type) === 0) report(message, type.name);
  };
}

function argumentSite(owner: string, field: string | null, name: string): string {
  return (field === null ? '@' + owner : owner + '.' + field) + '(' + name + ':)';
}

export function sameType(left: TypeRef, right: TypeRef): boolean {
  while (left !== right) {
    if (left.kind === Kind.NamedType) {
      return right.kind === Kind.NamedType && left.name === right.name;
    }
    if (right.kind !== left.kind) return false;
    left = left.type;
    right = right.type;
  }
  return true;
}

export function isSubtype(schema: Schema, actual: TypeRef, expected: TypeRef): boolean {
  while (actual.kind !== Kind.NamedType) {
    if (actual === expected) return true;
    if (actual.kind === Kind.NonNullType) {
      if (expected.kind === Kind.NonNullType) expected = expected.type;
    } else {
      if (expected.kind !== Kind.ListType) return false;
      expected = expected.type;
    }
    actual = actual.type;
  }

  if (expected.kind !== Kind.NamedType) return false;
  if (actual.name === expected.name) return true;

  const child = schema.types.get(actual.name);
  const parent = schema.types.get(expected.name);
  if (
    parent?.kind === Kind.InterfaceType &&
    (child?.kind === Kind.ObjectType || child?.kind === Kind.InterfaceType)
  ) {
    return child.interfaces.includes(parent.name);
  }
  return (
    parent?.kind === Kind.UnionType &&
    child?.kind === Kind.ObjectType &&
    parent.members.includes(child.name)
  );
}

const buildCodes = [
  'schemaDefinitionUnique',
  'directiveNamesUnique',
  'typeNamesUnique',
  'rootOperationUnique',
  'extensionTargetDefined',
  'extensionTargetKind',
  'extensionItemsUnique',
  'extensionItemsNew',
  'extensionInterfacesNew',
  'extensionDirectivesNotReapplied',
  'extensionOneOf',
  'directiveExtensionDefined',
  'directiveExtensionNotReapplied',
  'directiveExtensionUsesPrevious',
] as const;

type Family = {
  run(
    schema: Schema,
    selected: ReadonlySet<string> | null,
    errors: SchemaError[],
    batch: Scope,
  ): void;
};

function error(code: string, message: string, coordinate?: string): SchemaError {
  return coordinate === undefined ? { code, message } : { code, message, coordinate };
}

function family<const Codes extends readonly string[]>(
  codes: Codes,
  visit: (
    schema: Schema,
    reports: Partial<Record<NoInfer<Codes[number]>, Report>>,
    batch: Scope,
  ) => void,
): Record<Codes[number], Family> {
  const group: Family = {
    run(schema, selected, errors, batch) {
      const reports: Partial<Record<Codes[number], Report>> = {};
      const buckets: SchemaError[][] = [];
      for (let index = 0; index < codes.length; index++) {
        const code: Codes[number] = codes[index];
        if (!selected || selected.has(code)) {
          reports[code] = (message, coordinate) => {
            (buckets[index] ??= []).push(error(code, message, coordinate));
          };
        }
      }
      visit(schema, reports, batch);
      for (const bucket of buckets) if (bucket) for (const issue of bucket) errors.push(issue);
    },
  };
  return Object.fromEntries(codes.map(code => [code, group])) as Record<Codes[number], Family>;
}

const schemaChecks = {
  ...family(['typeNameNotBuiltin', 'typeNameReserved'], (schema, report, batch) => {
    let reservedScalars: Set<string> | undefined;
    for (const node of batch.declarations) {
      if (node.kind === Kind.Schema || node.kind === Kind.DirectiveDefinition) continue;
      if (report.typeNameNotBuiltin && standardTypes.has(node.name)) {
        const scalar = scalarNames.has(node.name);
        if (scalar && !reservedScalars && schema.buildErrors.length) {
          reservedScalars = new Set();
          for (const issue of schema.buildErrors) {
            if (issue.code === 'typeNameNotBuiltin' && issue.coordinate) {
              reservedScalars.add(issue.coordinate);
            }
          }
        }
        if (!scalar || !reservedScalars?.has(node.name)) {
          report.typeNameNotBuiltin(
            scalar ? 'A built-in scalar name is reserved.' : 'A built-in type name is reserved.',
            node.name,
          );
        }
      }
      if (report.typeNameReserved && reserved(node.name)) {
        report.typeNameReserved('Type names cannot begin with "__".', node.name);
      }
    }
  }),
  directiveNameReserved(schema, report) {
    for (const directive of schema.directives.values()) {
      if (reserved(directive.name)) {
        report('Directive names cannot begin with "__".', '@' + directive.name);
      }
    }
  },
  queryRootProvided(schema, report) {
    if (schema.roots.query === undefined) report('The schema must provide a query root.');
  },
  rootTypesAreObjects(schema, report) {
    for (const [operation, name] of Object.entries(schema.roots)) {
      if (schema.types.get(name)?.kind !== Kind.ObjectType) {
        report('The ' + operation + ' root must be an object type.', name);
      }
    }
  },
  rootTypesDifferent(schema, report) {
    duplicateNames(Object.values(schema.roots), name =>
      report('Root operation types must be different.', name),
    );
  },
  schemaExtensionDefined(schema, report) {
    const facts = definitionFacts(schema);
    if (
      facts?.groups?.has('') &&
      !facts.schema &&
      schema.types.get('Query')?.kind !== Kind.ObjectType
    ) {
      report('A schema extension requires a previous schema.');
    }
  },
} satisfies Record<string, Check | Family>;

const typeChecks = {
  fieldsDefined(_schema, report, batch) {
    for (const type of batch.implementers) {
      if (!type.fields.length) {
        report('An object or interface must define at least one field.', type.name);
      }
    }
  },
  fieldNamesUnique: uniqueMembers('field', node =>
    node.kind === Kind.ObjectType || node.kind === Kind.InterfaceType ? node.fields : undefined,
  ),
  ...family(
    [
      'fieldNameReserved',
      'fieldOutputType',
      'argNameReserved',
      'argNamesUnique',
      'argInputType',
      'requiredArgNotDeprecated',
      'argDefaultCompatible',
    ],
    (schema, report, batch) => {
      function check(args: readonly InputValueDefinition[], owner: string, field: string | null) {
        if (report.argNamesUnique && args.length > 1) {
          duplicateNames(args, name =>
            report.argNamesUnique!('Duplicate argument.', argumentSite(owner, field, name)),
          );
        }
        for (const arg of args) {
          if (report.argNameReserved && reserved(arg.name)) {
            report.argNameReserved(
              'Argument names cannot begin with "__".',
              argumentSite(owner, field, arg.name),
            );
          }
          const input =
            (report.argInputType || (report.argDefaultCompatible && arg.defaultValue !== null)) &&
            inputType(schema, arg.type);
          if (report.argInputType && !input) {
            report.argInputType(
              'Argument type "' + unwrapType(arg.type) + '" is not a defined input type.',
              argumentSite(owner, field, arg.name),
            );
          }
          if (report.requiredArgNotDeprecated && isRequired(arg) && deprecated(arg)) {
            report.requiredArgNotDeprecated(
              'A required argument cannot be deprecated.',
              argumentSite(owner, field, arg.name),
            );
          }
          if (
            report.argDefaultCompatible &&
            arg.defaultValue !== null &&
            input &&
            !acceptsConstant(schema, arg.type, arg.defaultValue)
          ) {
            report.argDefaultCompatible(
              'The argument default is incompatible with its type.',
              argumentSite(owner, field, arg.name),
            );
          }
        }
      }
      const checkArgs =
        report.argNameReserved ||
        report.argNamesUnique ||
        report.argInputType ||
        report.requiredArgNotDeprecated ||
        report.argDefaultCompatible;
      for (const type of batch.local ? batch.sites : batch.implementers) {
        if (type.kind !== Kind.ObjectType && type.kind !== Kind.InterfaceType) continue;
        for (const field of type.fields) {
          if (report.fieldNameReserved && reserved(field.name)) {
            report.fieldNameReserved(
              'Field names cannot begin with "__".',
              type.name + '.' + field.name,
            );
          }
          if (report.fieldOutputType && !outputType(schema, field.type)) {
            report.fieldOutputType(
              'Field type "' + unwrapType(field.type) + '" is not a defined output type.',
              type.name + '.' + field.name,
            );
          }
          if (checkArgs && field.arguments.length) check(field.arguments, type.name, field.name);
        }
      }
      if (checkArgs && !batch.local) {
        for (const directive of schema.directives.values()) {
          if (directive.arguments.length) check(directive.arguments, directive.name, null);
        }
      }
    },
  ),
  ...family(
    ['implementsUnique', 'implementsInterfaces', 'implementsItself'],
    (schema, report, batch) => {
      const unique = report.implementsUnique;
      for (const type of batch.implementers) {
        if (unique && type.kind === Kind.InterfaceType) {
          duplicateNames(type.interfaces, name =>
            unique('Duplicate implemented interface ' + name + '.', type.name),
          );
        }
        if (report.implementsInterfaces) {
          for (const name of type.interfaces) {
            if (schema.types.get(name)?.kind !== Kind.InterfaceType) {
              report.implementsInterfaces(
                'Implemented type ' + name + ' must be a defined interface.',
                type.name,
              );
            }
          }
        }
        if (
          report.implementsItself &&
          type.kind === Kind.InterfaceType &&
          type.interfaces.includes(type.name)
        ) {
          report.implementsItself('An interface cannot implement itself.', type.name);
        }
      }
      if (unique) {
        for (const node of batch.sites) {
          if (node.kind === Kind.ObjectType) {
            duplicateNames(node.interfaces, name =>
              unique('Duplicate implemented interface ' + name + '.', node.name),
            );
          }
        }
      }
    },
  ),
  implTransitive(schema, report, batch) {
    // NOTE(@kitten): In a valid hierarchy each parent has fewer ancestors.
    const owners = batch.implementers.filter(type => type.interfaces.length);
    owners.sort((a, b) => a.interfaces.length - b.interfaces.length);
    const proven = new Set<Interface>();
    const failures = new Map<Implementer, Map<string, string[]>>();
    for (const type of owners) {
      const names = new Set(type.interfaces);
      const parents: Interface[] = [];
      for (const name of names) {
        const target = schema.types.get(name);
        if (target?.kind === Kind.InterfaceType && target !== type && target.interfaces.length) {
          parents.push(target);
        }
      }

      parents.sort((a, b) => b.interfaces.length - a.interfaces.length);
      const covered = new Set<string>();
      let complete = true;
      for (const parent of parents) {
        if (covered.has(parent.name)) continue;
        const checked = proven.has(parent);
        if (!checked) complete = false;
        for (const name of parent.interfaces) {
          if (name === parent.name) continue;
          if (name === type.name || !names.has(name)) {
            let missing = failures.get(type);
            if (!missing) failures.set(type, (missing = new Map()));
            let requirements = missing.get(parent.name);
            if (!requirements) missing.set(parent.name, (requirements = []));
            requirements.push(name);
            complete = false;
          }
        }
        if (checked && !failures.get(type)?.has(parent.name)) {
          for (const name of parent.interfaces) covered.add(name);
        }
      }

      if (complete && type.kind === Kind.InterfaceType) proven.add(type);
    }

    if (failures.size) {
      for (const type of batch.implementers) {
        const missing = failures.get(type);
        if (!missing) continue;
        for (const parent of new Set(type.interfaces)) {
          for (const name of missing.get(parent) ?? EMPTY) {
            report(
              'Implementing ' + parent + ' also requires implementing ' + name + '.',
              type.name,
            );
          }
        }
      }
    }
  },
  ...family(
    [
      'implFieldProvided',
      'implArgProvided',
      'implArgInvariant',
      'implExtraArgOptional',
      'implFieldCovariant',
      'implDeprecation',
    ],
    (schema, report, batch) => {
      for (const type of batch.implementers) {
        for (const implemented of type.interfaces.length > 1
          ? new Set(type.interfaces)
          : type.interfaces) {
          const target = schema.types.get(implemented);
          if (target?.kind !== Kind.InterfaceType || target === type) continue;
          for (const expected of target.fieldMap.values()) {
            const field = type.fieldMap.get(expected.name);
            if (!field) {
              report.implFieldProvided?.(
                'Missing field "' + expected.name + '" required by interface ' + target.name + '.',
                type.name,
              );
              continue;
            }
            if (report.implArgProvided || report.implArgInvariant) {
              for (const arg of expected.argumentMap.values()) {
                const actual = field.argumentMap.get(arg.name);
                if (!actual) {
                  report.implArgProvided?.(
                    'Missing interface argument ' + arg.name + '.',
                    type.name + '.' + field.name,
                  );
                } else if (report.implArgInvariant && !sameType(actual.type, arg.type)) {
                  report.implArgInvariant(
                    'The argument must have the same type as the interface argument.',
                    argumentSite(type.name, field.name, arg.name),
                  );
                }
              }
            }
            if (report.implExtraArgOptional) {
              for (const arg of field.argumentMap.values()) {
                if (!expected.argumentMap.has(arg.name) && isRequired(arg)) {
                  report.implExtraArgOptional(
                    'An extra argument on an implementing field must be optional.',
                    argumentSite(type.name, field.name, arg.name),
                  );
                }
              }
            }
            if (report.implFieldCovariant && !isSubtype(schema, field.type, expected.type)) {
              report.implFieldCovariant(
                'The field must return a subtype of the interface field’s type.',
                type.name + '.' + field.name,
              );
            }
            if (report.implDeprecation && deprecated(field) && !deprecated(expected)) {
              report.implDeprecation(
                'A deprecated field must implement a deprecated interface field.',
                type.name + '.' + field.name,
              );
            }
          }
        }
      }
    },
  ),
  unionMembersDefined: requireMembers('A union must define at least one member.', type =>
    type.kind === Kind.UnionType ? type.members.length : undefined,
  ),
  ...family(['unionMembersUnique', 'unionMembersObjects'], (schema, report, batch) => {
    for (const node of batch.sites) {
      if (node.kind !== Kind.UnionType) continue;
      const unique = report.unionMembersUnique;
      if (unique && !node.extension) {
        duplicateNames(node.members, name =>
          unique('Duplicate union member ' + name + '.', node.name),
        );
      }
      if (report.unionMembersObjects) {
        for (const name of node.members) {
          if (schema.types.get(name)?.kind !== Kind.ObjectType) {
            report.unionMembersObjects(
              'Union member ' + name + ' must be a defined object type.',
              node.name,
            );
          }
        }
      }
    }
  }),
  enumValuesDefined: requireMembers('An enum must define at least one value.', type =>
    type.kind === Kind.EnumType ? type.values.length : undefined,
  ),
  enumValuesUnique: uniqueMembers('enum value', node =>
    node.kind === Kind.EnumType ? node.values : undefined,
  ),
  enumValueNameReserved(_schema, report, batch) {
    for (const type of batch.types.values()) {
      if (type.kind !== Kind.EnumType) continue;
      for (const value of type.values) {
        if (reserved(value.name)) {
          report('Enum value names cannot begin with "__".', type.name + '.' + value.name);
        }
      }
    }
  },
  inputFieldsDefined: requireMembers('An input object must define at least one field.', type =>
    type.kind === Kind.InputObjectType ? type.fields.length : undefined,
  ),
  inputFieldNamesUnique: uniqueMembers('input field', node =>
    node.kind === Kind.InputObjectType ? node.fields : undefined,
  ),
  ...family(
    [
      'inputFieldNameReserved',
      'inputFieldInputType',
      'requiredInputFieldNotDeprecated',
      'inputFieldDefaultCompatible',
      'oneOfFieldNullable',
      'oneOfFieldNoDefault',
    ],
    (schema, report, batch) => {
      for (const type of batch.types.values()) {
        if (type.kind !== Kind.InputObjectType) continue;
        const oneOf = type.isOneOf;
        for (const field of type.fields) {
          if (report.inputFieldNameReserved && reserved(field.name)) {
            report.inputFieldNameReserved(
              'Input field names cannot begin with "__".',
              type.name + '.' + field.name,
            );
          }
          if (
            report.inputFieldInputType ||
            (report.inputFieldDefaultCompatible && field.defaultValue !== null)
          ) {
            if (!inputType(schema, field.type)) {
              report.inputFieldInputType?.(
                'Input field type "' + unwrapType(field.type) + '" is not a defined input type.',
                type.name + '.' + field.name,
              );
            } else if (
              report.inputFieldDefaultCompatible &&
              field.defaultValue !== null &&
              !acceptsConstant(schema, field.type, field.defaultValue)
            ) {
              report.inputFieldDefaultCompatible(
                'The input field default is incompatible with its type.',
                type.name + '.' + field.name,
              );
            }
          }
          if (report.requiredInputFieldNotDeprecated && isRequired(field) && deprecated(field)) {
            report.requiredInputFieldNotDeprecated(
              'A required input field cannot be deprecated.',
              type.name + '.' + field.name,
            );
          }
          if (oneOf) {
            if (field.type.kind === Kind.NonNullType) {
              report.oneOfFieldNullable?.(
                'A OneOf field must be nullable.',
                type.name + '.' + field.name,
              );
            }
            if (field.defaultValue !== null) {
              report.oneOfFieldNoDefault?.(
                'A OneOf field cannot have a default.',
                type.name + '.' + field.name,
              );
            }
          }
        }
      }
    },
  ),
  inputObjectUnbreakableCycle(schema, report, batch) {
    for (const type of uninhabitableInputs(schema, batch.types)) {
      report('An input object must admit a finite value.', type.name);
    }
  },
  inputObjectDefaultValueCycle(schema, report, batch) {
    for (const coordinate of cyclicDefaults(schema, batch.types)) {
      report('The input field default expands recursively.', coordinate);
    }
  },
} satisfies Record<string, Check | Family>;

const checks = {
  ...schemaChecks,
  ...typeChecks,
  ...family(['directiveLocationsDefined', 'directiveLocationKnown'], (schema, report) => {
    for (const directive of schema.directives.values()) {
      if (!directive.locations.length) {
        report.directiveLocationsDefined?.(
          'A directive must declare at least one location.',
          '@' + directive.name,
        );
      }
      if (report.directiveLocationKnown) {
        for (const location of directive.locations) {
          if (!knownLocations.has(location)) {
            report.directiveLocationKnown(
              'Unknown directive location ' + location + '.',
              '@' + directive.name,
            );
          }
        }
      }
    }
  }),
  directiveUsesItself(_schema, report, batch) {
    for (const node of batch.declarations) {
      if (node.kind !== Kind.DirectiveDefinition) continue;
      if (visitDirectives(node, uses => uses.some(use => use.name === node.name))) {
        report('A directive definition cannot apply itself.', '@' + node.name);
      }
    }
  },
  directiveReferencesItselfIndirectly(schema, report, batch) {
    const cyclic = directiveCycles(schema, batch.declarations);
    for (const node of batch.declarations) {
      if (node.kind !== Kind.DirectiveDefinition) continue;
      if (cyclic(node.name)) {
        report('The directive definition references itself indirectly.', '@' + node.name);
      }
    }
  },
  directiveExtensionReferencesPrevious(schema, report, batch) {
    const cyclic = directiveCycles(schema);
    for (let i = batch.declarations.length; i < batch.sites.length; i++) {
      const node = batch.sites[i];
      if (node.kind !== Kind.DirectiveDefinition) continue;
      for (const use of node.directives) {
        if (use.name !== node.name && cyclic(node.name, use.name)) {
          report('The extension indirectly references the directive it extends.', '@' + node.name);
        }
      }
    }
  },
  ...family(
    [
      'directivesDefined',
      'directiveLocationsValid',
      'directiveNotRepeated',
      'appliedDirectiveArguments',
    ],
    (schema, reports, batch) => {
      const {
        directivesDefined,
        directiveLocationsValid,
        directiveNotRepeated,
        appliedDirectiveArguments,
      } = reports;
      for (const node of batch.sites) {
        visitDirectives(node, (directives, location, member, argument) => {
          if (directiveNotRepeated && directives.length > 1) {
            duplicateNames(directives, name => {
              if (schema.directives.get(name)?.repeatable === false) {
                directiveNotRepeated(
                  '@' + name + ' is not repeatable.',
                  siteCoordinate(node, member, argument),
                );
              }
            });
          }
          for (const use of directives) {
            const definition = schema.directives.get(use.name);
            if (!definition) {
              directivesDefined?.(
                'Undefined directive @' + use.name + '.',
                siteCoordinate(node, member, argument),
              );
              continue;
            }
            if (directiveLocationsValid && !definition.locations.includes(location)) {
              directiveLocationsValid(
                '@' + use.name + ' cannot be applied at ' + location + '.',
                siteCoordinate(node, member, argument),
              );
            }
            if (appliedDirectiveArguments && !directiveArgumentsFit(schema, definition, use)) {
              appliedDirectiveArguments(
                'Invalid arguments for @' + use.name + '.',
                siteCoordinate(node, member, argument),
              );
            }
          }
          return false;
        });
      }
    },
  ),
  specifiedByNotBuiltin(_schema, report, batch) {
    for (const node of batch.declarations) {
      if (
        node.kind === Kind.ScalarType &&
        scalarNames.has(node.name) &&
        hasDirective(node, 'specifiedBy')
      ) {
        report('A built-in scalar cannot use @specifiedBy.', node.name);
      }
    }
  },
} satisfies Record<string, Check | Family>;

type CheckName = keyof typeof checks;
const typeCheckNames = Object.keys(typeChecks) as CheckName[];
const checkNames = Object.keys(checks) as CheckName[];

/** The name of an individual schema validation check. */
export type SchemaValidationRule = CheckName | (typeof buildCodes)[number];
/** The rule names accepted by `validateSchema`. */
export const schemaValidationRules: readonly SchemaValidationRule[] = [
  ...buildCodes,
  ...checkNames,
];

export function checkSchema(
  schema: Schema,
  rules?: readonly SchemaValidationRule[],
  changes?: Batch,
): readonly SchemaError[] {
  const selected = rules === undefined ? null : new Set(rules);
  const errors = schema.buildErrors.filter(
    error => selected === null || selected.has(error.code as SchemaValidationRule),
  );
  const types = changes?.types ?? schema.types;
  const nodes = changes?.sites ?? declarations(schema);
  let sites = nodes;
  if (!changes && definitionFacts(schema)?.groups) {
    const all = nodes.slice();
    forEachExtension(schema, node => all.push(node));
    sites = all;
  }
  const implementers: Implementer[] = [];
  for (const type of types.values()) {
    if (
      (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) &&
      !isImplicit(schema, type)
    ) {
      implementers.push(type);
    }
  }

  const batch: Scope = { types, declarations: nodes, sites, implementers, local: !!changes };
  let previous: Family | undefined;
  for (const code of changes ? typeCheckNames : checkNames) {
    if (selected !== null && !selected.has(code)) continue;
    const check = checks[code];
    if (typeof check === 'function') {
      check(schema, (message, coordinate) => errors.push(error(code, message, coordinate)), batch);
    } else if (check !== previous) {
      check.run(schema, selected, errors, batch);
      previous = check;
    }
  }

  return errors.length ? errors : EMPTY;
}
