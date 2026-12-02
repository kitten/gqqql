// @ref LLP 0018#admission-pipeline
import { Kind, type Document, type ExecutableDefinition, type Field, type Fragment, type OperationKind, type SelectionSet } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { isCompositeType, rootType, type Field as SchemaField, type OutputType, type Schema, type SchemaPointer } from '@gqqql/schema';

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

export interface AdmissionPointer extends SchemaPointer {
  readonly selected: FieldAdmission | undefined;
}

export interface AdmissionPolicy {
  readonly limits: DepthBudget & {
    readonly maxAliasesPerOperation: number;
    readonly maxDirectivesPerDocument: number;
    readonly maxDirectivesPerLocation: number;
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
  readonly scopes: ReadonlyMap<OutputType, AdmissionScope>;
}

const parserAdmissionBounds = Symbol.for('gqqql.parser.admissionBounds');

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
  Path = Depth | Lists | Repeats | Root,
  Count = Selections | Aliases | Directives | Location,
  All = Path | Count | Deny,
}

export function createAdmissionPointer(
  schema: Schema, policy: AdmissionPolicy, root: OperationKind | { readonly typeCondition: string },
): AdmissionPointer {
  const { scopes } = policy;
  const stack: (AdmissionScope | undefined)[] = [];
  function condition(name: string): AdmissionScope | undefined {
    const type = schema.types.get(name);
    return isCompositeType(type) ? scopes.get(type) : undefined;
  }
  const type = typeof root === 'string' ? rootType(schema, root) : undefined;
  let current = typeof root === 'string' ? (type && scopes.get(type)) : condition(root.typeCondition);
  let selected: FieldAdmission | undefined;
  return {
    get current() { return current?.type; },
    get selected() { return selected; },
    selectField(name) {
      selected = current?.fields.get(name);
      stack.push(current);
      current = selected?.next;
      return selected?.field;
    },
    selectCondition(name) {
      stack.push(current);
      if (name !== null) current = condition(name);
      return current?.type;
    },
    leave() {
      if (stack.length) current = stack.pop();
      return current?.type;
    },
  };
}

export function pendingAdmissionChecks(document: Document, policy: AdmissionPolicy): number {
  const proof = (document as Document & { [parserAdmissionBounds]?: number })[parserAdmissionBounds];
  if (!proof) return Check.All;
  const tokens = proof >>> 16;
  const nesting = (proof >>> 6) & 0x3ff;
  const { limits } = policy;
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
  if ((proof & 0x3f) > limits.maxDirectivesPerLocation) checks |= Check.Location;
  if (tokens <= policy.safeRootTokens) return checks;
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Operation) return Check.All;
    const root = definition.operation === 'query' ? limits.maxQueryRootKeys :
      definition.operation === 'mutation' ? limits.maxMutationRootKeys : Infinity;
    if (definition.selectionSet.selections.length > root) {
      checks |= Check.Root;
      break;
    }
  }
  return checks;
}

export function comparisonBudget(remaining = Infinity): (() => void) | undefined {
  if (remaining !== Infinity) return () => {
    if (remaining-- === 0) reject('maxFieldMergeComparisons');
  };
}

interface Summary {
  selections: number;
  aliases: number;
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
  admissionField?: FieldAdmission;
}

export class AdmissionRejection {
  constructor(readonly issue: ErrorRecord) {}
}

function reject(name: string): never {
  throw new AdmissionRejection({ message: 'GraphQL document exceeds ' + name + '.',
    extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } });
}

function limitSum(left: number, right: number, ceiling: number): number {
  return right > ceiling - left ? Infinity : left + right;
}

