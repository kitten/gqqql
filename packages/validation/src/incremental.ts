// @ref LLP 0010#scope
import { Kind, type SelectionSet, type Directive, type Value } from '@gqqql/ast';
import { requiresIncrementalDelivery } from '@gqqql/ast/internal';
import { checkIncrementalLabel } from './admission';
import { frameOwner, on } from './context';

function argument(directive: Directive, name: string): Value | undefined {
  return directive.arguments.find(arg => arg.name === name)?.value;
}

export const incrementalDelivery = on([Kind.Operation, Kind.Directive], context => {
  let labels: Set<string> | undefined;
  let incrementalSelections: boolean | undefined;
  const labelLimit = context.incrementalLabelLimit ?? Infinity;

  let visited: Map<string, number> | undefined;

  function checkOperation(root: SelectionSet, subscription: boolean): void {
    const queue = [{ set: root, isRoot: true, conditional: false }];
    const reported = new Set<Directive>();
    while (queue.length) {
      const { set, isRoot, conditional } = queue.pop()!;
      for (const selection of set.selections) {
        let guarded = conditional;
        for (const directive of selection.directives) {
          if (directive.name === 'skip' || directive.name === 'include') {
            const condition = argument(directive, 'if');
            guarded ||=
              condition?.kind !== Kind.Boolean || condition.value === (directive.name === 'skip');
          }
        }

        for (const directive of selection.directives) {
          if (directive.name !== 'defer' && directive.name !== 'stream') continue;
          if (reported.has(directive)) continue;
          const condition = argument(directive, 'if');
          if (isRoot) {
            context.report(
              'Directive @' +
                directive.name +
                ' cannot be used on a mutation or subscription root selection.',
            );
            reported.add(directive);
          } else if (
            subscription &&
            !guarded &&
            (condition === undefined || (condition.kind === Kind.Boolean && condition.value))
          ) {
            context.report('Directive @' + directive.name + ' must be disabled in a subscription.');
            reported.add(directive);
          }
        }
        if (selection.kind === Kind.FragmentSpread) {
          const state = 1 << (Number(subscription) * 4 + Number(isRoot) * 2 + Number(guarded));
          const seen = (visited ??= new Map()).get(selection.name) ?? 0;
          const fragment = context.fragments.get(selection.name);
          if (fragment && !(seen & state) && (isRoot || subscription)) {
            visited.set(selection.name, seen | state);
            queue.push({ set: fragment.selectionSet, isRoot, conditional: guarded });
          }
        } else if (
          selection.selectionSet &&
          (selection.kind === Kind.InlineFragment || subscription)
        ) {
          queue.push({
            set: selection.selectionSet,
            isRoot: isRoot && selection.kind === Kind.InlineFragment,
            conditional: guarded,
          });
        }
      }
    }
    if (reported.size) visited = undefined;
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
