import { EMPTY, Kind, type Node, type SelectionSet } from '@gqqql/ast';
import { isCompositeType, rootType, possibleTypes, unwrapType } from '@gqqql/schema/internal';
import { frameOwner, reportLeafShape, reportUnknownField, on, type RuleContext } from './context';

type Named = { readonly name: string };

function uniqueItems<T extends Named>(context: RuleContext, items: readonly T[], subject: string, coordinate?: string) {
  if (items.length < 2) return;
  const names = new Set<string>();
  for (const { name } of items) {
    if (names.has(name)) context.report('Duplicate ' + subject + ' name ' + name + '.', coordinate);
    names.add(name);
  }
}

export const executableDefinitions = on([Kind.Document], context => node => {
  if (node.definitions.some(
    item => item.kind !== Kind.Operation && item.kind !== Kind.Fragment,
  )) context.report('A request document may contain only executable definitions.');
});

export const operationTypeExistence = on([Kind.Operation], context => node => {
  if (!rootType(context.schema, node.operation)) {
    context.report('The schema has no ' + node.operation + ' root.');
  }
});

export const operationNameUniqueness = on([Kind.Operation], context => {
  const names = new Set<string>();
  return node => {
    if (node.name === null) return;
    if (names.has(node.name)) context.report('Duplicate operation name ' + node.name + '.');
    names.add(node.name);
  };
});

export const loneAnonymousOperation = on([Kind.Document], context => node => {
  const operations = node.definitions.filter(item => item.kind === Kind.Operation);
  if (operations.length > 1 && operations.some(item => item.name === null)) {
    context.report('An anonymous operation must be the only operation.');
  }
});

export const singleRootField = on([Kind.Operation], context => node => {
  if (node.operation === 'subscription') {
    const root = rootType(context.schema, 'subscription');
    if (!root) return;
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
});

export const fieldSelections = on([Kind.Field], context => node => {
  if (context.frame.parentType && !context.frame.field) {
    reportUnknownField(node.name, context.frame.parentType, context.report.bind(context));
  }
});

export const leafFieldSelections = on([Kind.Field], context => node => {
  if (context.frame.field) {
    const type = context.schema.types.get(unwrapType(context.frame.field.type));
    if (type && isCompositeType(type) !== (node.selectionSet !== null)) {
      reportLeafShape(node, isCompositeType(type), frameOwner(context.frame), context.report.bind(context));
    }
  }
});

export const argumentNames = on([Kind.Argument], context => node => {
  if (!context.frame.input) {
    const parent = context.parent;
    if (parent?.field || parent?.directive) {
      context.report('Unknown argument ' + node.name + '.', frameOwner(parent));
    } else if (parent?.node.kind === Kind.FragmentSpread) {
      const target = context.fragments.get(parent.node.name);
      if (target && !target.variables.some(variable => variable.name === node.name)) {
        context.report('Unknown argument ' + node.name + ' on fragment ' + target.name + '.');
      }
    }
  }
});

export const argumentUniqueness = on([Kind.Field, Kind.Directive, Kind.FragmentSpread], context => node => {
  if (node.arguments.length > 1) uniqueItems(context, node.arguments, 'argument', frameOwner(context.frame));
});

export const requiredArguments = on([Kind.Field, Kind.Directive, Kind.FragmentSpread], context => node => {
  if (node.kind === Kind.Field || node.kind === Kind.Directive) {
    const owner = context.frame.field ?? context.frame.directive;
    if (owner) {
      for (const arg of owner.arguments) {
        if (arg.type.kind !== Kind.NonNullType || arg.defaultValue !== null) continue;
        const supplied = node.arguments.find(item => item.name === arg.name);
        if (!supplied || supplied.value.kind === Kind.Null) {
          const coordinate = frameOwner(context.frame);
          context.report('Required argument ' + arg.name + ' must have a non-null value.',
            coordinate === undefined ? undefined : coordinate + '(' + arg.name + ':)');
        }
      }
    }
  } else {
    const target = context.fragments.get(node.name);
    for (const variable of target?.variables ?? EMPTY) {
      if (variable.type.kind !== Kind.NonNullType || variable.defaultValue !== null) continue;
      const supplied = node.arguments.find(argument => argument.name === variable.name);
      if (!supplied || supplied.value.kind === Kind.Null) {
        context.report('Required argument ' + variable.name + ' on fragment ' + node.name + ' must have a non-null value.');
      }
    }
  }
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

export const directivesAreDefined = on([Kind.Directive], context => node => {
  if (location(context.parent!.node) && !context.frame.directive) {
    context.report('Unknown directive @' + node.name + '.');
  }
});

export const directivesAreInValidLocations = on([Kind.Directive], context => node => {
  if (context.frame.directive) {
    const site = context.parent && location(context.parent.node);
    if (site && !context.frame.directive.locations.includes(site)) {
      context.report('Directive @' + node.name + ' is not allowed on ' + site + '.', frameOwner(context.frame));
    }
  }
});

export const directivesAreUniquePerLocation = on([
  Kind.Operation, Kind.VariableDefinition, Kind.Field, Kind.Fragment, Kind.FragmentSpread, Kind.InlineFragment,
], context => node => {
  const { directives } = node;
  if (directives.length < 2) return;
  const seen = new Set<string>();
  for (const directive of directives) {
    const defined = context.schema.directives.get(directive.name);
    if (!defined || defined.repeatable) continue;
    if (seen.has(defined.name)) context.report('Directive @' + defined.name + ' may appear only once.', '@' + defined.name);
    seen.add(defined.name);
  }
});

export const variableUniqueness = on([Kind.Operation, Kind.Fragment], context => node => {
  uniqueItems(context, node.variables, 'variable');
});
