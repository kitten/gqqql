// @ref LLP 0008#empty-reference-inputs-at-document-exit
import { EMPTY, Kind, type ExecutableDefinition, type Fragment, type Operation, type TypeRef, type VariableDefinition } from '@gqqql/ast';
import { inputType, introspectType, isCompositeType, possibleTypes, typesOverlap } from '@gqqql/schema/internal';
import { Next, type Visitor } from '@gqqql/visitor';
import { nullable, type InputPosition, type RuleContext, type BuiltInValidationRule } from './context';

interface References {
  readonly spreads: string[];
  readonly usages: Usage[];
}
interface Usage {
  readonly name: string;
  readonly position: InputPosition | undefined;
  readonly local?: VariableDefinition;
  readonly onFragmentDefinition?: boolean;
}

const analyses = new WeakMap<RuleContext, ReturnType<typeof references>>();

function references(context: RuleContext) {
  const facts = new Map<ExecutableDefinition, References>();
  let closures: Map<ExecutableDefinition, ReadonlySet<ExecutableDefinition>> | undefined;
  function add(definition: ExecutableDefinition): References {
    let found = facts.get(definition);
    if (!found) {
      found = { spreads: [], usages: [] };
      facts.set(definition, found);
    }
    return found;
  }
  function closure(root: ExecutableDefinition): ReadonlySet<ExecutableDefinition> {
    const cached = closures?.get(root);
    if (cached) return cached;
    const seen = new Set<ExecutableDefinition>();
    const pending = [root];
    while (pending.length) {
      const definition = pending.pop()!;
      if (seen.has(definition)) continue;
      seen.add(definition);
      const spreads = facts.get(definition)?.spreads;
      if (!spreads) continue;
      for (let i = spreads.length - 1; i >= 0; i--) {
        const fragment = context.fragments.get(spreads[i]);
        if (fragment) pending.push(fragment);
      }
    }
    (closures ??= new Map()).set(root, seen);
    return seen;
  }
  function sharedFragment(operation: Operation): Fragment | undefined {
    if (!graph.shareFragmentClosures) return undefined;
    const spreads = facts.get(operation)?.spreads;
    return spreads?.length === 1 ? context.fragments.get(spreads[0]) : undefined;
  }
  function addSpreads(definition: ExecutableDefinition, used: Set<Fragment>): void {
    const spreads = facts.get(definition)?.spreads;
    if (spreads) for (const name of spreads) {
      const fragment = context.fragments.get(name);
      if (fragment) used.add(fragment);
    }
  }
  function* usages(operation: Operation) {
    const fragment = sharedFragment(operation);
    if (fragment) yield* facts.get(operation)?.usages ?? [];
    for (const definition of closure(fragment ?? operation)) {
      yield* facts.get(definition)?.usages ?? [];
    }
  }
  let fragmentUsages: Map<Fragment, readonly Usage[]> | undefined;
  function sharedUsages(operation: Operation): Iterable<Usage> {
    const fragment = sharedFragment(operation);
    if (!fragment || facts.get(operation)?.usages.length) return usages(operation);
    const cache = fragmentUsages ??= new Map();
    let flattened = cache.get(fragment);
    if (!flattened) {
      const entries: Usage[] = [];
      for (const definition of closure(fragment)) {
        const uses = facts.get(definition)?.usages;
        if (uses) for (const usage of uses) entries.push(usage);
      }
      cache.set(fragment, flattened = entries);
    }
    return flattened;
  }
  const relevantUsages: (operation: Operation, includeLocal?: boolean) => Iterable<Usage> = context.fragmentArguments
    ? function* (operation, includeLocal = false) {
      for (const usage of usages(operation)) if (includeLocal || !usage.local) yield usage;
    }
    : operation => graph.operationOnly ? facts.get(operation)?.usages ?? EMPTY
      : graph.shareFragmentClosures ? sharedUsages(operation) : usages(operation);
  const graph = { add, addSpreads, usages: relevantUsages, facts, hasUsages: false, shareFragmentClosures: false, operationOnly: false };
  return graph;
}

function analysis(context: RuleContext) {
  let value = analyses.get(context);
  if (!value) {
    value = references(context);
    analyses.set(context, value);
  }
  return value;
}

