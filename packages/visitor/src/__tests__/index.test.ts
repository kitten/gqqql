import { expect, test } from 'vitest';
import { Kind } from '@gqqql/ast';
import type { Field, SelectionSet, TypeRef } from '@gqqql/ast';
import { Break, Next, Skip, compose, fold, visit, visitAll, visitorsOf } from '../index';
import type { Visitor } from '../index';

function field(name: string, selectionSet: SelectionSet | null = null): Field {
  return Object.freeze({
    kind: Kind.Field,
    name,
    alias: null,
    arguments: [],
    directives: [],
    selectionSet,
  });
}

const inner = field('inner');
const sibling = field('sibling');
const branch = field(
  'branch',
  Object.freeze({
    kind: Kind.SelectionSet,
    selections: Object.freeze([inner]),
  }),
);
const root: SelectionSet = Object.freeze({
  kind: Kind.SelectionSet,
  selections: Object.freeze([branch, sibling]),
});

test('stops reading siblings on the last active break and restores skipped visitors', () => {
  const children = [inner, sibling];
  Object.defineProperty(children, 1, {
    get() {
      throw new Error('unobserved sibling');
    },
  });
  const parent = field('parent', { kind: Kind.SelectionSet, selections: children });
  const seen: string[] = [];
  visit(
    { kind: Kind.SelectionSet, selections: [parent, sibling] },
    compose(
      {
        enter(node) {
          if (node.kind === Kind.Field) seen.push(node.name);
          return node === parent ? Skip : Next;
        },
      },
      { enter: node => (node === inner ? Break : Next) },
    ),
  );
  expect(seen).toEqual(['parent', 'sibling']);
});

test('composes in traversal order and scopes enter Skip and leave Break to each visitor', () => {
  const events: string[] = [];
  const skip: Visitor = {
    enter(node) {
      if (node.kind === Kind.Field) {
        events.push('skip enters ' + node.name);
        return node === branch ? Skip : Next;
      }
      return Next;
    },
    leave(node) {
      if (node.kind === Kind.Field) events.push('skip leaves ' + node.name);
      return Next;
    },
  };
  const stop: Visitor = {
    enter(node) {
      if (node.kind === Kind.Field) events.push('stop enters ' + node.name);
      return Next;
    },
    leave(node) {
      return node === inner ? Break : Next;
    },
  };
  const record: Visitor = {
    enter(node, { path }) {
      if (node.kind === Kind.Field) events.push(node.name + ' at ' + path.join('.'));
      return Next;
    },
    leave(node) {
      if (node.kind === Kind.Field) events.push('record leaves ' + node.name);
      return Skip;
    },
  };

  const composed = compose(compose(skip, stop), record);
  expect(visitorsOf(composed)).toEqual([skip, stop, record]);
  visit(root, composed);
  const expected = [
    'skip enters branch',
    'stop enters branch',
    'branch at selections.0',
    'stop enters inner',
    'inner at selections.0.selectionSet.selections.0',
    'record leaves inner',
    'record leaves branch',
    'skip enters sibling',
    'sibling at selections.1',
    'skip leaves sibling',
    'record leaves sibling',
  ];
  expect(events).toEqual(expected);
  events.length = 0;
  visit(root, composed);
  expect(events).toEqual(expected);
});

test('all visitors can skip or break without reading any child edge', () => {
  const node: SelectionSet = {
    kind: Kind.SelectionSet,
    get selections(): SelectionSet['selections'] {
      throw new Error('unexpected descent');
    },
  };
  visit(node, compose({ enter: () => Skip }, { enter: () => Break }));
  visit(node, { enter: () => Break });
  visit(node, compose());
});

test('a single visitor skips the subtree and stops at a leave break', () => {
  const events: string[] = [];
  const rule: Visitor = {
    enter(node, { path }) {
      events.push('enter ' + path.join('.'));
      return node === branch ? Skip : Next;
    },
    leave(node, { path }) {
      events.push('leave ' + path.join('.'));
      return node === sibling ? Break : Next;
    },
  };
  for (const visitor of [rule, compose(rule)]) {
    events.length = 0;
    visit(root, visitor);
    expect(events).toEqual([
      'enter ',
      'enter selections.0',
      'enter selections.1',
      'leave selections.1',
    ]);
  }
});

test('restores skipped visitors in order after the last active visitor breaks inside a subtree', () => {
  const events: string[] = [];
  function skipBranch(name: string): Visitor {
    return {
      enter(node) {
        if (node.kind === Kind.Field) events.push(name + ' enters ' + node.name);
        return node === branch ? Skip : Next;
      },
      leave(node) {
        if (node.kind === Kind.Field) events.push(name + ' leaves ' + node.name);
        return Next;
      },
    };
  }
  visit(
    root,
    compose(
      skipBranch('first'),
      {
        enter(node) {
          if (node.kind === Kind.Field) events.push('stop enters ' + node.name);
          return node === inner ? Break : Next;
        },
      },
      skipBranch('last'),
    ),
  );
  expect(events).toEqual([
    'first enters branch',
    'stop enters branch',
    'last enters branch',
    'stop enters inner',
    'first enters sibling',
    'last enters sibling',
    'first leaves sibling',
    'last leaves sibling',
  ]);
});

