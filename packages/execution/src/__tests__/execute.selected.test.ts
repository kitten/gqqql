import { buildTestSchema } from '../../../../verification/helpers/schema';
import { Kind } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, test, vi } from 'vitest';
import { executeValidated } from '../execute';

test('selecting an operation does not bypass explicit validation on an incremental schema', async () => {
  const schema = withIncrementalDirectives(buildTestSchema('type Query { one: Int }'));
  const document = parse('{ one }');
  const selected = document.definitions[0];
  if (selected.kind !== Kind.Operation) throw new Error('Expected an operation');
  const one = vi.fn(() => 1);
  const result = await executeValidated(
    {
      schema,
      document,
      resolvers: { 'Query.one': one },
      validate: {
        additionalRules: [
          context => {
            context.report('policy rejected');
            return {};
          },
        ],
      },
    },
    false,
    selected,
  );
  expect(result).toEqual({ errors: [{ message: 'policy rejected' }] });
  expect(one).not.toHaveBeenCalled();
});
