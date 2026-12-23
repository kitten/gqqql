// @ref LLP 0008#validation-api
import assert from 'node:assert/strict';
import { Kind } from '@gqqql/ast';
import { specifiedRules as rules, validate } from '@gqqql/validation';
import fc from 'fast-check';

export function validationShapeProperties({ api, property }) {
  const keys = Array.from({ length: 64 }, (_, i) => 'k' + i + ': Int').join(' ');
  const schema = api.schemaFromSDL('type Query { f(n: Int! ' + keys + '): Int }');
  property({
    name: 'validation rule composition',
    states: ['executable', 'mixed', 'missing', 'present', 'visits'],
    examples: [3, 7, 8, 9, 32].flatMap(width => [
      [width, false],
      [width, true],
    ]),
    arbitrary: fc.tuple(fc.integer({ min: 3, max: 40 }), fc.boolean()),
    draws: 16,
    predicate([width, missing], observe) {
      const padding = Array.from({ length: width - 3 }, (_, i) => 'k' + i + ':0');
      const args = ['n:' + (missing ? 'null' : '1'), ...padding, 'n:2', 'n:null'];
      const query = api.parse('{ f(' + args.join(' ') + ') }');
      const mixed = {
        ...query,
        definitions: [...api.parseSchema('scalar S').definitions, ...query.definitions],
      };
      const selected = [
        rules.executableDefinitions,
        rules.requiredArguments,
        rules.argumentUniqueness,
      ];
      for (const doc of [query, mixed]) {
        const visits = [];
        const track = () => ({
          enter(node) {
            if (node.kind === Kind.Argument) visits.push(node.name);
          },
        });
        const errors = validate(schema, doc, { rules: selected });
        const custom = validate(schema, doc, { rules: [track, ...selected] });
        observe('visits', visits);
        assert.deepEqual(
          visits,
          args.map(arg => arg.split(':')[0]),
        );
        assert.deepEqual(custom, errors);
        const offset = Number(doc === mixed);
        observe(offset ? 'mixed' : 'executable', errors.length);
        if (offset) assert.match(errors[0].message, /only executable definitions/);
        const coordinates = errors.slice(offset).map(error => error.coordinate);
        observe(missing ? 'missing' : 'present', coordinates);
        assert.deepEqual(coordinates, [...(missing ? ['Query.f(n:)'] : []), 'Query.f', 'Query.f']);
        for (const error of errors.slice(offset + Number(missing)))
          assert.match(error.message, /Duplicate argument name n\./);
      }
    },
  });

  // @ref LLP 0008#field-merge-scope-visitation
  const merge = api.schemaFromSDL(
    'type Query { f(a: Input, b: [Int]): Int } input Input { ' + keys + ' }',
  );
  property({
    name: 'validation nested argument order',
    states: ['permutation', 'list', 'object'],
    examples: [2, 8, 9, 31, 32, 33].map(n => [n, 0]),
    arbitrary: fc.tuple(fc.integer({ min: 2, max: 64 }), fc.nat(63)),
    draws: 16,
    predicate([width, index], observe) {
      const items = Array.from({ length: width }, (_, i) => i);
      const entries = items.map(i => 'k' + i + ':' + i);
      const first = 'f(a:{' + entries.join(' ') + '}, b:[' + items.join(' ') + '])';
      for (const mode of ['permutation', 'list', 'object']) {
        const values = items.slice();
        const fields = entries.slice();
        const at = index % width;
        if (mode === 'list') values.reverse();
        if (mode === 'object') fields[at] = 'k' + at + ':-1';
        const other = 'f(b:[' + values.join(' ') + '], a:{' + fields.reverse().join(' ') + '})';
        const doc = api.parse('{ ' + first + ' ...F ...F } fragment F on Query { ' + other + ' }');
        const errors = validate(merge, doc, { rules: [rules.fieldSelectionMerging] });
        observe(mode, errors.length);
        assert.equal(errors.length, Number(mode !== 'permutation'));
        if (errors.length) assert.match(errors[0].message, /conflict/);
      }
    },
  });
}
