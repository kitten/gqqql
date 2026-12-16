import { expect, test, vi } from 'vitest';

test.each(['production', 'development'])(
  'guards shared AST lists and validation results (%s)',
  async mode => {
    vi.stubEnv('NODE_ENV', mode);
    vi.resetModules();
    const [ast, { parse }, { validate }, runner, { resolveSecurity }, { buildTestSchema }] =
      await Promise.all([
        import('@gqqql/ast'),
        import('@gqqql/query-parser'),
        import('@gqqql/validation'),
        import('../document'),
        import('../security'),
        import('../../../../verification/helpers/schema'),
      ]).finally(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
      });
    const { EMPTY } = ast;
    const { CachedDocument, standardValidationHit } = runner;
    const schema = buildTestSchema('type Query { hello: String }');
    const policy = resolveSecurity(schema, undefined, false);
    const read = CachedDocument.createParseFIFO(parse, policy);
    const source = '{ hello }';
    const document = read(source);
    expect(parse(source).definitions[0].directives).toBe(EMPTY);
    expect(validate(schema, document, { maxErrors: 0 })).toBe(EMPTY);
    const pass = validate(schema, document);
    expect(validate(schema, parse(source))).toBe(pass);
    expect(CachedDocument.validateStandard(schema, document, policy, true)).toBe(pass);
    expect(CachedDocument.validateStandard(schema, read(source), policy, true)).toBe(
      standardValidationHit,
    );
    expect(new Set([EMPTY, pass, standardValidationHit]).size).toBe(3);
    for (const list of [EMPTY, pass, standardValidationHit]) {
      expect(Object.isFrozen(list)).toBe(mode === 'development');
      if (mode === 'development')
        expect(() => Array.prototype.push.call(list, {})).toThrow(TypeError);
    }
  },
);

test('imports shared arrays and input values without freezing them when process.env is absent', async () => {
  vi.resetModules();
  vi.stubGlobal('process', Object.create(process, { env: { value: undefined } }));
  const [{ EMPTY }, { EMPTY_VALUES }, { standardValidationHit }] = await Promise.all([
    import('@gqqql/ast'),
    import('@gqqql/values'),
    import('../document'),
  ]).finally(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  for (const value of [EMPTY, EMPTY_VALUES, standardValidationHit])
    expect(Object.isFrozen(value)).toBe(false);
});
