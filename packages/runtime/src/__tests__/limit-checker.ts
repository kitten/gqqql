// @ref LLP 0018#static-limit-checks
import { Kind, type Document, type ExecutableDefinition } from '@gqqql/ast';
import { formatError, type ResponseError } from '@gqqql/errors';
import { maskResult } from '../masking';
import { prepareRunner } from '../operation';
import type { RunnerOptions } from '../runner';

type Options = Pick<
  RunnerOptions,
  'schema' | 'validateSchema' | 'security' | 'scalars' | 'enumValues' | 'additionalRules'
>;

interface Measurements {
  aliases: number;
  depth: number;
  expandedSelections: number;
}

interface Report {
  readonly errors: readonly ResponseError[];
  readonly complete: boolean;
  readonly directives: number | undefined;
  readonly operations: ReadonlyMap<string | null, Readonly<Measurements>>;
}

interface Summary extends Measurements {
  pending: number;
  callers: { summary: Summary; depth: number }[];
}

function incomplete(errors: readonly ResponseError[]): Report {
  return { errors, complete: false, directives: undefined, operations: new Map() };
}

function measure(document: Document): Report {
  const summaries = new Map<ExecutableDefinition, Summary>();
  const fragments = new Map<string, Summary>();
  for (const definition of document.definitions) {
    const summary: Summary = {
      aliases: 0,
      depth: 0,
      expandedSelections: 0,
      pending: 0,
      callers: [],
    };
    summaries.set(definition, summary);
    if (definition.kind === Kind.Fragment) fragments.set(definition.name, summary);
  }

  let directives = 0;
  const ready: Summary[] = [];
  for (const [definition, summary] of summaries) {
    directives += definition.directives.length;
    for (const variable of definition.variables) directives += variable.directives.length;

    const stack = [{ set: definition.selectionSet, depth: 0 }];
    while (stack.length) {
      const { set, depth } = stack.pop()!;
      for (const node of set.selections) {
        directives += node.directives.length;
        summary.expandedSelections++;
        if (node.kind === Kind.FragmentSpread) {
          fragments.get(node.name)!.callers.push({ summary, depth });
          summary.pending++;
        } else if (node.kind === Kind.InlineFragment) {
          stack.push({ set: node.selectionSet, depth });
        } else {
          if (node.alias !== null) summary.aliases++;
          summary.depth = Math.max(summary.depth, depth + 1);
          if (node.selectionSet) stack.push({ set: node.selectionSet, depth: depth + 1 });
        }
      }
    }

    if (!summary.pending) ready.push(summary);
  }

  while (ready.length) {
    const fragment = ready.pop()!;
    for (const { summary, depth } of fragment.callers) {
      summary.aliases += fragment.aliases;
      summary.expandedSelections += fragment.expandedSelections;
      if (!Number.isSafeInteger(summary.expandedSelections)) return incomplete([]);
      summary.depth = Math.max(summary.depth, depth + fragment.depth);
      if (--summary.pending === 0) ready.push(summary);
    }
  }

  const operations = new Map<string | null, Measurements>();
  for (const [definition, { aliases, depth, expandedSelections }] of summaries) {
    if (definition.kind === Kind.Operation) {
      operations.set(definition.name, { aliases, depth, expandedSelections });
    }
  }

  return { errors: [], complete: true, directives, operations };
}

export function createLimitChecker(options: Options) {
  const { schema, validateSchema, security, scalars, enumValues, additionalRules } = options;
  const runner = prepareRunner({
    schema,
    validateSchema,
    security,
    scalars,
    enumValues,
    additionalRules,
    parseCache: false,
  });
  return (document: Document): Report => {
    const views = new Set<RunnerOptions['schema']>();
    for (const definition of document.definitions) {
      if (definition.kind === Kind.Operation) {
        views.add(definition.operation === 'subscription' ? runner.schema : runner.active);
      }
    }

    if (!views.size) views.add(runner.active);
    for (const view of views) {
      const issues = runner.checkDocument(view, document, { documentKey: '' }, undefined);
      if (issues?.length) {
        const result = { errors: issues.map(formatError) };
        return incomplete(
          runner.security.maskErrors ? maskResult(result, 'validation').errors : result.errors,
        );
      }
    }

    return measure(document);
  };
}
