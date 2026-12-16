import { replay, summarize, type Summary } from './selection-errors';
import { EMPTY, Kind, type Node } from '@gqqql/ast';
import {
  isCompositeType,
  rootType,
  hasPossibleType,
  possibleTypes,
  unwrapType,
} from '@gqqql/schema/internal';
import {
  documentName,
  duplicateSupplied,
  findSupplied,
  fragmentVariables,
  frameOwner,
  reportLeafShape,
  reportUnknownField,
  on,
} from './context';

export const executableDefinitions = on([Kind.Document], context => () => {
  if (context.executableDocument !== context.document) {
    context.report('A request document may contain only executable definitions.');
  }
});

export const operationTypeExistence = on([Kind.Operation], context => node => {
  if (!rootType(context.schema, node.operation)) {
    context.report('The schema has no ' + node.operation + ' root.');
  }
});

export const operationNameUniqueness = on([Kind.Operation], context => {
  const names = context.multipleNamedOperations && new Set<string>();
  return node => {
    if (!names || node.name === null) return;
    if (names.has(node.name)) {
      context.report('Duplicate operation name ' + documentName(node.name) + '.');
    }
    names.add(node.name);
  };
});

export const loneAnonymousOperation = on([Kind.Document], context => () => {
  if (context.loneAnonymousViolation) {
    context.report('An anonymous operation must be the only operation.');
  }
});

interface RootSummary extends Summary<string> {
  key?: string | null;
}

function addRootKey(summary: RootSummary, key: string | null | undefined) {
  const previous = summary.key;
  if (previous === undefined) summary.key = key;
  else if (key !== undefined && previous !== key) summary.key = null;
  return previous !== summary.key;
}

export const singleRootField = on([Kind.Operation], context => {
  let fragments: Map<string, RootSummary> | undefined;
  return node => {
    if (node.operation !== 'subscription') return;

    const root = rootType(context.schema, 'subscription');
    if (!root) return;

    const operation: RootSummary = { steps: [] };
    summarize(
      node.selectionSet,
      operation,
      (set, summary, inline, spread, error) => {
        for (const selection of set.selections) {
          if (
            selection.directives.some(
              directive => directive.name === 'skip' || directive.name === 'include',
            )
          ) {
            error('A subscription root selection cannot use @skip or @include.');
          }
          if (selection.kind === Kind.Field) {
            addRootKey(summary, selection.alias ?? selection.name);
            if (selection.name.startsWith('__')) {
              error('A subscription root field cannot be a meta-field.');
            }
            continue;
          }

          if (selection.kind === Kind.FragmentSpread) {
            const child = fragments?.get(selection.name);
            if (child) {
              spread(child);
              continue;
            }
          }
          const fragment =
            selection.kind === Kind.FragmentSpread
              ? context.fragments.get(selection.name)
              : selection;
          if (!fragment) continue;

          const condition = fragment.typeCondition;
          if (
            condition !== null &&
            !hasPossibleType(possibleTypes(context.schema, condition), root)
          ) {
            continue;
          }
          if (fragment.kind === Kind.InlineFragment) inline(fragment.selectionSet);
          else {
            const child: RootSummary = { steps: [] };
            (fragments ??= new Map()).set(fragment.name, child);
            spread(child, fragment.selectionSet);
          }
        }
      },
      (parent, child) => addRootKey(parent, child.key),
    );

    replay(operation, message => context.report(message));
    if (typeof operation.key !== 'string') {
      context.report('A subscription must select exactly one root response field.');
    }
  };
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
      reportLeafShape(
        node,
        isCompositeType(type),
        frameOwner(context.frame),
        context.report.bind(context),
      );
    }
  }
});