export function recordReferences(
  context: RuleContext, shareFragmentClosures: boolean, operationOnly = false,
): Required<Pick<Visitor, 'enter'>> | undefined {
  const graph = analyses.get(context);
  if (!graph) return undefined;
  graph.shareFragmentClosures = shareFragmentClosures;
  graph.operationOnly = operationOnly;
  const enter: NonNullable<Visitor['enter']> = context.fragmentArguments
    ? node => {
      const definition = context.definition;
      if (!definition) return Next;
      if (node.kind === Kind.FragmentSpread) graph.add(definition).spreads.push(node.name);
      if (node.kind === Kind.Variable) {
        const local = definition.kind === Kind.Fragment
          ? definition.variables.find(variable => variable.name === node.name) : undefined;
        graph.hasUsages = true;
        graph.add(definition).usages.push({
          name: node.name, position: context.frame.input, local,
          onFragmentDefinition: context.definitionChild?.kind === Kind.Directive,
        });
      }
      return Next;
    }
    : node => {
      if (context.definition) {
        if (node.kind === Kind.FragmentSpread) graph.add(context.definition).spreads.push(node.name);
        if (node.kind === Kind.Variable) {
          graph.hasUsages = true;
          graph.add(context.definition).usages.push({ name: node.name, position: context.frame.input });
        }
      }
      return Next;
    };
  return { enter };
}

export const fragmentNameUniqueness: BuiltInValidationRule = context => {
  const names = new Set<string>();
  return {
    enter(node) {
      if (node.kind === Kind.Fragment) {
        if (names.has(node.name)) context.report('Duplicate fragment name ' + node.name + '.');
        names.add(node.name);
      }
      return Next;
    },
  };
};

export const fragmentSpreadTypeExistence: BuiltInValidationRule = context => ({
  enter(node) {
    if ((node.kind === Kind.Fragment || node.kind === Kind.InlineFragment) &&
        node.typeCondition !== null && !introspectType(context.schema, node.typeCondition)) {
      context.report('Unknown fragment condition type ' + node.typeCondition + '.');
    }
    return Next;
  },
});

export const fragmentsOnCompositeTypes: BuiltInValidationRule = context => ({
  enter(node) {
    if ((node.kind === Kind.Fragment || node.kind === Kind.InlineFragment) && node.typeCondition !== null) {
      const type = context.schema.types.get(node.typeCondition);
      if (type && !isCompositeType(type)) context.report('Fragment condition must name a composite type.', type.name);
    }
    return Next;
  },
});

export const fragmentSpreadTargetDefined: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.FragmentSpread && !context.fragments.has(node.name)) {
      context.report('Unknown fragment ' + node.name + '.');
    }
    return Next;
  },
});

export const fragmentsMustBeUsed: BuiltInValidationRule = context => {
  const graph = analysis(context);
  return {
    leave(node) {
      if (node.kind !== Kind.Document || context.fragments.size === 0) return Next;
      const used = new Set<Fragment>();
      for (const definition of node.definitions) {
        if (definition.kind === Kind.Operation) graph.addSpreads(definition, used);
      }
      for (const fragment of used) graph.addSpreads(fragment, used);
      for (const fragment of context.fragments.values()) {
        if (!used.has(fragment)) context.report('Fragment ' + fragment.name + ' is not used by an operation.');
      }
      return Next;
    },
  };
};

export const fragmentSpreadsMustNotFormCycles: BuiltInValidationRule = context => {
  const graph = analysis(context);
  return {
    leave(node) {
      if (node.kind !== Kind.Document || context.fragments.size === 0) return Next;
      const visited = new Set<Fragment>();
      const active = new Set<Fragment>();
      const stack: { fragment: Fragment; index: number }[] = [];
      function push(fragment: Fragment) {
        stack.push({ fragment, index: 0 });
        active.add(fragment);
        visited.add(fragment);
      }
      for (const fragment of context.fragments.values()) {
        if (visited.has(fragment)) continue;
        push(fragment);
        while (stack.length) {
          const top = stack[stack.length - 1];
          const targets = graph.facts.get(top.fragment)?.spreads;
          if (!targets || top.index === targets.length) {
            active.delete(top.fragment);
            stack.pop();
          } else {
            const name = targets[top.index++];
            const target = context.fragments.get(name);
            if (!target) continue;
            if (active.has(target)) context.report('Fragment ' + name + ' is part of a fragment spread cycle.');
            else if (!visited.has(target)) push(target);
          }
        }
      }
      return Next;
    },
  };
};

export const fragmentSpreadIsPossible: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind !== Kind.FragmentSpread && node.kind !== Kind.InlineFragment) return Next;
    const parent = context.frame.parentType;
    if (!isCompositeType(parent)) return Next;
    const targetName = node.kind === Kind.FragmentSpread ?
      context.fragments.get(node.name)?.typeCondition : node.typeCondition ?? parent.name;
    if (targetName === undefined) return Next;
    const target = context.schema.types.get(targetName);
    if (isCompositeType(target)) {
      const overlaps = parent === target
        ? possibleTypes(context.schema, targetName).length > 0
        : typesOverlap(context.schema, parent, target);
      if (!overlaps) {
        context.report('Fragment on ' + targetName + ' cannot be spread in ' + parent.name + '.');
      }
    }
    return Next;
  },
});

