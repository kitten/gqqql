import { admissionBoundsOf } from '@gqqql/query-parser/internal';
import { ParsedRoot } from '@gqqql/ast/internal';
// @ref LLP 0018#admission-pipeline
import {
  Kind,
  type Directive,
  type Document,
  type ExecutableDefinition,
  type Field,
  type Fragment,
  type Operation,
  type OperationKind,
  type SelectionSet,
  type TypeRef,
} from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import {
  isCompositeType,
  rootType,
  type Field as SchemaField,
  type OutputType,
  type Schema,
  type SchemaPointer,
} from '@gqqql/schema/internal';

interface DepthBudget {
  readonly maxDepth: number;
  readonly maxListDepth: number;
  readonly maxSelfReferences: number;
}

interface FieldAdmission {
  readonly field: SchemaField;
  readonly next: AdmissionScope | undefined;
  readonly listDepth: number;
  readonly introspectionRoot: boolean;
  readonly ordinary: DepthBudget;
  readonly introspection: DepthBudget;
}

interface AdmissionScope {
  readonly type: OutputType;
  readonly fields: ReadonlyMap<string, FieldAdmission>;
}

export interface AdmissionPolicy {
  readonly limits: {
    readonly maxAliasesPerOperation: number;
    readonly maxDirectivesPerDocument: number;
    readonly maxDirectivesPerLocation: number;
    readonly maxIncrementalDirectives: number;
    readonly maxQueryRootKeys: number;
    readonly maxMutationRootKeys: number;
    readonly maxExpandedSelections: number;
    readonly maxFieldMergeComparisons: number;
  };
  readonly denyIntrospection: boolean;
  readonly proofDepth: DepthBudget;
  readonly maxListWidth: number;
  readonly safeTokens: number;
  readonly safeNesting: number;
  readonly safeRootTokens: number;
  readonly scopes: Pick<ReadonlyMap<OutputType, AdmissionScope>, 'get'>;
}

const enum Check {
  Depth = 1,
  Lists = 2,
  Repeats = 4,
  Root = 8,
  Selections = 16,
  Aliases = 32,
  Directives = 64,
  Location = 128,
  Deny = 256,
  IncrementalDirectives = 512,
  Path = Depth | Lists | Repeats | Root,
  Count = Selections | Aliases | Directives | Location | IncrementalDirectives,
  All = Path | Count | Deny,
}

// @ref LLP 0008#design-notes
export class AdmissionPointer implements SchemaPointer {
  private readonly stack: (AdmissionScope | undefined)[] = [];
  private scope: AdmissionScope | undefined;
  selected: FieldAdmission | undefined;

  constructor(
    private readonly schema: Schema,
    private readonly policy: AdmissionPolicy,
    root: OperationKind | { readonly typeCondition: string },
  ) {
    if (typeof root === 'string') {
      const type = rootType(schema, root);
      this.scope = type && policy.scopes.get(type);
    } else {
      this.scope = this.condition(root.typeCondition);
    }
  }

  private condition(name: string): AdmissionScope | undefined {
    const type = this.schema.types.get(name);
    return isCompositeType(type) ? this.policy.scopes.get(type) : undefined;
  }

  get current(): OutputType | undefined {
    return this.scope?.type;
  }

  selectField(name: string): SchemaField | undefined {
    const selected = (this.selected = this.scope?.fields.get(name));
    this.stack.push(this.scope);
    this.scope = selected?.next;
    return selected?.field;
  }

  selectCondition(name: string | null): OutputType | undefined {
    this.stack.push(this.scope);
    if (name !== null) this.scope = this.condition(name);
    return this.scope?.type;
  }

  leave(): OutputType | undefined {
    if (this.stack.length) this.scope = this.stack.pop();
    return this.scope?.type;
  }
}

