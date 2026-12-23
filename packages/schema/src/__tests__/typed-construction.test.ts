// @ref LLP 0019#builder-composition-and-native-bundle
import { Kind } from '@gqqql/ast';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import { schemaFromSDL } from '../build';
import { assertTypedSchema } from '../typed-construction';

test.each([8, 32, 128])(
  'indexes each declared inheritance edge in a dense hierarchy of %i interfaces',
  size => {
    const names = Array.from({ length: size }, (_, i) => 'I' + i);
    const interfaces = names.map(
      (name, i) =>
        'interface ' +
        name +
        (i ? ' implements ' + names.slice(0, i).join('&') : '') +
        ' { a: Int }',
    );
    const document = parseSchemaExtension(
      'type Query implements ' + names.join('&') + ' { a: Int } ' + interfaces.join(' '),
    );
    let reads = 0;
    const definitions = document.definitions.map(node => {
      if (node.kind !== Kind.InterfaceType && node.kind !== Kind.ObjectType) return node;
      const interfaces = new Proxy(node.interfaces, {
        get(target, key) {
          if (typeof key === 'string' && key !== 'length') reads++;
          return Reflect.get(target, key);
        },
      });
      return { ...node, interfaces };
    });
    const schema = schemaFromSDL({ ...document, definitions });
    reads = 0;
    assertTypedSchema(schema);
    const edges = (size * (size + 1)) / 2;
    expect(reads).toBeGreaterThanOrEqual(edges);
    expect(reads).toBeLessThanOrEqual(2 * edges);
  },
);

test('reports cycles without consuming the call stack on a deep inheritance chain', () => {
  const size = 12000;
  const chain = Array.from(
    { length: size },
    (_, i) => 'interface I' + i + ' implements I' + ((i + 1) % size) + ' { value: Int }',
  );
  const schema = schemaFromSDL(
    parseSchemaExtension('type Query implements I0 { value: Int } ' + chain.join(' ')),
  );
  expect(() => assertTypedSchema(schema)).toThrow(
    'Invalid GraphQL schema: Interface inheritance contains a cycle at I0.',
  );
});
