// @ref LLP 0018#construction-and-scope
import { Kind, type TypeRef, type InputValueDefinition } from '@gqqql/ast';
import {
  getField,
  isCompositeType,
  isOutputType,
  type Field,
  type OutputType,
  type Schema,
} from '@gqqql/schema/internal';
import type { ValidationOptions } from '@gqqql/validation/internal';

/** Limits on selection depth, list nesting and repeated fields along a path. */
export interface DepthLimits {
  readonly maxDepth: number;
  readonly maxListDepth: number;
  readonly maxSelfReferences: number;
}

/** Depth limit overrides indexed by schema coordinate. */
export type CoordinateOverrides = Readonly<Record<string, Partial<DepthLimits>>>;
/** Selection depth limits with overrides for specific schema coordinates. */
export type DepthPolicy = DepthLimits & { readonly coordinateOverrides: CoordinateOverrides };

/** Resource limits for parsing, validating and running operations. */
export type Limits = Readonly<typeof defaultLimits> & {
  readonly coordinateOverrides: CoordinateOverrides;
  readonly maxVariableListDepth: number;
};

/**
 * Cooperative time limits in milliseconds for queries, mutations and individual
 * subscription events. Disabled by default. For public endpoints, set finite
 * deadlines based on observed operation latency and pass the resolver's
 * AbortSignal to downstream calls that support cancellation.
 */
export interface Deadlines {
  readonly queryMs: number;
  readonly mutationMs: number;
  readonly subscriptionEventMs: number;
}

/** HTTP request size limits and the name of the preflight header. */
export interface HTTPPolicy {
  readonly maxBodyBytes: number;
  readonly maxRequestTargetBytes: number;
  readonly preflightHeader: string;
}

/** The introspection mode for open queries, trusted documents or disabled access. */
export type IntrospectionMode = 'bounded' | 'manifest' | 'deny';
/** Introspection access mode, selection depth and nested list expansion limits. */
export type IntrospectionPolicy = DepthPolicy & {
  readonly mode: IntrospectionMode;
  readonly maxNestedListExpansion: number;
};

/** Runner settings for resource limits, deadlines, introspection and error masking. */
export interface RunnerSecurityPolicy {
  readonly limits?: Partial<Limits>;
  readonly unknownListSize?: number | 'reject';
  readonly introspection?: Partial<IntrospectionPolicy>;
  readonly deadlines?: Partial<Deadlines>;
  readonly maskErrors?: boolean;
}

export interface ResolvedSecurity {
  readonly identity: symbol;
  readonly unknownListSize: number | 'reject';
  readonly limits: Readonly<Omit<Limits, 'coordinateOverrides'>>;
  readonly denyIntrospection: boolean;
  readonly introspectionExpansion: number;
  readonly deadlines: Deadlines;
  readonly maskErrors: boolean;
  readonly validation: ValidationOptions;
}

const defaultDepth: DepthLimits = { maxDepth: 12, maxListDepth: 4, maxSelfReferences: 1 };
const defaultIntrospection = {
  maxDepth: 15,
  maxListDepth: 3,
  maxSelfReferences: 2,
  maxNestedListExpansion: 300_000,
};
const defaultLimits = {
  ...defaultDepth,
  maxSourceCodeUnits: 256 * 1024,
  maxTokens: 5_000,
  maxNameCodeUnits: 256,
  maxSyntaxNesting: 128,
  maxAliasesPerOperation: 30,
  maxDirectivesPerDocument: 50,
  maxDirectivesPerLocation: 8,
  maxIncrementalDirectives: 16,
  maxIncrementalLabelCodeUnits: 256,
  maxPendingIncremental: 256,
  maxQueryRootKeys: 50,
  maxMutationRootKeys: 10,
  maxExpandedSelections: 100_000,
  maxFieldMergeComparisons: 100_000,
  maxValidationErrors: 20,
  maxFieldErrors: 1_000,
  maxOperationCost: Infinity,
  maxNestedListExpansion: 50_000,
  maxResponseNodes: Infinity,
};
const defaultDeadlines: Deadlines = {
  queryMs: Infinity,
  mutationMs: Infinity,
  subscriptionEventMs: Infinity,
};
const defaultHTTP: Omit<HTTPPolicy, 'preflightHeader'> = {
  maxBodyBytes: 1024 * 1024,
  maxRequestTargetBytes: 8 * 1024,
};

