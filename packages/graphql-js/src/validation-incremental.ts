// @ref LLP 0011#dispatch-for-specified-validation-rules
import { Kind, type Directive, type SelectionSet } from '@gqqql/ast';
import { configured, on } from '@gqqql/validation/internal';

function guarded(directive: Directive): boolean {
  if (directive.name !== 'skip' && directive.name !== 'include') return false;
  const condition = directive.arguments.find(arg => arg.name === 'if')?.value;
  return condition?.kind !== Kind.Boolean || condition.value === (directive.name === 'skip');
}

export const incrementalDeliveryRule = configured(
  on([Kind.Operation, Kind.Directive], context => {
    let labels: Set<string> | undefined;

    type Scope = 'root' | 'subscriptionRoot' | 'nested';
    let seen: Partial<Record<Scope, Set<string>>> = {};

    function checkSelections(set: SelectionSet, subscription: boolean) {
      // NOTE(@kitten): Guarded subscription roots still forbid incremental directives, but their fields need no descent.
      const pending: { set: SelectionSet; scope: Scope }[] = [
        { set, scope: subscription ? 'subscriptionRoot' : 'root' },
      ];
      let reported: Set<Directive> | undefined;
      while (pending.length) {
        const { set, scope } = pending.pop()!;
        for (const selection of set.selections) {
          const descend = scope !== 'root' && !selection.directives.some(guarded);
          if (!descend && scope === 'nested') continue;
          for (const directive of selection.directives) {
            const { name } = directive;
            if ((name !== 'stream' && name !== 'defer') || reported?.has(directive)) continue;
            if (scope === 'nested') {
              const condition = directive.arguments.find(arg => arg.name === 'if')?.value;
              if (condition && (condition.kind !== Kind.Boolean || !condition.value)) continue;
              context.report('Directive @' + name + ' must be disabled in a subscription.');
            } else {
              context.report(
                'Directive @' +
                  name +
                  ' cannot be used on a mutation or subscription root selection.',
              );
            }
            (reported ??= new Set()).add(directive);
          }

          if (selection.kind === Kind.Field) {
            if (descend && selection.selectionSet) {
              pending.push({ set: selection.selectionSet, scope: 'nested' });
            }
            continue;
          }
          const next = descend ? scope : 'root';
          if (selection.kind === Kind.InlineFragment) {
            pending.push({ set: selection.selectionSet, scope: next });
          } else {
            const visited = (seen[next] ??= new Set());
            if (visited.has(selection.name)) continue;
            visited.add(selection.name);
            const fragment = context.fragments.get(selection.name);
            if (fragment) pending.push({ set: fragment.selectionSet, scope: next });
          }
        }
      }
      if (reported) seen = {};
    }

    return node => {
      if (node.kind === Kind.Operation) {
        if (node.operation !== 'query') {
          checkSelections(node.selectionSet, node.operation === 'subscription');
        }
        return;
      }
      if (node.name !== 'stream' && node.name !== 'defer') return;

      const label = node.arguments.find(arg => arg.name === 'label')?.value;
      if (label?.kind === Kind.Variable) {
        context.report(
          'An incremental directive label must be a string literal.',
          '@' + node.name + '(label:)',
        );
      } else if (label?.kind === Kind.String) {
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
          const parent = context.parent?.parentType;
          context.report(
            'Directive @stream requires a list field.',
            parent && !field.name.startsWith('__') ? parent.name + '.' + field.name : undefined,
          );
        }
      }
    };
  }),
);
