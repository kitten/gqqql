// @ref LLP 0008#empty-reference-inputs-at-document-exit
import {
  EMPTY,
  Kind,
  type ExecutableDefinition,
  type Fragment,
  type Operation,
  type TypeRef,
  type VariableDefinition,
} from '@gqqql/ast';
import {
  inputType,
  visibleType,
  isCompositeType,
  possibleTypes,
  typesOverlap,
} from '@gqqql/schema/internal';
import { Next, type Visitor } from '@gqqql/visitor';
import {
  documentName,
  fragmentVariables,
  configured,
  nullable,
  on,
  onDocumentEnd,
  type InputPosition,
  type RuleContext,
} from './context';

type AdmittedSpreads = ReadonlyMap<ExecutableDefinition, { readonly spreads: string[] }>;

interface References {
  readonly spreads: string[];
  readonly usages: Usage[];
  distinct?: readonly number[];
}
interface Usage {
  next?: number;
  readonly name: string;
  readonly position: InputPosition | undefined;
  readonly local?: VariableDefinition;
  readonly onFragmentDefinition?: boolean;
}

type Analyzed = RuleContext & { references?: ReturnType<typeof references> };

interface UsageRun {
  readonly usages: readonly Usage[];
  readonly offset: number;
  readonly first: number;
  next?: UsageRun;
}

function groupUses<T>(link: (previous: T, current: T) => void) {
  const last = new Map<TypeRef | undefined, Map<string | VariableDefinition, T>[]>();
  const distinct: T[] = [];
  function add({ name, position, local }: Usage, current: T) {
    const type = position?.type;
    let states = last.get(type);
    if (!states) last.set(type, (states = []));
    const state = Number(!!position?.oneOf) * 2 + Number(position?.defaultValue != null);
    const names = (states[state] ??= new Map());
    const key = local ?? name;
    const previous = names.get(key);
    if (previous === undefined) distinct.push(current);
    else link(previous, current);
    names.set(key, current);
  }
  return { add, distinct };
}

function constraints(usages: readonly Usage[]) {
  const groups = groupUses<number>((previous, current) => {
    usages[previous].next = current;
  });
  for (let i = 0; i < usages.length; i++) groups.add(usages[i], i);
  return groups.distinct;
}

function references(context: RuleContext) {
  let shared: { roots: readonly string[]; runs: readonly UsageRun[] } | undefined;
  function add(definition: ExecutableDefinition): References {
    let found = graph.facts?.get(definition);
    if (!found) {
      found = { spreads: graph.admitted?.get(definition)?.spreads ?? [], usages: [] };
      (graph.facts ??= new Map()).set(definition, found);
    }
    return found;
  }
  function reachable(root: ExecutableDefinition, visit: (entry: References) => boolean) {
    const seen = new Set<ExecutableDefinition>();
    const pending = [root];
    while (pending.length) {
      const definition = pending.pop()!;
      if (seen.has(definition)) continue;
      seen.add(definition);
      const entry = graph.facts?.get(definition);
      if (!entry) continue;
      if (entry.usages.length && !visit(entry)) return;
      for (let i = entry.spreads.length - 1; i >= 0; i--) {
        const fragment = context.fragments.get(entry.spreads[i]);
        if (fragment) pending.push(fragment);
      }
    }
  }
  function addSpreads(definition: ExecutableDefinition, used: Set<Fragment>): void {
    const spreads = graph.facts?.get(definition)?.spreads;
    if (spreads) {
      for (const name of spreads) {
        const fragment = context.fragments.get(name);
        if (fragment) used.add(fragment);
      }
    }
  }
  function usages(
    operation: Operation,
    visit: (uses: readonly Usage[], runs?: readonly UsageRun[]) => boolean,
  ) {
    const entry = graph.facts?.get(operation);
    if (!entry || graph.operationOnly || !entry.spreads.length) return entry && visit(entry.usages);
    if (!graph.shareFragmentClosures) return reachable(operation, item => visit(item.usages));
    if (entry.usages.length && !visit(entry.usages)) return;

    const roots = entry.spreads;
    const previousRoots = shared?.roots;
    if (
      !shared ||
      roots.length !== previousRoots?.length ||
      roots.some((name, i) => name !== previousRoots[i])
    ) {
      const groups = groupUses<UsageRun>((previous, current) => {
        previous.next = current;
      });
      let offset = 0;
      reachable(operation, item => {
        if (item !== entry) {
          const { usages } = item;
          for (const first of (item.distinct ??= constraints(usages))) {
            groups.add(usages[first], { usages, offset, first });
          }
          offset += usages.length;
        }
        return true;
      });
      shared = { roots, runs: groups.distinct };
    }
    visit(EMPTY, shared.runs);
  }
  const graph = {
    add,
    addSpreads,
    usages,
    facts: undefined as Map<ExecutableDefinition, References> | undefined,
    admitted: undefined as AdmittedSpreads | undefined,
    hasUsages: false,
    shareFragmentClosures: false,
    operationOnly: false,
    variables: {} as Partial<Record<VariableCheck, Failure[]>>,
    checked: false,
  };
  return graph;
}

