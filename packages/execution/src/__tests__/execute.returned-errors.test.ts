import { expect, it, vi } from 'vitest';

it.each(['development', 'production'])(
  'checks returned errors during native field completion (%s)',
  async mode => {
    vi.stubEnv('NODE_ENV', mode);
    vi.resetModules();
    const [
      { execute },
      { returnedErrors },
      { parse },
      { buildTestSchema },
      { responseErrorCause },
      { safeError },
    ] = await Promise.all([
      import('../index'),
      import('../integration'),
      import('@gqqql/query-parser'),
      import('../../../../verification/helpers/schema'),
      import('@gqqql/errors'),
      import('@gqqql/errors/internal'),
    ]).finally(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });
    const schema = buildTestSchema(
      'type Query { item: Thing items: [Thing] } type Thing { message: String child: Thing }',
    );
    const value = new Error('ordinary');
    const document = parse('{ item { child { message } } }');
    const root = { item: { child: value } };
    const diagnostic = expect.stringContaining('fieldFailure');
    for (let i = 0; i < 3; i++) {
      expect(await execute({ schema, document, root })).toMatchObject(
        mode === 'development'
          ? {
              data: { item: { child: null } },
              errors: [{ message: diagnostic, path: ['item', 'child'] }],
            }
          : { data: { item: { child: { message: 'ordinary' } } } },
      );
    }
    const request = {
      schema,
      document: parse('{ items { message } }'),
      plainResolvers: { 'Query.items': () => [value, Promise.resolve(value)] },
    };
    const result = await execute(request);
    expect(result).toMatchObject(
      mode === 'development'
        ? {
            data: { items: [null, null] },
            errors: [
              { message: diagnostic, path: ['items', 0] },
              { message: diagnostic, path: ['items', 1] },
            ],
          }
        : { data: { items: [{ message: 'ordinary' }, { message: 'ordinary' }] } },
    );
    if (mode === 'development') {
      expect(safeError(responseErrorCause(result.errors![0]))).toMatchObject({
        message: diagnostic,
      });
    }
    const shim = { ...request, [returnedErrors]: true };
    expect(await execute(shim)).toMatchObject({
      errors: [{ message: 'ordinary' }, { message: 'ordinary' }],
    });
  },
);
