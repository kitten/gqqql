// @ref LLP 0011#dispatch-for-specified-validation-rules
import { Kind, type Directive, type SelectionSet, type TypeRef, type Value } from '@gqqql/ast';
import { configured, on, replay, summarize, type Summary } from '@gqqql/validation/internal';

function guarded(directive: Directive): boolean {
  if (directive.name !== 'skip' && directive.name !== 'include') return false;
  const condition = directive.arguments.find(arg => arg.name === 'if')?.value;
  return condition?.kind !== Kind.Boolean || condition.value === (directive.name === 'skip');
}

export const incrementalDeliveryRule = configured(
  on([Kind.Operation, Kind.Directive], context => {
    let labels: Set<string> | undefined;

    type Scope = 'root' | 'subscriptionRoot' | 'nested';
    type Violation = { readonly directive: Directive; readonly nested: boolean };
    const fragments: Partial<Record<Scope, Map<string, Summary<Violation>>>> = {};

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

    function checkSelections(set: SelectionSet, scope: Scope) {
      const operation: Summary<Violation> = { steps: [] };
      summarize({ set, scope }, operation, ({ set, scope }, _summary, inline, spread, error) => {
        for (const selection of set.selections) {
          // NOTE(@kitten): Guarded subscription roots still forbid incremental directives.
          const descend = scope !== 'root' && !selection.directives.some(guarded);
          if (!descend && scope === 'nested') continue;
          for (const directive of selection.directives) {
            if (directive.name !== 'stream' && directive.name !== 'defer') continue;
            if (
              scope === 'nested' &&
              conditionDisabled(
                directive,
                directive.arguments.find(arg => arg.name === 'if')?.value,
              )
            ) {
              continue;
            }
            error({ directive, nested: scope === 'nested' });
          }

          if (selection.kind === Kind.Field) {
            if (descend && selection.selectionSet) {
              inline({ set: selection.selectionSet, scope: 'nested' });
            }
            continue;
          }
          const next = descend ? scope : 'root';
          if (selection.kind === Kind.InlineFragment) {
            inline({ set: selection.selectionSet, scope: next });
          } else {
            const summaries = (fragments[next] ??= new Map());
            const child = summaries.get(selection.name);
            if (child) spread(child);
            else {
              const fragment = context.fragments.get(selection.name);
              if (!fragment) continue;
              const summary: Summary<Violation> = { steps: [] };
              summaries.set(selection.name, summary);
              spread(summary, { set: fragment.selectionSet, scope: next });
            }
          }
        }
      });
      let reported: Set<Directive> | undefined;
      replay(operation, ({ directive, nested }) => {
        if (reported?.has(directive)) return;
        (reported ??= new Set()).add(directive);
        context.report(
          'Directive @' +
            directive.name +
            (nested
              ? ' must be disabled in a subscription.'
              : ' cannot be used on a mutation or subscription root selection.'),
        );
      });
    }

    return node => {
      if (node.kind === Kind.Operation) {
        if (node.operation !== 'query') {
          checkSelections(
            node.selectionSet,
            node.operation === 'subscription' ? 'subscriptionRoot' : 'root',
          );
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