function analysis(context: Analyzed) {
  return (context.references ??= references(context));
}

export function recordReferences(
  context: Analyzed,
  shareFragmentClosures: boolean,
  operationOnly: boolean,
  admitted?: AdmittedSpreads,
): Required<Pick<Visitor, 'enter'>> | undefined {
  const graph = context.references;
  if (!graph) return undefined;
  graph.admitted = admitted;
  graph.shareFragmentClosures = shareFragmentClosures;
  graph.operationOnly = operationOnly;
  return {
    enter(node) {
      const definition = context.definition;
      if (!definition) return Next;
      if (node.kind === Kind.FragmentSpread) {
        const facts = graph.add(definition);
        if (!graph.admitted) facts.spreads.push(node.name);
      }
      if (node.kind === Kind.Variable) {
        const name = node.name;
        const position = context.frame.input;
        graph.hasUsages = true;
        graph.add(definition).usages.push(
          context.fragmentArguments
            ? {
                name,
                position,
                local:
                  definition.kind === Kind.Fragment
                    ? fragmentVariables(context, definition).byName.get(name)
                    : undefined,
                onFragmentDefinition: context.definitionChild?.kind === Kind.Directive,
              }
            : { name, position },
        );
      }
      return Next;
    },
  };
}

export const fragmentNameUniqueness = on([Kind.Fragment], context => {
  const names = new Set<string>();
  return node => {
    if (names.has(node.name)) {
      context.report('Duplicate fragment name ' + documentName(node.name) + '.');
    }
    names.add(node.name);
  };
});

export const fragmentSpreadTypeExistence = on(
  [Kind.Fragment, Kind.InlineFragment],
  context => node => {
    if (
      node.typeCondition !== null &&
      !visibleType(context.schema, context.schema.types.get(node.typeCondition))
    ) {
      context.report('Unknown fragment condition type ' + documentName(node.typeCondition) + '.');
    }
  },
);

export const fragmentsOnCompositeTypes = on(
  [Kind.Fragment, Kind.InlineFragment],
  context => node => {
    if (node.typeCondition !== null) {
      const type = context.schema.types.get(node.typeCondition);
      if (type && !isCompositeType(type)) {
        context.report('Fragment condition must name a composite type.', type.name);
      }
    }
  },
);

export const fragmentSpreadTargetDefined = on([Kind.FragmentSpread], context => node => {
  if (!context.fragments.has(node.name)) {
    context.report('Unknown fragment ' + documentName(node.name) + '.');
  }
});

export const fragmentsMustBeUsed = onDocumentEnd(context => {
  const graph = analysis(context);
  return node => {
    if (context.fragments.size === 0) return;
    const used = new Set<Fragment>();
    for (const definition of node.definitions) {
      if (definition.kind === Kind.Operation) graph.addSpreads(definition, used);
    }

    for (const fragment of used) graph.addSpreads(fragment, used);
    for (const fragment of context.fragments.values()) {
      if (!used.has(fragment)) {
        context.report('Fragment ' + documentName(fragment.name) + ' is not used by an operation.');
      }
    }
  };
});

