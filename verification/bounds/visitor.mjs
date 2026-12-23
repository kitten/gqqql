// @ref LLP 0006#design-notes
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { Kind, isExecutableDefinition, isSelection } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { Break, Next, Skip, compose, fold, visit, visitAll, visitorsOf } from '@gqqql/visitor';

const flows = {
  next: ['enter', Next],
  skip: ['enter', Skip],
  stop: ['enter', Break],
  finish: ['leave', Break],
  ignored: ['leave', Skip],
};

function walk(node, path, events) {
  events.push({ node, path, phase: 'enter' });
  for (const [key, value] of Object.entries(node)) {
    if (Array.isArray(value)) {
      value.forEach((child, i) => walk(child, [...path, key, i], events));
    } else if (value && typeof value === 'object') {
      walk(value, [...path, key], events);
    }
  }
  events.push({ node, path, phase: 'leave' });
}

export function visitorProperties({ property }) {
  property({
    name: 'visitor independent controls',
    states: ['guards', 'all', 'members', 'callbacks'],
    examples: [
      ['skip', 'stop', 'skip'],
      ['skip', 'finish', 'ignored', 'next'],
      ['finish', 'skip', 'stop'],
      ['next'],
      [],
    ].map((rules, depth) => ({ rules, depth })),
    arbitrary: fc.record({
      rules: fc.array(fc.constantFrom(...Object.keys(flows)), { maxLength: 7 }),
      depth: fc.nat(4),
    }),
    predicate({ rules, depth }, observe) {
      const nested = 'child { '.repeat(depth) + 'inner ...F' + ' }'.repeat(depth);
      const root = parse(
        'query Q { branch { ' + nested + ' } sibling } fragment F on T { ... on U { value } }',
      );
      const events = [];
      walk(root, [], events);
      const enters = events.filter(event => event.phase === 'enter');
      const nodes = enters.map(event => event.node);
      const branch = nodes.find(node => node.name === 'branch');
      const inner = nodes.find(node => node.name === 'inner');

      // @ref LLP 0003#ast-shape
      const guards = nodes.map(node => [isExecutableDefinition(node), isSelection(node)]);
      observe('guards', guards);
      assert.deepEqual(
        guards,
        enters.map(({ path }) => [path.at(-2) === 'definitions', path.at(-2) === 'selections']),
      );

      const all = [];
      visitAll(root, {
        enter(node) {
          all.push(['enter', nodes.indexOf(node)]);
          return Break;
        },
        leave(node) {
          all.push(['leave', nodes.indexOf(node)]);
          return Skip;
        },
      });
      observe('all', all);
      assert.deepEqual(
        all,
        events.map(({ node, phase }) => [phase, nodes.indexOf(node)]),
      );

      const calls = [];
      const expected = [];
      const visitors = rules.map((rule, index) => {
        const [phase, flow] = flows[rule];
        const target = index % 2 ? inner : branch;
        const hook =
          when =>
          (node, { path }) => {
            calls.push([index, when, nodes.indexOf(node), path.slice()]);
            if (node === target && when === phase) return flow;
          };
        const start = events.findIndex(e => e.node === target);
        const end = events.findLastIndex(e => e.node === target);
        for (const [i, event] of events.entries()) {
          if (rule === 'skip' && i > start && i <= end) continue;
          if (rule === 'stop' && i > start) break;
          if (rule === 'finish' && i > end) break;
          expected.push({ i, call: [index, event.phase, nodes.indexOf(event.node), event.path] });
        }
        return { enter: hook('enter'), leave: hook('leave') };
      });
      const composed = compose(compose(...visitors.slice(0, 2)), ...visitors.slice(2));
      const members = visitorsOf(composed).map(member => visitors.indexOf(member));
      observe('members', members);
      assert.deepEqual(
        members,
        visitors.map((_, index) => index),
      );
      visit(root, composed);
      observe('callbacks', calls);
      assert.deepEqual(
        calls,
        expected.sort((a, b) => a.i - b.i).map(row => row.call),
      );
    },
  });

  property({
    name: 'visitor fold edits',
    states: ['parents', 'edits', 'sharing'],
    examples: [
      ['keep'],
      ['drop'],
      ['rename'],
      ['keep', 'drop', 'rename', 'keep'],
      ['rename', 'drop', 'drop'],
    ],
    arbitrary: fc.array(fc.constantFrom('keep', 'drop', 'rename'), { minLength: 1, maxLength: 10 }),
    predicate(edits, observe) {
      const names = edits.map((_, i) => 'f' + i);
      const root = parse('{ box { ' + names.join(' ') + ' } }').definitions[0].selectionSet
        .selections[0];
      const before = structuredClone(root);
      const fields = root.selectionSet.selections;
      const parents = [];
      const result = fold(root, {
        [Kind.Field](node) {
          if (node.name === 'box') {
            parents.push(['box', node.selectionSet.selections.map(field => field.name)]);
            return undefined;
          }
          const edit = edits[fields.indexOf(node)];
          if (edit === 'drop') return undefined;
          return edit === 'rename' ? { ...node, name: node.name + 'x' } : node;
        },
        [Kind.SelectionSet](node) {
          parents.push(['set', node.selections.map(field => field.name)]);
          return undefined;
        },
      });
      const kept = edits.flatMap((edit, i) => (edit === 'drop' ? [] : [i]));
      const expected = kept.map(i => names[i] + (edits[i] === 'rename' ? 'x' : ''));
      observe('parents', parents);
      assert.deepEqual(parents, [
        ['set', expected],
        ['box', expected],
      ]);
      const after = result.selectionSet.selections;
      observe(
        'edits',
        after.map(field => field.name),
      );
      assert.deepEqual(result, {
        ...before,
        selectionSet: {
          ...before.selectionSet,
          selections: kept.map((i, j) => ({
            ...before.selectionSet.selections[i],
            name: expected[j],
          })),
        },
      });
      assert.deepEqual(root, before);
      const sharing = [
        result === root,
        result.selectionSet === root.selectionSet,
        after === fields,
        ...kept.map((i, j) => after[j] === fields[i]),
      ];
      const unchanged = edits.every(edit => edit === 'keep');
      observe('sharing', sharing);
      assert.deepEqual(sharing, [
        unchanged,
        unchanged,
        unchanged,
        ...kept.map(i => edits[i] === 'keep'),
      ]);
    },
  });
}