export function pendingAdmissionChecks(
  document: Document,
  policy: AdmissionPolicy,
  incremental = false,
): number {
  const { limits } = policy;
  const checkIncremental =
    incremental &&
    limits.maxIncrementalDirectives !== Infinity &&
    ParsedRoot.incrementalDelivery(document) !== false;
  const all = checkIncremental ? Check.All : Check.All & ~Check.IncrementalDirectives;
  const proof = admissionBoundsOf(document);
  if (!proof) return all;

  const { definitions } = document;
  if (
    definitions.length > 1 ||
    (definitions.length === 1 && definitions[0].kind !== Kind.Operation)
  ) {
    for (const definition of definitions) {
      if (definition.kind !== Kind.Operation) return all;
    }
  }

  const tokens = proof >>> 16;
  const nesting = (proof >>> 6) & 0x3ff;
  let checks = policy.denyIntrospection ? Check.Deny : 0;
  if (nesting > policy.safeNesting) {
    const { proofDepth } = policy;
    if (nesting > proofDepth.maxDepth) checks |= Check.Depth;
    if (nesting * policy.maxListWidth > proofDepth.maxListDepth) checks |= Check.Lists;
    if (nesting - 1 > proofDepth.maxSelfReferences) checks |= Check.Repeats;
  }
  if (tokens > policy.safeTokens) {
    if (tokens > limits.maxExpandedSelections) checks |= Check.Selections;
    if (Math.floor(tokens / 3) > limits.maxAliasesPerOperation) checks |= Check.Aliases;
    const directives = tokens >>> 1;
    if (directives > limits.maxDirectivesPerDocument) checks |= Check.Directives;
  }
  if (checkIncremental && tokens >>> 1 > limits.maxIncrementalDirectives) {
    checks |= Check.IncrementalDirectives;
  }
  if ((proof & 0x3f) > limits.maxDirectivesPerLocation) checks |= Check.Location;
  if (tokens <= policy.safeRootTokens) return checks;
  for (const definition of definitions) {
    const operation = definition as Operation;
    const root =
      operation.operation === 'query'
        ? limits.maxQueryRootKeys
        : operation.operation === 'mutation'
          ? limits.maxMutationRootKeys
          : Infinity;
    if (operation.selectionSet.selections.length > root) {
      checks |= Check.Root;
      break;
    }
  }

  return checks;
}

export function comparisonBudget(remaining = Infinity): (() => void) | undefined {
  if (remaining !== Infinity) {
    return () => {
      if (remaining-- === 0) reject('maxFieldMergeComparisons');
    };
  }
}

interface PathCounts {
  readonly depth: number;
  readonly lists: number;
  readonly repeats?: ReadonlyMap<FieldAdmission, number>;
}

type Paths = readonly [ordinary?: PathCounts, introspection?: PathCounts];

const rootPaths: Paths = [{ depth: 0, lists: 0 }];

function mergePaths(
  left: PathCounts | undefined,
  right: PathCounts | undefined,
): PathCounts | undefined {
  if (!left || !right || left === right) return left ?? right;
  let repeats = left.repeats ?? right.repeats;
  if (left.repeats && right.repeats && left.repeats !== right.repeats) {
    const merged = new Map(left.repeats);
    for (const [field, count] of right.repeats) {
      if (count > (merged.get(field) ?? 0)) merged.set(field, count);
    }
    repeats = merged;
  }
  return {
    depth: Math.max(left.depth, right.depth),
    lists: Math.max(left.lists, right.lists),
    repeats,
  };
}

interface Summary {
  selections: number;
  aliases: number;
  incrementalDirectives: number;
  readonly spreads: string[];
}

export interface AdmissionFrame {
  parentType?: OutputType;
  field?: SchemaField;
  admissionDepth?: number;
  admissionLists?: number;
  admissionRepeats?: number;
  admissionIntrospection?: boolean;
  admissionParent?: AdmissionFrame;
}

export class AdmissionRejection {
  constructor(readonly issue: ErrorRecord) {}
}

function reject(name: string): never {
  throw new AdmissionRejection({
    message: 'GraphQL document exceeds ' + name + '.',
    extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
  });
}

export function checkIncrementalLabel(label: string, limit: number): void {
  if (label.length > limit) reject('maxIncrementalLabelCodeUnits');
}

function limitSum(left: number, right: number, ceiling: number): number {
  return right > ceiling - left ? Infinity : left + right;
}

function countIncremental(directives: readonly Directive[]): number {
  let count = 0;
  for (let i = 0; i < directives.length; i++) {
    const name = directives[i].name;
    if (name === 'defer' || name === 'stream') count++;
  }
  return count;
}

export function admitVariableType(type: TypeRef, limit: number): void {
  for (let lists = 0; type.kind !== Kind.NamedType; type = type.type) {
    if (type.kind === Kind.ListType && ++lists > limit) reject('maxVariableListDepth');
  }
}

