/// <reference lib="esnext.iterator" />

/*
 * LLP 0007 and LLP 0012. Spec §3.1, §3.3 and §3.4.1.
 * Models the SDL builder contract for packages/schema/src/index.ts.
 * The source document is already parsed and has valid, distinct definitions
 * and additions. See README.md for the TypeSystem projection and its scope.
 */

type Name = 'Query' | 'Item';
type Wrapper = 'list' | 'nonNull';
type Operation = 'query' | 'mutation';
type Ref = { name: Name; wrappers: Wrapper[] };
type Field = { name: string; type: Ref };
type Definition = { name: Name; fields: Field[] };
type Root = { operation: Operation; type: Name };
type Entry = { slot: number; ready: boolean; fields: Field[]; targets: number[] };

const names = new Set<Name>(['Query', 'Item']);
const field = (name: string, target: Name, wrappers: Wrapper[]): Field => ({
  name,
  type: { name: target, wrappers },
});
const item = field('item', 'Item', ['nonNull', 'list', 'nonNull']);
const back = field('back', 'Query', []);
const sibling = field('sibling', 'Item', []);
const other = field('other', 'Query', ['list']);
const related = field('related', 'Item', ['nonNull']);
const query: Definition = { name: 'Query', fields: [item] };
const itemType: Definition = { name: 'Item', fields: [back] };
const queryFirst: Definition = { name: 'Query', fields: [sibling] };
const querySecond: Definition = { name: 'Query', fields: [other] };
const itemExtension: Definition = { name: 'Item', fields: [related] };
const explicitQuery: Root = { operation: 'query', type: 'Item' };
const explicitMutation: Root = { operation: 'mutation', type: 'Query' };
const defaultQuery: Root = { operation: 'query', type: 'Query' };

let reverseDefinitions!: boolean;
let reverseExtensions!: boolean;
let explicitSchema!: boolean;

const definitions = () => reverseDefinitions ? [itemType, query] : [query, itemType];
const extensions = () => reverseExtensions
  ? [querySecond, itemExtension, queryFirst]
  : [queryFirst, itemExtension, querySecond];

const empty: Entry = { slot: 0, ready: false, fields: [], targets: [] };
let table: Record<Name, Entry> = { Query: empty, Item: empty };
let registered = 0;
let pending: Record<Name, Field[]> = { Query: [], Item: [] };
let applied = 0;
let roots: Root[] = [];
let published = false;

// Slot zero means absent. Reservation assigns a stable identity before
// finalizers resolve any references, including cycles and self-references.
export const reserve = () => {
  if (registered === definitions().length) return;
  const definition = definitions()[registered];
  table[definition.name] = { slot: registered + 1, ready: false, fields: [], targets: [] };
  pending[definition.name] = definition.fields;
  registered = registered + 1;
};

export const overlay = () => {
  if (registered !== definitions().length || applied === extensions().length) return;
  const extension = extensions()[applied];
  pending[extension.name] = [...pending[extension.name], ...extension.fields];
  applied = applied + 1;
};

export const finalize = (name: Name) => {
  if (applied !== extensions().length || table[name].ready) return;
  const fields = pending[name];
  const targets = fields.map((f) => table[f.type.name].slot);
  table[name] = { slot: table[name].slot, ready: true, fields, targets };
};

export const publish = () => {
  if (published || !names.values().every((name) => table[name].ready)) return;
  const declared = explicitSchema ? [explicitQuery] : [];
  const fromExtensions = explicitSchema ? [explicitMutation] : [];
  roots = explicitSchema ? [...declared, ...fromExtensions] : [defaultQuery];
  published = true;
};

/** @terminating */
export const finished = () => published;

/* @ref LLP 0023#schema-slots */
export const placeholdersAreEmpty = () =>
  names.values().every((name) => table[name].ready || table[name].fields.length === 0);

// Symbolic projection of TypeSystem!Extended(S).types[*].fields for this
// fixture family. The two extension orders have distinct expected sequences.
const expectedItemFields = [back, related];
/* @ref LLP 0023#schema-publication */
export const orderedFieldsAgree = () =>
  (!table.Query.ready || table.Query.fields ===
    (reverseExtensions ? [item, other, sibling] : [item, sibling, other])) &&
  (!table.Item.ready || table.Item.fields === expectedItemFields);

// Compare both name lookup and finalization against definition order. Check
// target slots independently of the chosen field order.
const expectedSlot = (name: Name) => (name === 'Query') === reverseDefinitions ? 2 : 1;
/* @ref LLP 0023#schema-slots */
export const referencesAgree = () =>
  definitions().slice(0, registered).every((d) => table[d.name].slot === expectedSlot(d.name)) &&
  names.values().every((name) => !table[name].ready ||
    table[name].targets === table[name].fields.map((f) => expectedSlot(f.type.name)));

// Symbolic projection of TypeSystem!RootTypeName(TypeSystem!Extended(S), op).
/* @ref LLP 0023#schema-publication */
export const rootsAgree = () =>
  !published || roots === (explicitSchema ? [explicitQuery, explicitMutation] : [defaultQuery]);