export const argumentNames = on([Kind.Argument], context => node => {
  if (!context.frame.input) {
    const parent = context.parent;
    if (parent?.field || parent?.directive) {
      context.report('Unknown argument ' + documentName(node.name) + '.', frameOwner(parent));
    } else if (parent?.node.kind === Kind.FragmentSpread) {
      const target = context.fragments.get(parent.node.name);
      if (target && !fragmentVariables(context, target)?.byName.has(node.name)) {
        context.report(
          'Unknown argument ' +
            documentName(node.name) +
            ' on fragment ' +
            documentName(target.name) +
            '.',
        );
      }
    }
  }
});

export const argumentUniqueness = on(
  [Kind.Field, Kind.Directive, Kind.FragmentSpread],
  context => node => {
    if (node.arguments.length < 2) return;
    for (const name of duplicateSupplied(context.frame, node.arguments)) {
      context.report(
        'Duplicate argument name ' + documentName(name) + '.',
        frameOwner(context.frame),
      );
    }
  },
);

export const requiredArguments = on(
  [Kind.Field, Kind.Directive, Kind.FragmentSpread],
  context => node => {
    const target = node.kind === Kind.FragmentSpread && context.fragments.get(node.name);
    const definitions = target
      ? fragmentVariables(context, target)?.required
      : (context.frame.field ?? context.frame.directive)?.arguments;
    const args = node.arguments;
    for (const arg of definitions ?? EMPTY) {
      if (!target && (arg.type.kind !== Kind.NonNullType || arg.defaultValue !== null)) continue;
      const value = findSupplied(context.frame, args, arg.name);
      if (value && value.kind !== Kind.Null) continue;
      if (node.kind === Kind.FragmentSpread) {
        context.report(
          'Required argument ' +
            documentName(arg.name) +
            ' on fragment ' +
            documentName(node.name) +
            ' must have a non-null value.',
        );
      } else {
        const coordinate = frameOwner(context.frame);
        context.report(
          'Required argument ' + arg.name + ' must have a non-null value.',
          coordinate === undefined ? undefined : coordinate + '(' + arg.name + ':)',
        );
      }
    }
  },
);

function location(node: Node): string | undefined {
  switch (node.kind) {
    case Kind.Operation:
      return node.operation.toUpperCase();
    case Kind.VariableDefinition:
      return 'VARIABLE_DEFINITION';
    case Kind.Field:
      return 'FIELD';
    case Kind.Fragment:
      return 'FRAGMENT_DEFINITION';
    case Kind.FragmentSpread:
      return 'FRAGMENT_SPREAD';
    case Kind.InlineFragment:
      return 'INLINE_FRAGMENT';
    default:
      return undefined;
  }
}

export const directivesAreDefined = on([Kind.Directive], context => node => {
  if (location(context.parent!.node) && !context.frame.directive) {
    context.report('Unknown directive @' + documentName(node.name) + '.');
  }
});

export const directivesAreInValidLocations = on([Kind.Directive], context => node => {
  if (context.frame.directive) {
    const site = context.parent && location(context.parent.node);
    if (site && !context.frame.directive.locations.includes(site)) {
      context.report(
        'Directive @' + documentName(node.name) + ' is not allowed on ' + site + '.',
        frameOwner(context.frame),
      );
    }
  }
});

export const directivesAreUniquePerLocation = on(
  [
    Kind.Operation,
    Kind.VariableDefinition,
    Kind.Field,
    Kind.Fragment,
    Kind.FragmentSpread,
    Kind.InlineFragment,
  ],
  context => node => {
    const { directives } = node;
    if (directives.length < 2) return;
    const seen = new Set<string>();
    for (const directive of directives) {
      const defined = context.schema.directives.get(directive.name);
      if (!defined || defined.repeatable) continue;
      if (seen.has(defined.name)) {
        context.report('Directive @' + defined.name + ' may appear only once.', '@' + defined.name);
      }
      seen.add(defined.name);
    }
  },
);

export const variableUniqueness = on([Kind.Operation, Kind.Fragment], context => node => {
  if (node.variables.length < 2) return;
  const names = new Set<string>();
  for (const { name } of node.variables) {
    if (names.has(name)) context.report('Duplicate variable name ' + documentName(name) + '.');
    names.add(name);
  }
});