const headerToken = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;
const unavailableHeaders = new Set([
  'accept',
  'accept-language',
  'content-language',
  'content-type',
  'range',
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
  'x-http-method',
  'x-http-method-override',
  'x-method-override',
]);

function group(
  name: string,
  value: object | undefined,
  defaults: object,
  extra: readonly string[] = [],
): void {
  if (value === undefined) return;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Expected ' + name + ' to be an object.');
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(defaults, key) && !extra.includes(key)) {
      throw new TypeError('Unknown security policy setting: ' + key + '.');
    }
  }
}

function numericSetting(
  value: number,
  name: string,
  group: 'limits' | 'deadlines' | undefined,
): number {
  const allowZero =
    group === 'deadlines' ||
    (group === 'limits' &&
      (name === 'maxAliasesPerOperation' ||
        name === 'maxDirectivesPerDocument' ||
        name === 'maxDirectivesPerLocation' ||
        name === 'maxIncrementalDirectives' ||
        name === 'maxPendingIncremental' ||
        name === 'maxSelfReferences'));
  if (allowZero && value === 0) return group === 'deadlines' ? Infinity : 0;
  if (value !== Infinity && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new RangeError(
      name +
        ' must be a ' +
        (allowZero ? 'nonnegative' : 'positive') +
        ' safe integer or Infinity.',
    );
  }
  return value;
}

function numbers<Key extends string>(
  defaults: Readonly<Record<Key, number>>,
  input: Readonly<Partial<Record<NoInfer<Key>, number>>> | undefined,
  group?: 'limits' | 'deadlines',
): Readonly<Record<Key, number>> {
  if (input === undefined) return defaults;
  return Object.fromEntries(
    (Object.keys(defaults) as Key[]).map(key => [
      key,
      numericSetting(input[key] === undefined ? defaults[key] : input[key], key, group),
    ]),
  ) as Readonly<Record<Key, number>>;
}

function compileDepthPolicy(
  schema: Schema,
  defaults: DepthLimits,
  input: CoordinateOverrides | undefined,
  introspection: boolean,
) {
  if (
    input !== undefined &&
    (input === null || typeof input !== 'object' || Array.isArray(input))
  ) {
    throw new TypeError('Expected a coordinate override record.');
  }

  let fields: Map<OutputType, Map<Field, DepthLimits>> | undefined;
  function overrides(type: OutputType): Map<Field, DepthLimits> {
    let values = (fields ??= new Map()).get(type);
    if (!values) fields.set(type, (values = new Map()));
    return values;
  }

  if (introspection) {
    const type = schema.types.get('__Type');
    const field = isOutputType(type) && getField(schema, type, 'ofType');
    if (field) overrides(type).set(field, { ...defaults, maxSelfReferences: 9 });
  }
  if (input) {
    for (const [coordinate, config] of Object.entries(input)) {
      const [typeName, fieldName, extra] = coordinate.split('.');
      const type = schema.types.get(typeName);
      const field =
        extra === undefined && fieldName && isOutputType(type) && getField(schema, type, fieldName);
      if (!field) throw new TypeError('Unknown security coordinate: ' + coordinate + '.');
      group('coordinate override ' + coordinate, config, defaultDepth);
      const entries = overrides(type);
      const mapped = { ...(entries.get(field) ?? defaults) };
      for (const key of Object.keys(config) as (keyof DepthLimits)[]) {
        const limit = config[key];
        if (limit !== undefined) {
          mapped[key] = numericSetting(limit, key, 'limits');
        }
      }

      entries.set(field, mapped);
    }
  }
  let { maxDepth, maxListDepth, maxSelfReferences } = defaults;
  if (fields) {
    for (const entries of fields.values()) {
      for (const limits of entries.values()) {
        maxDepth = Math.min(maxDepth, limits.maxDepth);
        maxListDepth = Math.min(maxListDepth, limits.maxListDepth);
        maxSelfReferences = Math.min(maxSelfReferences, limits.maxSelfReferences);
      }
    }
  }
  return {
    defaults,
    fields,
    maxDepth,
    maxListDepth,
    maxSelfReferences,
    bounded: maxDepth !== Infinity || maxListDepth !== Infinity || maxSelfReferences !== Infinity,
  };
}

function listWidth(ref: TypeRef): number {
  let lists = 0;
  while (ref.kind !== Kind.NamedType) {
    if (ref.kind === Kind.ListType) lists++;
    ref = ref.type;
  }
  return lists;
}

