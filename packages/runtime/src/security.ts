// @ref LLP 0018#construction-and-scope
import { Kind, type InputValueDefinition } from '@gqqql/ast';
import type { ParserLimits } from '@gqqql/query-parser';
import { getField, isCompositeType, isOutputType, outputType, type Field, type OutputType, type Schema } from '@gqqql/schema/internal';
import type { ValidationOptions } from '@gqqql/validation';

interface DepthLimits {
  readonly maxDepth: number;
  readonly maxListDepth: number;
  readonly maxSelfReferences: number;
}

type CoordinateOverrides = Readonly<Record<string, Partial<DepthLimits>>>;
type DepthPolicy = DepthLimits & { readonly coordinateOverrides: CoordinateOverrides };

interface Limits extends ParserLimits, DepthPolicy {
  readonly maxAliasesPerOperation: number;
  readonly maxDirectivesPerDocument: number;
  readonly maxDirectivesPerLocation: number;
  readonly maxIncrementalLabelCodeUnits: number;
  readonly maxQueryRootKeys: number;
  readonly maxMutationRootKeys: number;
  readonly maxExpandedSelections: number;
  readonly maxFieldMergeComparisons: number;
  readonly maxVariableListDepth: number;
  readonly maxValidationErrors: number;
  readonly maxOperationCost: number;
}

interface Deadlines {
  readonly queryMs: number;
  readonly mutationMs: number;
  readonly subscriptionEventMs: number;
}

interface HTTPPolicy {
  readonly maxBodyBytes: number;
  readonly maxRequestTargetBytes: number;
  readonly preflightHeader: string;
}

type IntrospectionMode = 'bounded' | 'manifest' | 'deny';
type IntrospectionPolicy = DepthPolicy & { readonly mode: IntrospectionMode };

export interface RunnerSecurityPolicy {
  readonly limits?: Partial<Limits>;
  readonly introspection?: Partial<IntrospectionPolicy>;
  readonly deadlines?: Partial<Deadlines>;
  readonly http?: Partial<HTTPPolicy>;
  readonly maskErrors?: boolean;
}

export interface ResolvedSecurity {
  readonly identity: symbol;
  readonly limits: Readonly<Omit<Limits, 'coordinateOverrides'>>;
  readonly introspection: Readonly<Pick<IntrospectionPolicy, 'mode'>>;
  readonly deadlines: Deadlines;
  readonly http: HTTPPolicy;
  readonly maskErrors: boolean;
  readonly validation: ValidationOptions;
}


const defaultDepth: DepthLimits = { maxDepth: 12, maxListDepth: 4, maxSelfReferences: 1 };
const defaultIntrospection: DepthLimits = { maxDepth: 15, maxListDepth: 3, maxSelfReferences: 2 };
const defaultLimits = {
  ...defaultDepth,
  maxSourceCodeUnits: 256 * 1024,
  maxTokens: 5_000,
  maxNameCodeUnits: 256,
  maxSyntaxNesting: 128,
  maxAliasesPerOperation: 30,
  maxDirectivesPerDocument: 50,
  maxDirectivesPerLocation: 8,
  maxIncrementalLabelCodeUnits: 256,
  maxQueryRootKeys: 50,
  maxMutationRootKeys: 10,
  maxExpandedSelections: 100_000,
  maxFieldMergeComparisons: 100_000,
  maxValidationErrors: 20,
  maxOperationCost: Infinity,
};
const defaultDeadlines = { queryMs: 15_000, mutationMs: 60_000, subscriptionEventMs: 15_000 };
const defaultHTTP = { maxBodyBytes: 1024 * 1024, maxRequestTargetBytes: 8 * 1024 };

const headerToken = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;
const unavailableHeaders = new Set([
  'accept', 'accept-language', 'content-language', 'content-type', 'range', 'accept-charset',
  'accept-encoding', 'access-control-request-headers', 'access-control-request-method', 'connection',
  'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive', 'origin',
  'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via',
  'x-http-method', 'x-http-method-override', 'x-method-override',
]);

function group(value: object | undefined, defaults: object, extra: readonly string[] = []): void {
  if (value === undefined) return;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected a security policy object.');
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(defaults, key) && !extra.includes(key)) throw new TypeError('Unknown security policy setting: ' + key + '.');
  }
}

function positiveLimit(value: number, name: string): number {
  if (value !== Infinity && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new RangeError(name + ' must be a positive safe integer or Infinity.');
  }
  return value;
}

function numbers<Key extends string>(defaults: Record<Key, number>, input?: Partial<Record<NoInfer<Key>, number>>): Record<Key, number> {
  return Object.fromEntries((Object.keys(defaults) as Key[]).map(key => [
    key, positiveLimit(input?.[key] === undefined ? defaults[key] : input[key], key),
  ])) as Record<Key, number>;
}