export const variablesAreInputTypes: BuiltInValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.VariableDefinition) {
      const type = inputType(context.schema, node.type);
      if (!type || !introspectType(context.schema, type.name)) {
        context.report('Variable $' + node.name + ' must name an input type defined by the schema.');
      }
    }
    return Next;
  },
});

function operations(
  context: RuleContext,
  check: (operation: Operation, graph: ReturnType<typeof references>) => void,
  checkFragment?: (fragment: Fragment, graph: ReturnType<typeof references>) => void,
): ReturnType<BuiltInValidationRule> {
  const graph = analysis(context);
  return {
    leave(node: import('@gqqql/ast').Node) {
      if (node.kind === Kind.Document) {
        for (const definition of node.definitions) {
          if (definition.kind === Kind.Operation) check(definition, graph);
          else if (definition.kind === Kind.Fragment && checkFragment) checkFragment(definition, graph);
        }
      }
      return Next;
    },
  };
}

export const allVariableUsesDefined: BuiltInValidationRule = context => operations(context, (operation, graph) => {
  if (!graph.hasUsages) return;
  const defined = new Set(operation.variables.map(variable => variable.name));
  const reported = new Set<string>();
  for (const { name } of graph.usages(operation)) {
    if (!defined.has(name) && !reported.has(name)) {
      context.report('Variable $' + name + ' is not defined by this operation.');
      reported.add(name);
    }
  }
});

export const allVariablesUsed: BuiltInValidationRule = context => operations(context, (operation, graph) => {
  if (operation.variables.length === 0) return;
  const used = graph.hasUsages ? new Set(Array.from(graph.usages(operation), usage => usage.name)) : undefined;
  for (const { name } of operation.variables) {
    if (!used?.has(name)) context.report('Variable $' + name + ' is not used by this operation.');
  }
}, context.fragmentArguments ? (fragment, graph) => {
  if (!fragment.variables.length) return;
  const used = new Set<string>();
  for (const usage of graph.facts.get(fragment)?.usages ?? []) {
    if (!usage.onFragmentDefinition) used.add(usage.name);
  }
  for (const variable of fragment.variables) {
    if (!used.has(variable.name)) context.report('Variable $' + variable.name + ' is not used by fragment ' + fragment.name + '.');
  }
} : undefined);

type Compatibility = 'standard' | 'strict' | 'singleton';

function compatible(actual: TypeRef, expected: TypeRef, mode: Compatibility): boolean {
  if (expected.kind === Kind.NonNullType) {
    return actual.kind === Kind.NonNullType && compatible(actual.type, expected.type, mode);
  }
  if (actual.kind === Kind.NonNullType) return compatible(actual.type, expected, mode);
  if (expected.kind === Kind.ListType) {
    if (actual.kind === Kind.ListType) return compatible(actual.type, expected.type, mode);
    return mode === 'singleton' && compatible(actual, expected.type, mode);
  }
  return actual.kind === Kind.NamedType && actual.name === expected.name;
}

function allowed(variable: VariableDefinition, position: InputPosition, mode: Compatibility): boolean {
  const actual = variable.type;
  const expected = position.type;
  if (actual.kind !== Kind.NonNullType && (expected.kind === Kind.NonNullType || position.oneOf)) {
    if (mode === 'strict') return false;
    if ((variable.defaultValue === null || variable.defaultValue.kind === Kind.Null) && position.defaultValue === null) return false;
    return compatible(actual, nullable(expected), mode);
  }
  return compatible(actual, expected, mode);
}

function usageRule(mode: Compatibility): BuiltInValidationRule {
  return context => operations(context, (operation, graph) => {
    if (!graph.hasUsages || (!context.fragmentArguments && operation.variables.length === 0)) return;
    const definitions = new Map(operation.variables.map(variable => [variable.name, variable]));
    for (const { name, position, local } of graph.usages(operation, context.fragmentArguments)) {
      const variable = local ?? definitions.get(name);
      if (variable && position && !allowed(variable, position, mode)) {
        context.report('Variable $' + name + ' is not compatible with its input position.', position.coordinate);
      }
    }
  });
}

export const allVariableUsagesAreAllowed = usageRule('standard');
export const strictVariableUsages = usageRule('strict');
export const singletonListVariableUsages = usageRule('singleton');
