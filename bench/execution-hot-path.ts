import { execute, lazy, type FieldResolver } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import type { ExecutionWorkload } from './execution-workloads.js';

export function executionHotCases(executionWorkloads: readonly ExecutionWorkload[]) {
  const selected = new Set(['flat 1000', 'deep narrow 18', 'introspection', 'lazy list 1000']);
  return executionWorkloads.filter(workload => selected.has(workload.name)).map(workload => {
    const schema = schemaFromSDL(parseSchema(workload.sdl));
    const document = parse(workload.query);
    const request = { schema, document, root: workload.root };
    const loader = (ids: readonly number[]) => ids.map(id => id * 2 + 1);
    const resolvers: Record<string, FieldResolver> = workload.lazyField
      ? { [workload.lazyField]: parent => lazy(loader, (parent as { id: number }).id) }
      : {};
    const cases = [{ name: 'native', asynchronous: false, run: () => execute({ ...request, resolvers }) }];
    if (workload.name === 'flat 1000') {
      const methods = workload.root.items as readonly { id: number; label: string }[];
      const root = { items: methods.map(({ id, label }) => ({ id, label() { return label; } })) };
      const inspect: FieldResolver = (parent, _args, _context, field) => {
        field.path();
        field.signal;
        return (parent as { label: string }).label;
      };
      cases.push(
        { name: 'method', asynchronous: false, run: () => execute({ ...request, root }) },
        { name: 'path and signal', asynchronous: false, run: () => execute({ ...request, resolvers: { 'Widget.label': inspect } }) },
        { name: 'async resolver', asynchronous: true, run: () => execute({
          ...request, resolvers: { 'Widget.label': async parent => (parent as { label: string }).label },
        }) },
        { name: 'batch resolver', asynchronous: false, run: () => execute({
          ...request, batchResolvers: { 'Widget.label': (_field, parents) => parents.map(parent => (parent as { label: string }).label) },
        }) },
      );
    }
    return { workload: workload.name, source: workload.query, expected: { data: workload.expected }, cases };
  });
}

export function planningCases() {
  const schema = schemaFromSDL(parseSchema(`
    type Query { picked: [Node!]! }
    interface Node { id: Int! }
    type Item implements Node { id: Int! value(offset: Int!): Int! }
    type Other implements Node { id: Int! tag: String! }
  `));
  const root = { picked: Array.from({ length: 16 }, (_, id) => id % 2
    ? { __typename: 'Item', id, value({ offset }: { offset: number }) { return id + offset; } }
    : { __typename: 'Other', id, tag: 'other' }) };
  const source = 'query Find($show: Boolean!) { picked { id ... on Other @skip(if: $show) { tag }'
    + Array.from({ length: 20 }, (_, i) => ' ... @include(if: $show) { ... on Item { n' + i + ': value(offset: ' + i + ') } }').join('')
    + ' } }';
  const document = parse(source);
  let show = false;
  const cases = [false, true].map(cold => ({
    name: cold ? 'fresh document' : 'reused document',
    run: () => execute({ schema, document: cold ? parse(source) : document, root, validate: false, variables: { show: show = !show } }),
  }));
  return [{ workload: 'conditional abstract selection', source, cases }];
}
