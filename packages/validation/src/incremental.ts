// @ref LLP 0010#scope
import { Kind, type SelectionSet, type Directive, type TypeRef, type Value } from '@gqqql/ast';
import { requiresIncrementalDelivery } from '@gqqql/ast/internal';
import { replay, summarize, type Summary } from './selection-errors';
import { checkIncrementalLabel } from './admission';
import { frameOwner, on } from './context';

function argument(directive: Directive, name: string): Value | undefined {
  return directive.arguments.find(arg => arg.name === name)?.value;
}

export const incrementalDelivery = on([Kind.Operation, Kind.Directive], context => {
  let labels: Set<string> | undefined;
  let incrementalSelections: boolean | undefined;
  const labelLimit = context.incrementalLabelLimit ?? Infinity;

  type Violation = { readonly directive: Directive; readonly isRoot: boolean };
  const fragments: Map<string, Summary<Violation>>[] = [];

  function isBooleanType(type: TypeRef): boolean {
    const inner = type.kind === Kind.NonNullType ? type.type : type;
    return inner.kind === Kind.NamedType && inner.name === 'Boolean';
  }

  function conditionDisabled(directive: Directive, condition: Value | undefined): boolean {
    const def = context.schema.directives
      .get(directive.name)
      ?.arguments.find(arg => arg.name === 'if');
    const booleanIf = def === undefined || isBooleanType(def.type);
    if (condition) {
      return (
        condition.kind === Kind.Variable ||
        (booleanIf && (condition.kind !== Kind.Boolean || !condition.value))
      );
    }
    return booleanIf && def?.defaultValue?.kind === Kind.Boolean && !def.defaultValue.value;
  }

  function checkOperation(root: SelectionSet, subscription: boolean): void {
    const operation: Summary<Violation> = { steps: [] };
    summarize(
      { set: root, isRoot: true, conditional: false },
      operation,
      ({ set, isRoot, conditional }, _summary, inline, spread, error) => {
        for (const selection of set.selections) {
          let guarded = conditional;
          for (const directive of selection.directives) {
            if (directive.name === 'skip' || directive.name === 'include') {
              const condition = argument(directive, 'if');
              guarded ||=
                condition?.kind !== Kind.Boolean || condition.value === (directive.name === 'skip');
            }
          }

          if (!isRoot && guarded) continue;
          for (const directive of selection.directives) {
            if (directive.name !== 'defer' && directive.name !== 'stream') continue;
            if (!isRoot && conditionDisabled(directive, argument(directive, 'if'))) continue;
            error({ directive, isRoot });
          }
          if (selection.kind === Kind.FragmentSpread) {
            const state = Number(subscription) * 4 + Number(isRoot) * 2 + Number(guarded);
            const summaries = (fragments[state] ??= new Map());
            const child = summaries.get(selection.name);
            if (child) spread(child);
            else {
              const fragment = context.fragments.get(selection.name);
              if (!fragment) continue;
              const summary: Summary<Violation> = { steps: [] };
              summaries.set(selection.name, summary);
              spread(summary, { set: fragment.selectionSet, isRoot, conditional: guarded });
            }
          } else if (
            selection.selectionSet &&
            (selection.kind === Kind.InlineFragment || subscription)
          ) {
            inline({
              set: selection.selectionSet,
              isRoot: isRoot && selection.kind === Kind.InlineFragment,
              conditional: guarded,
            });
          }
        }
      },
    );
    let reported: Set<Directive> | undefined;
    replay(operation, ({ directive, isRoot }) => {
      if (reported?.has(directive)) return;
      (reported ??= new Set()).add(directive);
      context.report(
        'Directive @' +
          directive.name +
          (isRoot
            ? ' cannot be used on a mutation or subscription root selection.'
            : ' must be disabled in a subscription.'),
      );
    });
  }

  return node => {
    if (
      node.kind === Kind.Operation &&
      node.operation !== 'query' &&
      (incrementalSelections ??= requiresIncrementalDelivery(context.document))
    ) {
      checkOperation(node.selectionSet, node.operation === 'subscription');
    }
    if (node.kind === Kind.Directive && (node.name === 'defer' || node.name === 'stream')) {
      const label = argument(node, 'label');
      if (label?.kind === Kind.Variable) {
        context.report(
          'An incremental directive label must be a string literal.',
          '@' + node.name + '(label:)',
        );
      } else if (label?.kind === Kind.String) {
        checkIncrementalLabel(label.value, labelLimit);
        if (labels?.has(label.value)) {
          context.report(
            'Incremental directive labels must be unique.',
            '@' + node.name + '(label:)',
          );
        }
        (labels ??= new Set()).add(label.value);
      }
      const field = context.parent?.field;
      if (node.name === 'stream' && field) {
        const type = field.type.kind === Kind.NonNullType ? field.type.type : field.type;
        if (type.kind !== Kind.ListType) {
          context.report('Directive @stream requires a list field.', frameOwner(context.parent));
        }
      }
    }
  };
});