test('nested traversals have independent composition state and read each edge once per walk', () => {
  let reads = 0;
  let enters = 0;
  const node: SelectionSet = {
    kind: Kind.SelectionSet,
    get selections() {
      reads++;
      return root.selections;
    },
  };
  const composed = compose(
    {
      enter(current) {
        if (current === node) visit(sibling, composed);
        return current === sibling ? Break : Next;
      },
    },
    {
      enter() {
        enters++;
        return Next;
      },
    },
  );
  visit(node, composed);
  expect(reads).toBe(1);
  expect(enters).toBe(6);
});

test('visits SDL argument descriptions, types, and defaults in source order', () => {
  const kinds: Kind[] = [];
  visit(
    {
      kind: Kind.FieldDefinition,
      name: 'field',
      description: null,
      directives: [],
      arguments: [
        {
          kind: Kind.InputValueDefinition,
          name: 'arg',
          directives: [],
          description: { kind: Kind.String, value: 'Input', block: false },
          type: { kind: Kind.NamedType, name: 'String' },
          defaultValue: { kind: Kind.String, value: 'default', block: false },
        },
      ],
      type: { kind: Kind.NamedType, name: 'Int' },
    },
    {
      enter(node) {
        kinds.push(node.kind);
        return Next;
      },
    },
  );
  expect(kinds).toEqual([
    Kind.FieldDefinition,
    Kind.InputValueDefinition,
    Kind.String,
    Kind.NamedType,
    Kind.String,
    Kind.NamedType,
  ]);
});

test('fold runs bottom-up and copies only ancestors and lists on the edited path', () => {
  expect(fold(root, { [Kind.Field]: node => node })).toBe(root);
  const changed = fold(root, {
    [Kind.Field](node) {
      if (node === inner) return { ...node, name: 'renamed' };
      if (node.name === 'branch') {
        expect(node.selectionSet?.selections[0]).toMatchObject({ name: 'renamed' });
      }
      return node;
    },
  });

  expect(changed).not.toBe(root);
  expect(changed.selections).not.toBe(root.selections);
  expect(changed.selections[0]).not.toBe(branch);
  expect(changed.selections[1]).toBe(sibling);
  expect(inner.name).toBe('inner');
  const changedBranch = changed.selections[0];
  expect(changedBranch).toMatchObject({
    selectionSet: { selections: [{ name: 'renamed' }] },
  });
  if (changedBranch.kind === Kind.Field) {
    expect(changedBranch.arguments).toBe(branch.arguments);
    expect(changedBranch.directives).toBe(branch.directives);
  }
});

test('visits and folds type wrappers without nesting calls', () => {
  let root: TypeRef = { kind: Kind.NamedType, name: 'Int' };
  const depth = 12000;
  for (let i = 0; i < depth; i++) root = { kind: Kind.ListType, type: root };
  let count = 0;
  visitAll(root, {
    enter() {
      count++;
    },
    leave() {
      count++;
    },
  });
  expect(count).toBe((depth + 1) * 2);
  const visitor: Visitor = {
    enter(node, info) {
      if (node.kind === Kind.NamedType) count = info.path.length;
      return Next;
    },
  };
  for (const rule of [visitor, compose(visitor, { enter: () => Skip })]) {
    count = 0;
    visit(root, rule);
    expect(count).toBe(depth);
  }
  let edited: TypeRef = fold(root, { [Kind.NamedType]: node => ({ ...node, name: 'ID' }) });
  while (edited.kind !== Kind.NamedType) edited = edited.type;
  expect(edited.name).toBe('ID');
});

test('void visitors continue and visitAll accepts either hook alone', () => {
  const seen: string[] = [];
  visit(root, {
    enter(node) {
      if (node.kind === Kind.Field) seen.push(node.name);
    },
  });
  visitAll(root, {
    leave(node) {
      if (node.kind === Kind.Field) seen.push(node.name);
    },
  });
  visitAll(root, { enter() {} });
  expect(seen).toEqual(['branch', 'inner', 'sibling', 'inner', 'branch', 'sibling']);
});

test('fold deletes only list elements returned as undefined', () => {
  const list = { ...root, selections: [inner, branch, sibling, inner] };
  const edited = fold(list, {
    [Kind.Field]: node => (node === inner ? undefined : node),
    [Kind.SelectionSet]: () => undefined,
  });
  expect(edited.selections).toEqual([
    { ...branch, selectionSet: { ...branch.selectionSet, selections: [] } },
    sibling,
  ]);
  expect(edited.selections[1]).toBe(sibling);
  expect(list.selections).toHaveLength(4);
});
