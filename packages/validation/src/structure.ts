import {
  EMPTY, Kind, type Argument, type FragmentSpread, type Directive as AppliedDirective, type Node,
  type SelectionSet,
} from '@gqqql/ast';
import { isCompositeType, rootType, possibleTypes, unwrapType } from '@gqqql/schema';
import { Next } from '@gqqql/visitor';
import { type RuleContext, type BuiltInValidationRule } from './context';

type Named = { readonly name: string };
type WithDirectives = { readonly directives: readonly AppliedDirective[] };

function uniqueItems<T extends Named>(context: RuleContext, items: readonly T[], subject: string, coordinate?: string) {
  if (items.length < 2) return;
  const names = new Set<string>();
  for (const { name } of items) {
    if (names.has(name)) context.report('Duplicate ' + subject + ' name ' + name + '.', coordinate);
    names.add(name);
  }
}

export const executableDefinitions: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Document && node.definitions.some(
      item => item.kind !== Kind.Operation && item.kind !== Kind.Fragment,
    )) context.report('A request document may contain only executable definitions.');
    return Next;
  },
});

export const operationTypeExistence: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Operation && !rootType(context.schema, node.operation)) {
      context.report('The schema has no ' + node.operation + ' root.');
    }
    return Next;
  },
});

export const operationNameUniqueness: BuiltInValidationRule = context => {
  const names = new Set<string>();
  return { enter(node) {
    if (node.kind === Kind.Operation && node.name !== null) {
      if (names.has(node.name)) context.report('Duplicate operation name ' + node.name + '.');
      names.add(node.name);
    }
    return Next;
  } };
};

export const loneAnonymousOperation: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Document) {
      const operations = node.definitions.filter(item => item.kind === Kind.Operation);
      if (operations.length > 1 && operations.some(item => item.name === null)) {
        context.report('An anonymous operation must be the only operation.');
      }
    }
    return Next;
  },
});

export const singleRootField: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Operation && node.operation === 'subscription') {
      const root = rootType(context.schema, 'subscription');
      if (!root) return Next;
      const keys = new Set<string>();
      const visited = new Set<string>();
      const pending = [node.selectionSet];
      while (pending.length) {
        const set = pending.pop()!;
        for (const selection of set.selections) {
          if (selection.directives.some(directive => directive.name === 'skip' || directive.name === 'include')) {
            context.report('A subscription root selection cannot use @skip or @include.');
          }
          if (selection.kind === Kind.Field) {
            keys.add(selection.alias ?? selection.name);
            if (selection.name.startsWith('__')) context.report('A subscription root field cannot be a meta-field.');
            continue;
          }

          let nested: SelectionSet;
          let condition: string | null;
          if (selection.kind === Kind.FragmentSpread) {
            if (visited.has(selection.name)) continue;
            visited.add(selection.name);
            const fragment = context.fragments.get(selection.name);
            if (!fragment) continue;
            nested = fragment.selectionSet;
            condition = fragment.typeCondition;
          } else {
            nested = selection.selectionSet;
            condition = selection.typeCondition;
          }
          if (condition === null || possibleTypes(context.schema, condition).includes(root)) pending.push(nested);
        }
      }
      if (keys.size !== 1) context.report('A subscription must select exactly one root response field.');
    }
    return Next;
  },
});

export const fieldSelections: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Field && context.frame.parentType && !context.frame.field) {
      const parent = context.frame.parentType;
      context.report('Field ' + node.name + ' is not defined on ' + parent.name + '.', parent.name);
    }
    return Next;
  },
});

export const leafFieldSelections: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Field && context.frame.field) {
      const type = context.schema.types.get(unwrapType(context.frame.field.type));
      if (type && isCompositeType(type) !== (node.selectionSet !== null)) {
        context.report(
          isCompositeType(type) ? 'Field ' + node.name + ' requires a selection set.' :
            'Leaf field ' + node.name + ' must not have a selection set.',
          context.frame.owner,
        );
      }
    }
    return Next;
  },
});

