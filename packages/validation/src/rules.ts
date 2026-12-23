// @ref LLP 0008#design-notes
import { EMPTY, Kind, type Node } from '@gqqql/ast';
import { Next } from '@gqqql/visitor';
import type { RuleContext, ValidationRule } from './context';

export interface BuiltInRule {
  readonly event: 'enter' | 'leave';
  readonly kinds: readonly Kind[];
  readonly prepare: (context: RuleContext) => (node: Node) => void;
}

export function on<K extends Kind>(
  kinds: readonly K[],
  prepare: (context: RuleContext) => (node: Extract<Node, { kind: K }>) => void,
): BuiltInRule {
  // NOTE(@kitten): Both schedulers dispatch only the declared kinds.
  return { kinds, prepare: prepare as BuiltInRule['prepare'], event: 'enter' };
}

export const onDocumentEnd = (
  prepare: (context: RuleContext) => (node: RuleContext['document']) => void,
) => ({ ...on([Kind.Document], prepare), event: 'leave' as const });

export const configuredRules = new WeakMap<ValidationRule, ReturnType<typeof indexRules>>();

const emptyRoutes = Object.values(Kind).map(() => undefined);

export function indexRules(rules: readonly BuiltInRule[]) {
  const enter: (number[] | undefined)[] = emptyRoutes.slice();
  const leave: number[] = [];
  for (const [index, rule] of rules.entries()) {
    if (rule.event === 'leave') leave.push(index);
    else for (const kind of rule.kinds) (enter[kind] ??= []).push(index);
  }
  return { enter, leave, rules };
}

export function configuredSchedule(factories: readonly ValidationRule[]) {
  if (factories.length === 1) return configuredRules.get(factories[0]);
  const rules: BuiltInRule[] = [];
  for (const factory of factories) {
    const schedule = configuredRules.get(factory);
    if (!schedule) return;
    rules.push(...schedule.rules);
  }
  return indexRules(rules);
}

export function configured(rule: BuiltInRule): ValidationRule {
  return register(indexRules([rule]));
}

export function groupBuiltInRules(factories: readonly ValidationRule[]): ValidationRule {
  const schedule = configuredSchedule(factories);
  if (!schedule) throw new TypeError('Grouped validation requires a built-in rule.');
  return register(schedule);
}

function register(schedule: ReturnType<typeof indexRules>): ValidationRule {
  const { rules, enter, leave } = schedule;
  const factory: ValidationRule = context => {
    const checks = rules.map(rule => rule.prepare(context));
    const visitor: ReturnType<ValidationRule> = {};
    if (rules.length > leave.length) {
      visitor.enter = node => {
        const route = enter[node.kind] ?? EMPTY;
        for (let i = 0; i < route.length; i++) checks[route[i]](node);
        return Next;
      };
    }
    if (leave.length) {
      visitor.leave = node => {
        if (node.kind === Kind.Document) for (const index of leave) checks[index](node);
        return Next;
      };
    }
    return visitor;
  };
  configuredRules.set(factory, schedule);
  return factory;
}