export const fragmentSpreadsMustNotFormCycles = onDocumentEnd(context => {
  const graph = analysis(context);
  return () => {
    if (context.fragments.size === 0) return;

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
        const targets = graph.facts?.get(top.fragment)?.spreads;
        if (!targets || top.index === targets.length) {
          active.delete(top.fragment);
          stack.pop();
        } else {
          const name = targets[top.index++];
          const target = context.fragments.get(name);
          if (!target) continue;
          if (active.has(target)) {
            context.report(
              'Fragment ' + documentName(name) + ' is part of a fragment spread cycle.',
            );
          } else if (!visited.has(target)) push(target);
        }
      }
    }
  };
});

export const fragmentSpreadIsPossible = on(
  [Kind.FragmentSpread, Kind.InlineFragment],
  context => node => {
    const parent = context.frame.parentType;
    if (!isCompositeType(parent)) return;

    const targetName =
      node.kind === Kind.FragmentSpread
        ? context.fragments.get(node.name)?.typeCondition
        : (node.typeCondition ?? parent.name);
    if (targetName === undefined) return;

    const target = context.schema.types.get(targetName);
    if (isCompositeType(target)) {
      const overlaps =
        parent === target
          ? possibleTypes(context.schema, targetName).length > 0
          : typesOverlap(context.schema, parent, target);
      if (!overlaps) {
        context.report(
          'Fragment on ' + documentName(targetName) + ' cannot be spread in ' + parent.name + '.',
        );
      }
    }
  },
);

export const variablesAreInputTypes = on([Kind.VariableDefinition], context => node => {
  const type = inputType(context.schema, node.type);
  if (!visibleType(context.schema, type)) {
    context.report(
      'Variable $' + documentName(node.name) + ' must name an input type defined by the schema.',
    );
  }
});

const compatibilityModes = ['standard', 'strict', 'singleton'] as const;
type Compatibility = (typeof compatibilityModes)[number];

function compatible(actual: TypeRef, expected: TypeRef, mode: Compatibility): boolean {
  for (;;) {
    if (expected.kind === Kind.NonNullType) {
      if (actual.kind !== Kind.NonNullType) return false;
      expected = expected.type;
    }
    if (actual.kind === Kind.NonNullType) actual = actual.type;
    if (expected.kind === Kind.NamedType) {
      return actual.kind === Kind.NamedType && actual.name === expected.name;
    }
    if (actual.kind === Kind.ListType) actual = actual.type;
    else if (mode !== 'singleton') return false;
    expected = expected.type;
  }
}

function allowed(
  variable: VariableDefinition,
  position: InputPosition,
  mode: Compatibility,
): boolean {
  const actual = variable.type;
  const expected = position.type;
  if (actual.kind !== Kind.NonNullType && (expected.kind === Kind.NonNullType || position.oneOf)) {
    if (mode === 'strict') return false;
    if (
      (variable.defaultValue === null || variable.defaultValue.kind === Kind.Null) &&
      position.defaultValue === null
    ) {
      return false;
    }
    return compatible(actual, nullable(expected), mode);
  }
  return compatible(actual, expected, mode);
}

type VariableCheck = 'defined' | 'used' | Compatibility;
interface Failure {
  name: string;
  position?: InputPosition;
  fragment?: string;
}

interface Cursor {
  run: UsageRun;
  index: number;
  order: number;
}

// NOTE(@kitten): Sorted first occurrences already form a min-heap.
function appendFailures(heap: Cursor[], failures: Failure[], limit: number) {
  while (heap.length && failures.length < limit) {
    let next = heap[0];
    const usage = next.run.usages[next.index];
    failures.push(usage);
    if (usage.next !== undefined) next.index = usage.next;
    else if (next.run.next) {
      next.run = next.run.next;
      next.index = next.run.first;
    } else next = heap.pop()!;
    next.order = next.run.offset + next.index;
    if (!heap.length) break;

    let i = 0;
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1;
      if (child + 1 < heap.length && heap[child + 1].order < heap[child].order) child++;
      if (next.order <= heap[child].order) break;
      heap[i] = heap[child];
      i = child;
    }

    heap[i] = next;
  }
}

