// @ref LLP 0008#design-notes
import { Kind, type Node } from '@gqqql/ast';
import { Next } from '@gqqql/visitor';
import type { RuleContext, ValidationRule } from './context';

export interface BuiltInRule {
  readonly event: 'enter' | 'leave';
  readonly kinds: readonly Kind[];
  readonly prepare: (context: RuleContext) => (node: Node) => void;
}

export function on<K extends Kind>(
  kinds: readonly K[], prepare: (context: RuleContext) => (node: Extract<Node, { kind: K }>) => void,
): BuiltInRule {
  // NOTE(@kitten): Both schedulers dispatch only the declared kinds.
  return { kinds, prepare: prepare as BuiltInRule['prepare'], event: 'enter' };
}

export const onDocumentEnd = (prepare: (context: RuleContext) => (node: RuleContext['document']) => void) =>
  ({ ...on([Kind.Document], prepare), event: 'leave' as const });

const configuredRules = new WeakMap<ValidationRule, BuiltInRule>();

function kindGuard(kinds: readonly Kind[]): (check: (node: Node) => void) => (node: Node) => typeof Next {
  if (kinds.length === 1) {
    const kind = kinds[0];
    return check => node => {
      if (node.kind === kind) check(node);
      return Next;
    };
  }
  const accepts: boolean[] = [];
  for (const kind of kinds) accepts[kind] = true;
  return check => node => {
    if (accepts[node.kind]) check(node);
    return Next;
  };
}

export function configured(rule: BuiltInRule): ValidationRule {
  const guard = kindGuard(rule.kinds);
  const factory: ValidationRule = context => {
    const visit = guard(rule.prepare(context));
    return rule.event === 'enter' ? { enter: visit } : { leave: visit };
  };
  configuredRules.set(factory, rule);
  return factory;
}

export function indexRules(rules: readonly BuiltInRule[]) {
  const enter: number[][] = Object.values(Kind).map(() => []);
  const leave: number[] = [];
  for (const [index, rule] of rules.entries()) {
    if (rule.event === 'leave') leave.push(index);
    else for (const kind of rule.kinds) enter[kind].push(index);
  }
  return { enter, leave, rules };
}

export function groupBuiltInRules(factories: readonly ValidationRule[]): ValidationRule {
  const { rules, enter, leave } = indexRules(factories.map(factory => {
    const rule = configuredRules.get(factory);
    if (!rule) throw new TypeError('Grouped validation requires a built-in rule.');
    return rule;
  }));
  return context => {
    const checks = rules.map(rule => rule.prepare(context));
    return {
      enter(node) {
        for (const index of enter[node.kind]) checks[index](node);
        return Next;
      },
      leave(node) {
        if (node.kind === Kind.Document) for (const index of leave) checks[index](node);
        return Next;
      },
    };
  };
}
