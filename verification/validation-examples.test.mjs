import { readFileSync } from 'node:fs';
import { parseDocument } from '@gqqql/schema-parser';
import { validate, specifiedRules } from '@gqqql/validation';
import { expect, it } from 'vitest';
import { answer } from './adapter.mjs';
import { schemaFor } from './schema-adapter.mjs';

const manifest = import.meta.resolve('@0no-co/graphql-tla/package.json');
const kit = JSON.parse(readFileSync(new URL('./kit/validate/vectors.json', manifest), 'utf8'));
const examples = kit.vectors.filter(vector => vector.family === 'spec' && !vector.unspecified);

it.each(examples)('validates the Spec §5 example $id', vector => {
  const result = answer({
    type: 'validate', id: 1, schema: kit.schemas[vector.schema], document: vector.document,
  });
  expect(result).toMatchObject({ type: 'result', valid: vector.expected.valid });
});

it.each(kit.vectors.filter(vector => vector.spec.includes('5.3.2')))(
  'matches the independent merging verdict for $id',
  vector => {
    const schema = schemaFor(kit.schemas[vector.schema]);
    const errors = validate(schema, parseDocument(vector.document), { rules: [specifiedRules.fieldSelectionMerging] });
    expect(errors.length > 0).toBe(Boolean(vector.violations?.FieldSelectionMerging?.length));
  },
);

it.each(kit.specExamplesLeftOut)('checks the isolated rule for §5 example $example ($rule)', vector => {
  const key = vector.rule === 'FragmentsOnObjectInterfaceOrUnionTypes' ? 'fragmentsOnCompositeTypes' :
    vector.rule[0].toLowerCase() + vector.rule.slice(1);
  let source = kit.schemas[vector.example === 'oneOfWithTwoFields' ? 'examplesOneOf' : 'examples'];
  if (vector.example === 'interfaceWithInterface') {
    // The example assumes an object in the intersection of the two interfaces.
    source += '\ntype WebResource implements Node & Resource { id: ID! url: String }';
  }
  const schema = schemaFor(source);
  const rule = specifiedRules[key];
  expect(rule).toBeTypeOf('function');
  const errors = validate(schema, parseDocument(vector.document), { rules: [rule] });
  // The full document is rejected because no operation uses either fragment.
  const valid = vector.example === 'interfaceWithInterface' ? true : vector.valid;
  expect(errors.length === 0).toBe(valid);
});