export class Admission {
  readonly summaries: Map<ExecutableDefinition, Summary> | undefined;
  private readonly facts: Map<Field, FieldAdmission> | undefined;
  private summary: Summary | undefined;
  private rootKeys: Set<string> | undefined;
  private rootSelections: SelectionSet['selections'] | undefined;
  private rootLimit = Infinity;
  private rootKind: OperationKind = 'query';
  private path: AdmissionFrame | undefined;
  private selections = 0;
  private aliases = 0;
  private directives = 0;
  private incrementalDirectives = 0;
  private missingTarget = false;

  constructor(
    private readonly fragments: ReadonlyMap<string, Fragment>,
    private readonly policy: AdmissionPolicy,
    private readonly checks: number,
  ) {
    if (fragments.size) {
      this.summaries = new Map();
      this.facts = new Map();
    }
  }

  countDirectives(length: number): void {
    if (this.checks & Check.Location && length > this.policy.limits.maxDirectivesPerLocation) {
      reject('maxDirectivesPerLocation');
    }
    if (
      this.checks & Check.Directives &&
      (this.directives += length) > this.policy.limits.maxDirectivesPerDocument
    ) {
      reject('maxDirectivesPerDocument');
    }
  }

  private rootBudget(operation: OperationKind): number {
    return operation === 'query'
      ? this.policy.limits.maxQueryRootKeys
      : operation === 'mutation'
        ? this.policy.limits.maxMutationRootKeys
        : Infinity;
  }

  start(node: ExecutableDefinition): void {
    if (node.directives.length) this.countDirectives(node.directives.length);
    if (this.summaries) {
      this.summary = { selections: 0, aliases: 0, incrementalDirectives: 0, spreads: [] };
      this.summaries.set(node, this.summary);
    } else {
      this.selections = this.aliases = this.incrementalDirectives = 0;
      this.path = undefined;
      this.rootKeys = this.rootSelections = undefined;
      if (this.checks & Check.Root && node.kind === Kind.Operation) {
        this.rootKind = node.operation;
        this.rootLimit = this.rootBudget(this.rootKind);
        const items = node.selectionSet.selections;
        if (this.rootLimit !== Infinity) {
          if (items.length > this.rootLimit) this.rootKeys = new Set();
          else this.rootSelections = items;
        }
      }
    }
  }

  private countSelection(directives: readonly Directive[], alias: boolean): void {
    const length = directives.length;
    if (length) this.countDirectives(length);
    const incremental =
      length && this.checks & Check.IncrementalDirectives ? countIncremental(directives) : 0;
    const summary = this.summary;
    const { limits } = this.policy;
    if (summary) {
      summary.selections++;
      if (alias) summary.aliases++;
      if (incremental) {
        summary.incrementalDirectives += incremental;
        if (summary.incrementalDirectives > limits.maxIncrementalDirectives) {
          reject('maxIncrementalDirectives');
        }
      }
    } else {
      if (this.checks & Check.Selections && ++this.selections > limits.maxExpandedSelections) {
        reject('maxExpandedSelections');
      }
      if (this.checks & Check.Aliases && alias && ++this.aliases > limits.maxAliasesPerOperation) {
        reject('maxAliasesPerOperation');
      }
      if (
        incremental &&
        (this.incrementalDirectives += incremental) > limits.maxIncrementalDirectives
      ) {
        reject('maxIncrementalDirectives');
      }
    }
  }

  private openRootKeys(selection: SelectionSet['selections'][number]): void {
    const items = this.rootSelections;
    if (!items) return;

    const end = items.indexOf(selection);
    if (end < 0) return;

    const keys = (this.rootKeys = new Set());
    for (let i = 0; i < end; i++) {
      const item = items[i];
      if (item.kind === Kind.Field) keys.add(item.alias ?? item.name);
    }

    this.rootSelections = undefined;
  }

  selection(selection: Exclude<SelectionSet['selections'][number], Field>): void {
    this.countSelection(selection.directives, false);
    if (selection.kind === Kind.InlineFragment) {
      if (!this.path) this.openRootKeys(selection);
      return;
    }
    if (!this.fragments.has(selection.name)) this.missingTarget = true;
    this.summary?.spreads.push(selection.name);
  }