export class Admission {
  private readonly summaries: Map<ExecutableDefinition, Summary> | undefined;
  private readonly facts: Map<Field, AdmissionFrame> | undefined;
  private summary: Summary | undefined;
  private rootKeys: Set<string> | undefined;
  private rootSelections: SelectionSet['selections'] | undefined;
  private rootLimit = Infinity;
  private rootKind: OperationKind = 'query';
  private path: AdmissionFrame | undefined;
  private selections = 0;
  private aliases = 0;
  private directives = 0;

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
    if ((this.checks & Check.Location) && length > this.policy.limits.maxDirectivesPerLocation) reject('maxDirectivesPerLocation');
    if ((this.checks & Check.Directives) && (this.directives += length) > this.policy.limits.maxDirectivesPerDocument) reject('maxDirectivesPerDocument');
  }

  private rootBudget(operation: OperationKind): number {
    return operation === 'query' ? this.policy.limits.maxQueryRootKeys :
      operation === 'mutation' ? this.policy.limits.maxMutationRootKeys : Infinity;
  }

  start(node: ExecutableDefinition): void {
    if (node.directives.length) this.countDirectives(node.directives.length);
    if (this.summaries) {
      this.summary = { selections: 0, aliases: 0, spreads: [] };
      this.summaries.set(node, this.summary);
    } else {
      this.selections = this.aliases = 0;
      this.path = undefined;
      this.rootKeys = this.rootSelections = undefined;
      if ((this.checks & Check.Root) && node.kind === Kind.Operation) {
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

  private countSelection(directives: number, alias: boolean): void {
    if (directives) this.countDirectives(directives);
    const summary = this.summary;
    if (summary) {
      summary.selections++;
      if (alias) summary.aliases++;
    } else {
      const { limits } = this.policy;
      if ((this.checks & Check.Selections) && ++this.selections > limits.maxExpandedSelections) reject('maxExpandedSelections');
      if ((this.checks & Check.Aliases) && alias && ++this.aliases > limits.maxAliasesPerOperation) reject('maxAliasesPerOperation');
    }
  }

  private openRootKeys(selection: SelectionSet['selections'][number]): void {
    const items = this.rootSelections;
    if (!items) return;
    const end = items.indexOf(selection);
    if (end < 0) return;
    const keys = this.rootKeys = new Set();
    for (let i = 0; i < end; i++) {
      const item = items[i];
      if (item.kind === Kind.Field) keys.add(item.alias ?? item.name);
    }
    this.rootSelections = undefined;
  }

  selection(selection: Exclude<SelectionSet['selections'][number], Field>): void {
    this.countSelection(selection.directives.length, false);
    if (selection.kind === Kind.InlineFragment) {
      if (!this.path) this.openRootKeys(selection);
      return;
    }
    if (!this.summary || !this.fragments.has(selection.name)) {
      throw new AdmissionRejection({ message: 'Unknown fragment ' + selection.name + '.' });
    }
    this.summary.spreads.push(selection.name);
  }

  field(node: Field, frame: AdmissionFrame, compiled: FieldAdmission | undefined): void {
    if (this.checks & Check.Count) this.countSelection(node.directives.length, node.alias !== null);
    const { name } = node;
    if ((this.checks & Check.Deny) && this.policy.denyIntrospection && (name === '__type' || name === '__schema')) {
      throw new AdmissionRejection({
        message: 'GraphQL introspection is disabled.', extensions: { code: 'INTROSPECTION_DISABLED' },
      });
    }

    const parent = this.path;
    if (!parent) {
      if (!frame.field && node.selectionSet && this.rootSelections?.some(item => item.kind !== Kind.Field)) {
        this.openRootKeys(node);
      }
      const keys = this.rootKeys;
      if (keys) {
        keys.add(node.alias ?? name);
        if (keys.size > this.rootLimit) reject(this.rootKind === 'mutation' ? 'maxMutationRootKeys' : 'maxQueryRootKeys');
      }
    }
    if (!(this.checks & Check.Path) || !compiled) return;
    if (this.facts) {
      frame.admissionField = compiled;
      this.facts.set(node, frame);
    } else if (this.checkedField(frame, parent, node.selectionSet !== null, compiled)) this.path = frame;
  }

  private checkedField(frame: AdmissionFrame, parent: AdmissionFrame | undefined, nested: boolean, compiled: FieldAdmission): boolean {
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
    if ((this.checks & Check.Depth) && depth > bounds.maxDepth) reject('maxDepth');
    if ((this.checks & Check.Lists) && lists > bounds.maxListDepth) reject('maxListDepth');

    if (nested) {
      let repeats = 0;
      if (this.checks & Check.Repeats) for (let ancestor = parent; ancestor; ancestor = ancestor.admissionParent) {
        if (ancestor.field === field && ancestor.parentType === type) {
          repeats = ancestor.admissionRepeats! + 1;
          break;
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

  private expandedDepth(definition: Extract<ExecutableDefinition, { kind: typeof Kind.Operation }>): void {
    const budget = this.rootBudget(definition.operation);
    const topKeys = budget === Infinity ? undefined : new Set<string>();
    const stack: { set: SelectionSet; depth: AdmissionFrame | undefined; index: number }[] = [
      { set: definition.selectionSet, depth: undefined, index: 0 },
    ];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const node = frame.set.selections[frame.index++];
      if (!node) {
        stack.pop();
      } else if (node.kind === Kind.Field) {
        if (!frame.depth && topKeys) {
          topKeys.add(node.alias ?? node.name);
          if (topKeys.size > budget) reject(definition.operation === 'mutation' ? 'maxMutationRootKeys' : 'maxQueryRootKeys');
        }
        const selected = this.facts!.get(node);
        if (!selected) continue;
        if (this.checkedField(selected, frame.depth, node.selectionSet !== null, selected.admissionField!) && node.selectionSet) {
          stack.push({ set: node.selectionSet, depth: selected, index: 0 });
        }
      } else {
        const set = node.kind === Kind.InlineFragment ? node.selectionSet : this.fragments.get(node.name)!.selectionSet;
        stack.push({ set, depth: frame.depth, index: 0 });
      }
    }
  }

  finish(): void {
    if (!this.summaries) return;
    const finished = new Set<Summary>();
    const active = new Set<Summary>();
    for (const graph of this.summaries.values()) {
      if (finished.has(graph)) continue;
      active.add(graph);
      const stack = [{ facts: graph, index: 0 }];
      while (stack.length) {
        const frame = stack[stack.length - 1];
        if (frame.index === frame.facts.spreads.length) {
          active.delete(frame.facts);
          finished.add(frame.facts);
          stack.pop();
          if (frame.facts.selections > this.policy.limits.maxExpandedSelections) reject('maxExpandedSelections');
          continue;
        }
        const name = frame.facts.spreads[frame.index];
        const target = this.summaries.get(this.fragments.get(name)!)!;
        if (active.has(target)) {
          throw new AdmissionRejection({ message: 'Fragment ' + name + ' is part of a fragment spread cycle.' });
        }
        if (!finished.has(target)) {
          active.add(target);
          stack.push({ facts: target, index: 0 });
          continue;
        }
        frame.index++;
        frame.facts.selections = limitSum(frame.facts.selections, target.selections, this.policy.limits.maxExpandedSelections);
        frame.facts.aliases = limitSum(frame.facts.aliases, target.aliases, this.policy.limits.maxAliasesPerOperation);
      }
    }
    for (const [definition, graph] of this.summaries) {
      if (definition.kind !== Kind.Operation) continue;
      if (graph.aliases > this.policy.limits.maxAliasesPerOperation) reject('maxAliasesPerOperation');
      this.expandedDepth(definition);
    }
  }

  leaveField(frame: AdmissionFrame): void {
    if (this.path === frame) this.path = frame.admissionParent;
  }
}