function checkVariables(
  context: RuleContext,
  graph: ReturnType<typeof references>,
  first: VariableCheck,
) {
  const checks = graph.variables;
  const leading = checks[first]!;
  const limit = context.maxErrors ?? Infinity;
  const { defined: undefinedUses, used: unused } = checks;
  const modes = graph.hasUsages ? compatibilityModes.filter(mode => checks[mode]) : EMPTY;
  for (const definition of context.executableDocument.definitions) {
    if (leading.length >= limit) return;

    const variables = definition.variables;
    if (!graph.hasUsages || definition.kind === Kind.Fragment) {
      if (!unused || !variables.length) continue;

      const fragment = definition.kind === Kind.Fragment ? definition.name : undefined;
      let used: Set<string> | undefined;
      for (const usage of graph.facts?.get(definition)?.usages ?? EMPTY) {
        if (!usage.onFragmentDefinition) (used ??= new Set()).add(usage.name);
      }

      for (const { name } of variables) {
        if (!used?.has(name) && unused.length < limit) unused.push({ name, fragment });
      }

      continue;
    }
    if (!variables.length && !undefinedUses && !context.fragmentArguments) continue;

    const defined = new Map<string, VariableDefinition>();
    for (const variable of variables) defined.set(variable.name, variable);
    const used = new Set<string>();
    graph.usages(definition, (usages, runs) => {
      const count = runs?.length ?? usages.length;
      let pending: Partial<Record<Compatibility, Cursor[]>> | undefined;
      for (let i = 0; i < count && leading.length < limit; i++) {
        const run = runs?.[i];
        const usage = run ? run.usages[run.first] : usages[i];
        const { name, position, local } = usage;
        const variable = local ?? defined.get(name);
        if (!local) {
          if (!variable && undefinedUses && !used.has(name) && undefinedUses.length < limit) {
            undefinedUses.push(usage);
          }
          used.add(name);
        }
        if (variable && position) {
          for (const mode of modes) {
            const failures = checks[mode]!;
            if (failures.length >= limit || allowed(variable, position, mode)) continue;
            if (!run) failures.push(usage);
            else {
              const heap = ((pending ??= {})[mode] ??= []);
              if (failures.length + heap.length < limit) {
                heap.push({ run, index: run.first, order: run.offset + run.first });
              }
            }
          }
        }
      }

      if (pending) {
        for (const mode of modes) {
          const heap = pending[mode];
          if (heap) appendFailures(heap, checks[mode]!, limit);
        }
      }
      return leading.length < limit;
    });
    if (leading.length >= limit) return;
    if (unused) {
      for (const { name } of variables) {
        if (!used.has(name) && unused.length < limit) unused.push({ name });
      }
    }
  }
}

function variableRule(check: VariableCheck) {
  return onDocumentEnd(context => {
    const graph = analysis(context);
    const failures = (graph.variables[check] ??= []);
    return () => {
      if (!graph.checked) {
        graph.checked = true;
        checkVariables(context, graph, check);
      }
      for (const { name, position, fragment } of failures) {
        if (check === 'defined') {
          context.report('Variable $' + documentName(name) + ' is not defined by this operation.');
        } else if (check === 'used') {
          context.report(
            'Variable $' +
              documentName(name) +
              ' is not used by ' +
              (fragment ? 'fragment ' + documentName(fragment) : 'this operation') +
              '.',
          );
        } else {
          context.report(
            'Variable $' + documentName(name) + ' is not compatible with its input position.',
            position?.coordinate,
          );
        }
      }
    };
  });
}

export const allVariableUsesDefined = variableRule('defined');
export const allVariablesUsed = variableRule('used');
export const allVariableUsagesAreAllowed = variableRule('standard');
/** Rejects nullable variables in non-null positions and OneOf fields even with defaults. */
export const strictVariableUsages = configured(variableRule('strict'));
/** Accepts a single value where a list is expected when checking variable types. */
export const singletonListVariableUsages = configured(variableRule('singleton'));