function compileDepthPolicy(schema: Schema, defaults: DepthLimits, input: CoordinateOverrides | undefined, introspection: boolean) {
  if (input !== undefined && (input === null || typeof input !== 'object' || Array.isArray(input))) {
    throw new TypeError('Expected a coordinate override record.');
  }
  const fields = new Map<OutputType, Map<Field, DepthLimits>>();
  function overrides(type: OutputType): Map<Field, DepthLimits> {
    let values = fields.get(type);
    if (!values) fields.set(type, values = new Map());
    return values;
  }

  if (introspection) {
    const type = schema.types.get('__Type');
    const field = isOutputType(type) && getField(schema, type, 'ofType');
    if (type && isOutputType(type) && field) overrides(type).set(field, { ...defaults, maxSelfReferences: 9 });
  }
  for (const [coordinate, config] of Object.entries(input ?? {})) {
    const [typeName, fieldName, extra] = coordinate.split('.');
    const type = schema.types.get(typeName);
    const field = extra === undefined && fieldName && isOutputType(type) && getField(schema, type, fieldName);
    if (!type || !isOutputType(type) || !field) throw new TypeError('Unknown security coordinate: ' + coordinate + '.');
    group(config, defaultDepth);
    const entries = overrides(type);
    const mapped = { ...(entries.get(field) ?? defaults) };
    for (const key of Object.keys(config) as (keyof DepthLimits)[]) {
      const limit = config[key];
      if (limit !== undefined) mapped[key] = positiveLimit(limit, key);
    }
    entries.set(field, mapped);
  }
  const finite = (limits: DepthLimits) => limits.maxDepth !== Infinity ||
    limits.maxListDepth !== Infinity || limits.maxSelfReferences !== Infinity;
  return {
    bounded: finite(defaults) || Array.from(fields.values()).some(entries => Array.from(entries.values()).some(finite)),
    overrideFor: fields.size ? (type: OutputType, field: Field) => fields.get(type)?.get(field) : undefined,
  };
}

function inputListDepth(schema: Schema): number {
  let depth = 1;
  function measure(inputs: readonly InputValueDefinition[]): void {
    for (const input of inputs) {
      let lists = 0;
      for (let ref = input.type; ref.kind !== Kind.NamedType; ref = ref.type) {
        if (ref.kind === Kind.ListType) lists++;
      }
      if (lists > depth) depth = lists;
    }
  }
  for (const type of schema.types.values()) {
    if (type.kind === Kind.InputObjectType) measure(type.fields);
    else if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
      for (const field of type.fields) measure(field.arguments);
    }
  }
  for (const directive of schema.directives.values()) measure(directive.arguments);
  return depth;
}

function depthLimits({ maxDepth, maxListDepth, maxSelfReferences }: DepthLimits): DepthLimits {
  return { maxDepth, maxListDepth, maxSelfReferences };
}

function compileFieldAdmission(
  schema: Schema, ordinary: DepthLimits, introspection: DepthLimits,
  ordinaryOverrides?: (type: OutputType, field: Field) => DepthLimits | undefined,
  introspectionOverrides?: (type: OutputType, field: Field) => DepthLimits | undefined,
) {
  interface Scope {
    readonly type: OutputType;
    readonly fields: Map<string, {
      readonly field: Field;
      readonly next: Scope | undefined;
      readonly listDepth: number;
      readonly introspectionRoot: boolean;
      readonly ordinary: DepthLimits;
      readonly introspection: DepthLimits;
    }>;
  }
  const scopes = new Map<OutputType, Scope>();
  let maxDepth = Math.min(ordinary.maxDepth, introspection.maxDepth);
  let maxListDepth = Math.min(ordinary.maxListDepth, introspection.maxListDepth);
  let maxSelfReferences = Math.min(ordinary.maxSelfReferences, introspection.maxSelfReferences);
  let maxListWidth = 0;
  for (const type of schema.types.values()) {
    if (isOutputType(type)) scopes.set(type, { type, fields: new Map() });
  }
  function add(scope: Scope, field: Field, introspectionRoot: boolean): void {
    let listDepth = 0;
    let ref = field.type;
    while (ref.kind !== Kind.NamedType) {
      if (ref.kind === Kind.ListType) listDepth++;
      ref = ref.type;
    }
    maxListWidth = Math.max(maxListWidth, listDepth);
    const next = outputType(schema, ref);
    const serviceDepth = ordinaryOverrides?.(scope.type, field) ?? ordinary;
    const inspectionDepth = introspectionOverrides?.(scope.type, field) ?? introspection;
    maxDepth = Math.min(maxDepth, serviceDepth.maxDepth, inspectionDepth.maxDepth);
    maxListDepth = Math.min(maxListDepth, serviceDepth.maxListDepth, inspectionDepth.maxListDepth);
    maxSelfReferences = Math.min(maxSelfReferences, serviceDepth.maxSelfReferences, inspectionDepth.maxSelfReferences);
    scope.fields.set(field.name, {
      field, next: next && scopes.get(next), listDepth, introspectionRoot,
      ordinary: serviceDepth, introspection: inspectionDepth,
    });
  }
  for (const scope of scopes.values()) {
    const { type } = scope;
    if (!isCompositeType(type)) continue;
    if (type.kind !== Kind.UnionType) for (const field of type.fieldMap.values()) add(scope, field, false);
    const typename = getField(schema, type, '__typename');
    if (typename) add(scope, typename, false);
    const schemaField = getField(schema, type, '__schema');
    if (schemaField) add(scope, schemaField, true);
    const typeField = getField(schema, type, '__type');
    if (typeField) add(scope, typeField, true);
  }
  return {
    scopes, proofDepth: { maxDepth, maxListDepth, maxSelfReferences }, maxListWidth,
    safeNesting: Math.min(maxDepth, Math.floor(maxListDepth / maxListWidth), maxSelfReferences + 1),
  };
}

