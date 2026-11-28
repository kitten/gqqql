import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema('type Query { item: Item } type Item { id: Int! name: String }'));
const source = '{ __schema { queryType { name } } __type(name: "Item") { name fields { name type { kind } } }';
const meta = {
  __schema: { queryType: { name: 'Query' } },
  __type: { name: 'Item', fields: [
    { name: 'id', type: { kind: 'NON_NULL' } },
    { name: 'name', type: { kind: 'SCALAR' } },
  ] },
};

export function introspectionCases() {
  return [false, true].map(mixed => {
    const query = source + (mixed ? ' item { id name } }' : ' }');
    const item = { id: 7, name: 'native' };
    const request = { schema, document: parse(query), root: { item }, validate: false as const };
    const expected = { data: mixed ? { ...meta, item } : meta };
    return { workload: mixed ? 'mixed introspection' : 'schema metadata', source: query, expected,
      cases: [{ name: 'native', run: () => execute(request) }] };
  });
}