  field(node: Field, frame: AdmissionFrame, compiled: FieldAdmission | undefined): void {
    if (this.checks & Check.Count) this.countSelection(node.directives, node.alias !== null);
    const { name } = node;
    if (
      this.checks & Check.Deny &&
      this.policy.denyIntrospection &&
      (name === '__type' || name === '__schema')
    ) {
      throw new AdmissionRejection({
        message: 'GraphQL introspection is disabled.',
        extensions: { code: 'INTROSPECTION_DISABLED' },
      });
    }

    const parent = this.path;
    const keys = !parent && this.rootKeys;
    if (keys) {
      if (!compiled && node.selectionSet) this.path = frame;
      keys.add(node.alias ?? name);
      if (keys.size > this.rootLimit) {
        reject(this.rootKind === 'mutation' ? 'maxMutationRootKeys' : 'maxQueryRootKeys');
      }
    }
    if (!(this.checks & Check.Path) || !compiled) return;
    if (this.facts) this.facts.set(node, compiled);
    else if (this.checkedField(frame, parent, node.selectionSet !== null, compiled)) {
      this.path = frame;
    }
  }

  private checkedField(
    frame: AdmissionFrame,
    parent: AdmissionFrame | undefined,
    nested: boolean,
    compiled: FieldAdmission,
  ): boolean {
    const field = compiled.field;
    const type = frame.parentType;
    let inIntrospection = parent?.admissionIntrospection === true;
    let depth = (parent?.admissionDepth ?? 0) + 1;
    let lists = parent?.admissionLists ?? 0;
    if (compiled.introspectionRoot && !inIntrospection) {
      inIntrospection = true;
      depth = 1;
      lists = 0;
    }
    const bounds = inIntrospection ? compiled.introspection : compiled.ordinary;
    lists += compiled.listDepth;
    if (this.checks & Check.Depth && depth > bounds.maxDepth) reject('maxDepth');
    if (this.checks & Check.Lists && lists > bounds.maxListDepth) reject('maxListDepth');

    if (nested) {
      let repeats = 0;
      if (this.checks & Check.Repeats) {
        for (let ancestor = parent; ancestor; ancestor = ancestor.admissionParent) {
          if (ancestor.field === field && ancestor.parentType === type) {
            repeats = ancestor.admissionRepeats! + 1;
            break;
          }
        }
      }
      if (repeats > bounds.maxSelfReferences) reject('maxSelfReferences');
      frame.admissionDepth = depth;
      frame.admissionLists = lists;
      frame.admissionRepeats = repeats;
      frame.admissionIntrospection = inIntrospection;
      frame.admissionParent = parent;
    }
    return nested;
  }

  private nextPath(
    path: PathCounts | undefined,
    field: FieldAdmission,
    nested: boolean,
    introspection: boolean,
    reset = false,
  ): PathCounts | undefined {
    if (!path) return;

    const depth = reset ? 1 : path.depth + 1;
    const lists = (reset ? 0 : path.lists) + field.listDepth;
    const bounds = introspection ? field.introspection : field.ordinary;
    if (this.checks & Check.Depth && depth > bounds.maxDepth) reject('maxDepth');
    if (this.checks & Check.Lists && lists > bounds.maxListDepth) reject('maxListDepth');
    if (!nested) return;

    let repeats: Map<FieldAdmission, number> | undefined;
    if (this.checks & Check.Repeats) {
      const count = path.repeats?.get(field) ?? 0;
      if (count > bounds.maxSelfReferences) reject('maxSelfReferences');
      repeats = new Map(path.repeats);
      repeats.set(field, count + 1);
    }
    return { depth, lists, repeats };
  }

  private checkPaths(order: readonly ExecutableDefinition[]): void {
    const incoming = new Map<Fragment, Paths>();
    for (let i = order.length - 1; i >= 0; i--) {
      const definition = order[i];
      const start = definition.kind === Kind.Operation ? rootPaths : incoming.get(definition);
      if (!start) continue;
      const stack = [{ set: definition.selectionSet, paths: start }];
      while (stack.length) {
        const { set, paths } = stack.pop()!;
        for (const node of set.selections) {
          if (node.kind === Kind.FragmentSpread) {
            const target = this.fragments.get(node.name)!;
            const prior = incoming.get(target);
            incoming.set(
              target,
              prior ? [mergePaths(prior[0], paths[0]), mergePaths(prior[1], paths[1])] : paths,
            );
          } else if (node.kind === Kind.InlineFragment) {
            stack.push({ set: node.selectionSet, paths });
          } else {
            const field = this.facts!.get(node);
            if (!field) continue;
            const nested = node.selectionSet !== null;
            const inspection = this.nextPath(paths[1], field, nested, true);
            if (field.introspectionRoot) {
              const entry = this.nextPath(paths[0], field, nested, true, true);
              if (node.selectionSet) {
                stack.push({
                  set: node.selectionSet,
                  paths: [undefined, mergePaths(entry, inspection)],
                });
              }
            } else {
              const ordinary = this.nextPath(paths[0], field, nested, false);
              if (node.selectionSet) {
                stack.push({ set: node.selectionSet, paths: [ordinary, inspection] });
              }
            }
          }
        }
      }
    }
  }