export const argumentNames: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Argument) {
      const parent = context.parent;
      const owner = parent?.field ?? parent?.directive;
      if (owner && !owner.argumentMap.has(node.name)) {
        context.report('Unknown argument ' + node.name + '.', parent?.owner);
      } else if (parent?.node.kind === Kind.FragmentSpread) {
        checkFragmentArgumentName(context, node, parent.node);
      }
    }
    return Next;
  },
});

function checkFragmentArgumentName(context: RuleContext, argument: Argument, spread: FragmentSpread) {
  const target = context.fragments.get(spread.name);
  if (target && !target.variables.some(variable => variable.name === argument.name)) {
    context.report('Unknown argument ' + argument.name + ' on fragment ' + target.name + '.');
  }
}

export const scheduledArgumentNames: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Argument && !context.frame.input) {
      const parent = context.parent;
      if (parent?.field || parent?.directive) {
        context.report('Unknown argument ' + node.name + '.', parent.owner);
      } else if (parent?.node.kind === Kind.FragmentSpread) {
        checkFragmentArgumentName(context, node, parent.node);
      }
    }
    return Next;
  },
});

export const argumentUniqueness: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Field || node.kind === Kind.Directive || node.kind === Kind.FragmentSpread) {
      uniqueItems(context, node.arguments, 'argument', context.frame.owner);
    }
    return Next;
  },
});

export const requiredArguments: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Field || node.kind === Kind.Directive) {
      const owner = context.frame.field ?? context.frame.directive;
      if (owner) {
        for (const arg of owner.arguments) {
          if (arg.type.kind !== Kind.NonNullType || arg.defaultValue !== null) continue;
          const supplied = node.arguments.find(item => item.name === arg.name);
          if (!supplied || supplied.value.kind === Kind.Null) {
            const coordinate = context.frame.owner;
            context.report('Required argument ' + arg.name + ' must have a non-null value.',
              coordinate === undefined ? undefined : coordinate + '(' + arg.name + ':)');
          }
        }
      }
    } else if (node.kind === Kind.FragmentSpread) {
      const target = context.fragments.get(node.name);
      for (const variable of target?.variables ?? EMPTY) {
        if (variable.type.kind !== Kind.NonNullType || variable.defaultValue !== null) continue;
        const supplied = node.arguments.find(argument => argument.name === variable.name);
        if (!supplied || supplied.value.kind === Kind.Null) {
          context.report('Required argument ' + variable.name + ' on fragment ' + node.name + ' must have a non-null value.');
        }
      }
    }
    return Next;
  },
});

function location(node: Node): string | undefined {
  switch (node.kind) {
    case Kind.Operation: return node.operation.toUpperCase();
    case Kind.VariableDefinition: return 'VARIABLE_DEFINITION';
    case Kind.Field: return 'FIELD';
    case Kind.Fragment: return 'FRAGMENT_DEFINITION';
    case Kind.FragmentSpread: return 'FRAGMENT_SPREAD';
    case Kind.InlineFragment: return 'INLINE_FRAGMENT';
    default: return undefined;
  }
}

export const directivesAreDefined: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Directive && location(context.parent!.node) && !context.frame.directive) {
      context.report('Unknown directive @' + node.name + '.');
    }
    return Next;
  },
});

export const directivesAreInValidLocations: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Directive && context.frame.directive) {
      const site = context.parent && location(context.parent.node);
      if (site && !context.frame.directive.locations.includes(site)) {
        context.report('Directive @' + node.name + ' is not allowed on ' + site + '.', context.frame.owner);
      }
    }
    return Next;
  },
});

export const directivesAreUniquePerLocation: BuiltInValidationRule = context => ({
  enter(node) {
    if (!location(node)) return Next;
    const { directives } = node as Node & WithDirectives;
    if (directives.length < 2) return Next;
    const seen = new Set<string>();
    for (const directive of directives) {
      const defined = context.schema.directives.get(directive.name);
      if (!defined || defined.repeatable) continue;
      if (seen.has(defined.name)) context.report('Directive @' + defined.name + ' may appear only once.', '@' + defined.name);
      seen.add(defined.name);
    }
    return Next;
  },
});

export const variableUniqueness: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Operation || node.kind === Kind.Fragment) {
      uniqueItems(context, node.variables, 'variable');
    }
    return Next;
  },
});
