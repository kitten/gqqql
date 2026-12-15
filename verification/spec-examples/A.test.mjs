import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { parse } from '@gqqql/query-parser';
import { validate } from '@gqqql/validation';
import { expect, it } from 'vitest';
import { specCases } from './helpers.mjs';
import { buildSchema } from './runtime.mjs';

specCases('A', {
  217(item) {
    expect(item).toMatchObject({
      anchor: 'sec-Appendix-Conformance.Non-Normative-Portions',
      language: 'text',
      kind: 'example',
    });
  },
  218(item) {
    expect(item).toMatchObject({
      anchor: 'sec-Appendix-Conformance.Non-Normative-Portions',
      language: 'text',
      kind: 'counterexample',
    });
  },
});

it('Spec Appendix A keeps an experimental directive out of standard validation', () => {
  const schema = buildSchema('type Query { name: String }');
  const document = parse('{ ... @defer { name } }');
  expect(validate(schema, document)).toContainEqual(expect.objectContaining({
    message: 'Unknown directive @defer.',
  }));
  expect(validate(withIncrementalDirectives(schema), document)).toEqual([]);
});