  private checkRootKeys(order: readonly ExecutableDefinition[]): void {
    const query = this.rootBudget('query');
    const mutation = this.rootBudget('mutation');
    const max = Math.max(query === Infinity ? 0 : query, mutation === Infinity ? 0 : mutation);
    if (!max) return;

    const fragments = new Map<Fragment, ReadonlySet<string> | null>();
    for (const definition of order) {
      const budget =
        definition.kind === Kind.Fragment ? max : this.rootBudget(definition.operation);
      if (budget === Infinity) continue;

      const keys = new Set<string>();
      const stack = [definition.selectionSet];
      let overflow = false;
      search: while (stack.length) {
        for (const node of stack.pop()!.selections) {
          if (node.kind === Kind.InlineFragment) {
            stack.push(node.selectionSet);
            continue;
          }
          if (node.kind === Kind.FragmentSpread) {
            const inherited = fragments.get(this.fragments.get(node.name)!)!;
            if (inherited === null) {
              overflow = true;
              break search;
            }
            for (const key of inherited) {
              keys.add(key);
              if (keys.size > budget) break search;
            }
          } else {
            keys.add(node.alias ?? node.name);
            if (keys.size > budget) break search;
          }
        }
      }
      overflow ||= keys.size > budget;
      if (definition.kind === Kind.Fragment) fragments.set(definition, overflow ? null : keys);
      else if (overflow) {
        reject(definition.operation === 'mutation' ? 'maxMutationRootKeys' : 'maxQueryRootKeys');
      }
    }
  }

  finish(): boolean {
    if (this.missingTarget) return false;
    if (!this.summaries) return true;

    const finished = new Set<Summary>();
    const active = new Set<Summary>();
    const order: ExecutableDefinition[] = [];
    for (const [definition, graph] of this.summaries) {
      if (finished.has(graph)) continue;
      active.add(graph);
      const stack = [{ definition, facts: graph, index: 0 }];
      while (stack.length) {
        const frame = stack[stack.length - 1];
        if (frame.index === frame.facts.spreads.length) {
          active.delete(frame.facts);
          finished.add(frame.facts);
          order.push(frame.definition);
          stack.pop();
          if (frame.facts.selections > this.policy.limits.maxExpandedSelections) {
            reject('maxExpandedSelections');
          }
          if (
            this.checks & Check.IncrementalDirectives &&
            frame.facts.incrementalDirectives > this.policy.limits.maxIncrementalDirectives
          ) {
            reject('maxIncrementalDirectives');
          }
          continue;
        }
        const targetDefinition = this.fragments.get(frame.facts.spreads[frame.index])!;
        const target = this.summaries.get(targetDefinition)!;
        if (active.has(target)) return false;
        if (!finished.has(target)) {
          active.add(target);
          stack.push({ definition: targetDefinition, facts: target, index: 0 });
          continue;
        }
        frame.index++;
        frame.facts.selections = limitSum(
          frame.facts.selections,
          target.selections,
          this.policy.limits.maxExpandedSelections,
        );
        frame.facts.aliases = limitSum(
          frame.facts.aliases,
          target.aliases,
          this.policy.limits.maxAliasesPerOperation,
        );
        frame.facts.incrementalDirectives = limitSum(
          frame.facts.incrementalDirectives,
          target.incrementalDirectives,
          this.policy.limits.maxIncrementalDirectives,
        );
      }
    }

    for (const [definition, graph] of this.summaries) {
      if (
        definition.kind === Kind.Operation &&
        graph.aliases > this.policy.limits.maxAliasesPerOperation
      ) {
        reject('maxAliasesPerOperation');
      }
    }

    if (this.checks & (Check.Depth | Check.Lists | Check.Repeats)) this.checkPaths(order);
    if (this.checks & Check.Root) this.checkRootKeys(order);
    return true;
  }

  leaveField(frame: AdmissionFrame): void {
    if (this.path === frame) this.path = frame.admissionParent;
  }
}