function measureSchemaLists(schema: Schema, needInputDepth: boolean) {
  let inputDepth = 1;
  let maxListWidth = 0;
  function measure(inputs: readonly InputValueDefinition[]): void {
    for (let i = 0; i < inputs.length; i++) {
      const lists = listWidth(inputs[i].type);
      if (lists > inputDepth) inputDepth = lists;
    }
  }
  for (const type of schema.types.values()) {
    if (type.kind === Kind.InputObjectType) {
      if (needInputDepth) measure(type.fields);
    } else if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
      const fields = type.fields;
      for (let i = 0; i < fields.length; i++) {
        const field = fields[i];
        const lists = listWidth(field.type);
        if (lists > maxListWidth) maxListWidth = lists;
        if (needInputDepth) measure(field.arguments);
      }
    }
  }

  if (needInputDepth) {
    for (const directive of schema.directives.values()) measure(directive.arguments);
  }
  return { inputDepth, maxListWidth };
}

function depthLimits({ maxDepth, maxListDepth, maxSelfReferences }: DepthLimits): DepthLimits {
  return { maxDepth, maxListDepth, maxSelfReferences };
}

type AdmissionFields = Map<
  string,
  {
    readonly field: Field;
    readonly next: Scope | undefined;
    readonly listDepth: number;
    readonly introspectionRoot: boolean;
    readonly ordinary: DepthLimits;
    readonly introspection: DepthLimits;
  }
>;

class Scope {
  private compiled?: AdmissionFields;

  constructor(
    readonly type: OutputType,
    private readonly compile: (type: OutputType) => AdmissionFields,
  ) {}

  get fields() {
    return (this.compiled ??= this.compile(this.type));
  }
}

function compileFieldAdmission(
  schema: Schema,
  maxListWidth: number,
  ordinary: ReturnType<typeof compileDepthPolicy>,
  introspection: ReturnType<typeof compileDepthPolicy>,
) {
  const scopes = new Map<OutputType, Scope>();
  function get(type: OutputType): Scope {
    let scope = scopes.get(type);
    if (!scope) scopes.set(type, (scope = new Scope(type, compile)));
    return scope;
  }

  const maxDepth = Math.min(ordinary.maxDepth, introspection.maxDepth);
  const maxListDepth = Math.min(ordinary.maxListDepth, introspection.maxListDepth);
  const maxSelfReferences = Math.min(ordinary.maxSelfReferences, introspection.maxSelfReferences);

  function compile(type: OutputType): AdmissionFields {
    const fields: AdmissionFields = new Map();
    if (!isCompositeType(type)) return fields;

    const service = ordinary.fields?.get(type);
    const inspection = introspection.fields?.get(type);
    function add(field: Field, introspectionRoot = false): void {
      let listDepth = 0;
      let ref = field.type;
      while (ref.kind !== Kind.NamedType) {
        if (ref.kind === Kind.ListType) listDepth++;
        ref = ref.type;
      }
      const next = schema.types.get(ref.name);
      fields.set(field.name, {
        field,
        next: isOutputType(next) ? get(next) : undefined,
        listDepth,
        introspectionRoot,
        ordinary: service?.get(field) ?? ordinary.defaults,
        introspection: inspection?.get(field) ?? introspection.defaults,
      });
    }
    if (type.kind !== Kind.UnionType) {
      // NOTE(@kitten): Match the schema index's first definition when startup validation is disabled.
      for (let i = type.fields.length - 1; i >= 0; i--) add(type.fields[i]);
    }
    add(getField(schema, type, '__typename')!);
    if (type.name !== schema.roots.query) return fields;

    const schemaField = getField(schema, type, '__schema');
    if (schemaField) add(schemaField, true);
    const typeField = getField(schema, type, '__type');
    if (typeField) add(typeField, true);
    return fields;
  }
  return {
    scopes: { get },
    proofDepth: { maxDepth, maxListDepth, maxSelfReferences },
    maxListWidth,
    safeNesting: Math.min(maxDepth, Math.floor(maxListDepth / maxListWidth), maxSelfReferences + 1),
  };
}

