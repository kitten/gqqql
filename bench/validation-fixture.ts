import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';

export function catalogSchema() {
  const fields = Array.from({ length: 16 }, (_, i) =>
    `f${i}(a: Int! = 1 @tag(n: 2), filter: Filter = {offset: 2}): Int @tag(n: 3)`).join(' ');
  return schemaFromSDL(parseSchema([
    'directive @tag(n: Int! = 1) on FIELD_DEFINITION | ARGUMENT_DEFINITION',
    'input Filter { offset: Int! = 1, tag: String }',
    `interface Catalog { ${fields} }`,
    ...Array.from({ length: 24 }, (_, i) => `type Item${i} implements Catalog { ${fields} }`),
    'type Query { items: [Catalog!]! }',
  ].join('\n')));
}
