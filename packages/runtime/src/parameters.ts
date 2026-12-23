// @ref LLP 0016#decoded-operations
export interface RequestParameters {
  readonly documentKey: string;
  readonly operationName?: string;
  readonly variables?: Readonly<Record<string, unknown>>;
}

export class ParameterError extends Error {}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function assertParameters(value: unknown, trusted: boolean): RequestParameters {
  if (!isObject(value)) throw new ParameterError('Expected a GraphQL request object.');

  const documentKey = trusted ? value.documentId : value.query;
  const { operationName, variables, extensions } = value;
  if (
    typeof documentKey !== 'string' ||
    (trusted && (!documentKey || Object.hasOwn(value, 'query')))
  ) {
    throw new ParameterError(
      trusted ? 'Expected a nonempty documentId and no query.' : 'Expected a query string.',
    );
  }
  if (operationName != null && typeof operationName !== 'string') {
    throw new ParameterError('The operationName parameter must be a string or null.');
  }
  if (variables != null && !isObject(variables)) {
    throw new ParameterError('The variables parameter must be an object or null.');
  }
  if (extensions != null && !isObject(extensions)) {
    throw new ParameterError('The extensions parameter must be an object or null.');
  }
  return {
    documentKey,
    operationName: operationName ?? undefined,
    variables: variables ?? undefined,
  };
}