export function resolveSecurity(
  schema: Schema,
  options: RunnerSecurityPolicy | undefined,
  trusted: boolean,
  incremental = false,
): ResolvedSecurity {
  group('security', options, {}, [
    'limits',
    'introspection',
    'deadlines',
    'maskErrors',
    'unknownListSize',
  ]);
  const {
    limits,
    introspection,
    deadlines,
    maskErrors = true,
    unknownListSize = 1,
  } = options ?? {};
  const defaults = { ...defaultLimits, maxVariableListDepth: Infinity };
  group('security.limits', limits, defaults, ['coordinateOverrides']);
  group('security.introspection', introspection, defaultIntrospection, [
    'coordinateOverrides',
    'mode',
  ]);
  group('security.deadlines', deadlines, defaultDeadlines);
  if (typeof maskErrors !== 'boolean') throw new TypeError('maskErrors must be a boolean.');

  if (
    unknownListSize !== 'reject' &&
    (!Number.isSafeInteger(unknownListSize) || unknownListSize <= 0)
  ) {
    throw new RangeError('unknownListSize must be a positive safe integer or "reject".');
  }

  const mode =
    introspection?.mode === undefined ? (trusted ? 'manifest' : 'bounded') : introspection.mode;
  if (mode !== 'deny' && mode !== (trusted ? 'manifest' : 'bounded')) {
    throw new TypeError(
      trusted
        ? 'Trusted documents require introspection mode manifest or deny.'
        : 'Open queries require introspection mode bounded or deny.',
    );
  }

  const lists =
    !trusted && limits?.maxVariableListDepth === undefined
      ? measureSchemaLists(schema, true)
      : undefined;
  if (lists) defaults.maxVariableListDepth = lists.inputDepth;
  const limitPolicy = numbers(defaults, limits, 'limits');
  const ordinaryDepth = depthLimits(limitPolicy);
  const introspectionPolicy = numbers(defaultIntrospection, introspection, 'limits');
  const ordinary = compileDepthPolicy(schema, ordinaryDepth, limits?.coordinateOverrides, false);
  const inspection = compileDepthPolicy(
    schema,
    depthLimits(introspectionPolicy),
    introspection?.coordinateOverrides,
    !trusted,
  );
  const denyIntrospection = mode === 'deny';
  const inspectAdmission =
    denyIntrospection ||
    ordinary.bounded ||
    inspection.bounded ||
    limitPolicy.maxAliasesPerOperation !== Infinity ||
    limitPolicy.maxDirectivesPerDocument !== Infinity ||
    limitPolicy.maxDirectivesPerLocation !== Infinity ||
    (incremental && limitPolicy.maxIncrementalDirectives !== Infinity) ||
    limitPolicy.maxQueryRootKeys !== Infinity ||
    limitPolicy.maxMutationRootKeys !== Infinity ||
    limitPolicy.maxExpandedSelections !== Infinity ||
    limitPolicy.maxFieldMergeComparisons !== Infinity;
  return {
    identity: Symbol(),
    unknownListSize,
    limits: limitPolicy,
    introspectionExpansion: introspectionPolicy.maxNestedListExpansion,
    denyIntrospection,
    deadlines: numbers(defaultDeadlines, deadlines, 'deadlines'),
    maskErrors,
    validation: {
      maxErrors: limitPolicy.maxValidationErrors,
      workLimitError: message => ({ message, extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }),
      documentLimits: trusted ? undefined : limitPolicy,
      admission:
        !trusted && inspectAdmission
          ? {
              limits: limitPolicy,
              denyIntrospection,
              ...compileFieldAdmission(
                schema,
                lists?.maxListWidth ?? measureSchemaLists(schema, false).maxListWidth,
                ordinary,
                inspection,
              ),
              safeTokens: Math.min(
                limitPolicy.maxExpandedSelections,
                3 * limitPolicy.maxAliasesPerOperation + 2,
                2 * limitPolicy.maxDirectivesPerDocument + 1,
              ),
              safeRootTokens: Math.min(
                limitPolicy.maxQueryRootKeys,
                limitPolicy.maxMutationRootKeys,
              ),
            }
          : undefined,
    },
  };
}

export function resolveHTTP(http?: Partial<HTTPPolicy>): HTTPPolicy {
  group('http', http, defaultHTTP, ['preflightHeader']);
  const preflightHeader =
    http?.preflightHeader === undefined ? 'GraphQL-Require-Preflight' : http.preflightHeader;
  if (
    typeof preflightHeader !== 'string' ||
    !headerToken.test(preflightHeader) ||
    unavailableHeaders.has(preflightHeader.toLowerCase()) ||
    /^(?:sec-|proxy-)/i.test(preflightHeader)
  ) {
    throw new TypeError(
      'preflightHeader must be a browser-settable, non-safelisted HTTP header name.',
    );
  }

  return { ...numbers(defaultHTTP, http), preflightHeader };
}