export function resolveSecurity(schema: Schema, options: RunnerSecurityPolicy | undefined, trusted: boolean): ResolvedSecurity {
  group(options, {}, ['limits', 'introspection', 'deadlines', 'http', 'maskErrors']);
  const { limits, introspection, deadlines, http, maskErrors = true } = options ?? {};
  group(limits, defaultLimits, ['coordinateOverrides', 'maxVariableListDepth']);
  group(introspection, defaultIntrospection, ['coordinateOverrides', 'mode']);
  group(deadlines, defaultDeadlines);
  group(http, defaultHTTP, ['preflightHeader']);
  if (typeof maskErrors !== 'boolean') throw new TypeError('maskErrors must be a boolean.');

  const mode = introspection?.mode === undefined ? (trusted ? 'manifest' : 'bounded') : introspection.mode;
  if (mode !== 'deny' && mode !== (trusted ? 'manifest' : 'bounded')) {
    throw new TypeError('The introspection mode must match the runner admission mode.');
  }
  const preflightHeader = http?.preflightHeader === undefined ? 'GraphQL-Require-Preflight' : http.preflightHeader;
  if (typeof preflightHeader !== 'string' || !headerToken.test(preflightHeader) ||
      unavailableHeaders.has(preflightHeader.toLowerCase()) || /^(?:sec-|proxy-)/i.test(preflightHeader)) {
    throw new TypeError('preflightHeader must be a browser-settable, non-safelisted HTTP header name.');
  }

  const limitPolicy = numbers({
    ...defaultLimits,
    get maxVariableListDepth() { return trusted ? Infinity : inputListDepth(schema); },
  }, limits);
  const ordinaryDepth = depthLimits(limitPolicy);
  const introspectionDepth = depthLimits(numbers(defaultIntrospection, introspection));
  const ordinary = compileDepthPolicy(schema, ordinaryDepth, limits?.coordinateOverrides, false);
  const inspection = compileDepthPolicy(schema, introspectionDepth, introspection?.coordinateOverrides, true);
  const inspectAdmission = mode === 'deny' || ordinary.bounded || inspection.bounded ||
    limitPolicy.maxAliasesPerOperation !== Infinity || limitPolicy.maxDirectivesPerDocument !== Infinity ||
    limitPolicy.maxDirectivesPerLocation !== Infinity || limitPolicy.maxQueryRootKeys !== Infinity ||
    limitPolicy.maxMutationRootKeys !== Infinity || limitPolicy.maxExpandedSelections !== Infinity ||
    limitPolicy.maxFieldMergeComparisons !== Infinity;
  return {
    identity: Symbol(),
    limits: limitPolicy,
    introspection: { mode },
    deadlines: numbers(defaultDeadlines, deadlines),
    http: { ...numbers(defaultHTTP, http), preflightHeader },
    maskErrors,
    validation: {
      maxErrors: limitPolicy.maxValidationErrors,
      incrementalLabelLimit: limitPolicy.maxIncrementalLabelCodeUnits,
      variableListLimit: trusted ? undefined : limitPolicy.maxVariableListDepth,
      admission: !trusted && inspectAdmission ? {
        limits: limitPolicy,
        denyIntrospection: mode === 'deny',
        ...compileFieldAdmission(schema, ordinaryDepth, introspectionDepth, ordinary.overrideFor, inspection.overrideFor),
        safeTokens: Math.min(limitPolicy.maxExpandedSelections, 3 * limitPolicy.maxAliasesPerOperation + 2,
          2 * limitPolicy.maxDirectivesPerDocument + 1),
        safeRootTokens: Math.min(limitPolicy.maxQueryRootKeys, limitPolicy.maxMutationRootKeys),
      } : undefined,
    },
  };
}
