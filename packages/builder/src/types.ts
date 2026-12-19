import type { Kind, ConstValue, FeatureSettings, Value } from '@gqqql/ast';
import type {
  Arguments,
  ExecutionRequest,
  FieldFailure,
  LazyValue,
  LoaderHandle,
  LoaderOptions,
  ObjectLoader,
  PromiseOrValue,
  ResolverField,
  ResolverOptions,
} from '@gqqql/execution';
import type { Schema } from '@gqqql/schema/internal';
import type { ScalarHooks, ValueMap } from '@gqqql/values';
declare const refDomains: unique symbol;
declare const nonNullTag: unique symbol;
declare const definitionData: unique symbol;
declare const definitionInvariant: unique symbol;
declare const objectRefData: unique symbol;
declare const fieldData: unique symbol;
declare const inputData: unique symbol;
type RefKind = 'object' | 'interface' | 'union' | 'enum' | 'input' | 'scalar';
/** A named GraphQL type with its model, input, result and serialized value types. */
export interface NamedRef<K extends RefKind, N extends string, M, I, R, O> {
  readonly kind: K;
  readonly name: N;
  readonly [refDomains]: {
    readonly model: M;
    readonly input: I;
    readonly result: R;
    readonly serialized: O;
  };
}
/** A reference to an object type and its backing model. */
export type ObjectRef<N extends string, M> = NamedRef<'object', N, M, never, M, never> & {
  readonly [objectRefData]: { readonly role: 'object' };
};
/** An interface reference whose model covers all implementing types. */
export type InterfaceRef<N extends string, M extends object> = NamedRef<
  'interface',
  N,
  M,
  never,
  M,
  never
>;
/** A union reference with the models of its member types. */
export type UnionRef<N extends string, M extends object> = NamedRef<'union', N, M, never, M, never>;
/** An enum reference with its allowed string values. */
export type EnumRef<N extends string, V extends string> = NamedRef<'enum', N, never, V, V, V>;
/** A reference to an input object and its coerced value type. */
export type InputRef<N extends string, I> = NamedRef<'input', N, never, I, never, never>;
/** A scalar reference with separate input, resolver result and serialized types. */
export type ScalarRef<N extends string, I, R = I, O = R> = NamedRef<'scalar', N, never, I, R, O>;
/** An object reference that accepts either a model or a key for its loader. */
export type LoadableObjectRef<N extends string, M extends object, K, C, V> = NamedRef<
  'object',
  N,
  M,
  never,
  M | K,
  never
> & {
  readonly loader: LoaderHandle<K, C, V>;
  readonly [objectRefData]: {
    readonly role: 'loadable';
    readonly key: (key: K) => K;
  };
};
type AnyRef = NamedRef<RefKind, string, any, any, any, any>;
type NullableTypeUse = AnyRef | readonly [TypeUse];
type ReadonlyUse<T extends TypeUse> = T extends readonly [infer U extends TypeUse]
  ? readonly [ReadonlyUse<U>]
  : T;
/** A builder reference that makes a named type or list non-null. */
export interface NonNullRef<T extends NullableTypeUse = NullableTypeUse> {
  readonly type: T;
  readonly [nonNullTag]: true;
}
/** A named reference, list or non-null type in a builder declaration. */
export type TypeUse = NullableTypeUse | NonNullRef;
type OutputNamed = NamedRef<Exclude<RefKind, 'input'>, string, any, any, any, any>;
type InputNamed = NamedRef<'scalar' | 'enum' | 'input', string, any, any, any, any>;
type NullableOutput = OutputNamed | readonly [OutputTypeUse];
type OutputTypeUse = NullableOutput | NonNullRef<NullableOutput>;
type NullableInput = InputNamed | readonly [InputTypeUse];
type InputTypeUse = NullableInput | NonNullRef<NullableInput>;
type Maybe<T> = T | null | undefined;
type ResultOf<T extends AnyRef> = T[typeof refDomains]['result'];
type InputOf<T extends AnyRef> = T[typeof refDomains]['input'];
type Model<T> = T extends AnyRef ? T[typeof refDomains]['model'] : never;
type OutputBase<T, P extends boolean, C> = T extends readonly [infer I]
  ? | (Iterable<ResolveOutput<I, P, C>> & object)
    | ([P] extends [true] ? AsyncIterable<ResolveOutput<I, P, C>> : never)
  : T extends AnyRef
    ? T['kind'] extends 'interface' | 'union'
      ? ResultOf<T> & object
      : ResultOf<T>
    : never;
/** A field's TypeScript result type, including lists and nullability. */
export type Output<T, P extends boolean = false, C = unknown> =
  T extends NonNullRef<infer I> ? NonNullable<OutputBase<I, P, C>> : Maybe<OutputBase<T, P, C>>;
type Completion<V, C> =
  | V
  | FieldFailure
  | PromiseLike<Completion<V, C>>
  | LazyValue<any, C, Completion<V, C>>;
/** The values a resolver can return, including promises, lazy lookups and field failures. */
export type ResolveOutput<T, P extends boolean = false, C = unknown> = Completion<
  Output<T, P, C>,
  C
>;
type InputBase<T> = T extends readonly [infer I]
  ? readonly Input<I>[]
  : T extends AnyRef
    ? InputOf<T>
    : never;
/** The coerced value type of a builder input, including lists and nullability. */
export type Input<T> =
  T extends NonNullRef<infer I> ? NonNullable<InputBase<I>> : Maybe<InputBase<T>>;
type StringRef = ScalarRef<'String', string>;
type IDRef = ScalarRef<'ID', string>;
type IntRef = ScalarRef<'Int', number>;
type FloatRef = ScalarRef<'Float', number>;
type BooleanRef = ScalarRef<'Boolean', boolean>;
type Apply<T, N extends boolean> = N extends true
  ? T extends NullableTypeUse
    ? NonNullRef<T>
    : never
  : T;
declare const diagnostic: unique symbol;
type Error<Message extends string> = {
  readonly [diagnostic]: Message;
};
type Literal<N extends string> = string extends N ? Error<'Type name must be a literal'> : unknown;
type CheckOuter<T, N extends boolean> = boolean extends N
  ? Error<'nonNull must be a literal boolean'>
  : N extends true
    ? [Extract<T, NonNullRef>] extends [never]
      ? unknown
      : Error<'Type is already non-null'>
    : unknown;
interface DefinitionView<R, Uses = unknown, Signatures = unknown, Metadata = unknown> {
  readonly [definitionInvariant]: (...args: never[]) => readonly [R, Uses, Signatures, Metadata];
}
/** A schema definition tied to its type reference, dependencies and field signatures. */
export interface Definition<R, Uses, Signatures, Metadata = {}> {
  readonly ref: R;
  readonly [definitionData]: {
    readonly uses: Uses;
    readonly signatures: Signatures;
    readonly metadata: Metadata;
  };
  readonly [definitionInvariant]: (
    data: readonly [R, Uses, Signatures, Metadata],
  ) => readonly [R, Uses, Signatures, Metadata];
}
interface InputDefinition<T, D extends boolean> {
  readonly [inputData]: {
    readonly type: T;
    readonly hasDefault: D;
  };
}
type ArgMap = Readonly<Record<string, unknown>>;
type RequiredKeys<A> = {
  [K in keyof A]: A[K] extends InputDefinition<infer T, infer D>
    ? T extends NonNullRef
      ? K
      : D extends true
        ? K
        : never
    : never;
}[keyof A];
type ArgValue<D> =
  D extends InputDefinition<infer T, infer HasDefault>
    ? HasDefault extends true
      ? Exclude<Input<T>, undefined>
      : Input<T>
    : never;
type Args<A> = {
  readonly [K in RequiredKeys<A>]: ArgValue<A[K]>;
} & {
  readonly [K in Exclude<keyof A, RequiredKeys<A>>]?: ArgValue<A[K]>;
};
type Unwrap<T> = T extends NonNullRef<infer I> ? I : T;
type IntKeys<A> = {
  [K in keyof A]: A[K] extends InputDefinition<infer T, boolean>
    ? Unwrap<T> extends IntRef
      ? K
      : never
    : never;
}[keyof A];
type IDKeys<A> = {
  [K in keyof A]: A[K] extends InputDefinition<infer T, boolean>
    ? Unwrap<T> extends readonly [infer I]
      ? Unwrap<I> extends IDRef
        ? K
        : never
      : never
    : never;
}[keyof A];
/** Pagination, bulk ID and cost settings for a field's declared arguments. */
export type FieldPolicy<A> = {
  readonly pagination?: {
    readonly sizeArgument: IntKeys<A>;
    readonly defaultSize?: number;
    readonly maxSize?: number;
  };
  readonly bulkIds?: {
    readonly argument: IDKeys<A>;
    readonly maxIds?: number;
  };
  readonly costWeight?: number;
  readonly costMultiplier?:
    | number
    | {
        readonly sizeArguments: readonly IntKeys<A>[];
        readonly defaultSize?: number;
      };
};
type BadArgs<A> = {
  [K in keyof A]: A[K] extends InputDefinition<unknown, boolean> ? never : K;
}[keyof A];
type CheckArgMap<A> = string extends keyof A
  ? unknown
  : [BadArgs<A>] extends [never]
    ? unknown
    : Error<`Arguments require t.arg declarations: ${Extract<BadArgs<A>, string>}`>;
type RawOptions = {
  readonly [refDomains]?: never;
  readonly [nonNullTag]?: never;
  readonly [definitionData]?: never;
  readonly [definitionInvariant]?: never;
  readonly [objectRefData]?: never;
  readonly [fieldData]?: never;
  readonly [inputData]?: never;
};
type Base<T, A extends ArgMap, N extends boolean> = CheckArgMap<A> &
  RawOptions & {
    readonly type: T;
    readonly args?: A;
    readonly nonNull?: N;
    readonly fieldPolicies?: FieldPolicy<A>;
    readonly description?: string;
    readonly deprecationReason?: string;
  };
interface FieldDefinition<
  T,
  A,
  Mode,
  E = never,
  Source = any,
  Context = any,
  Profile extends boolean = boolean,
> {
  readonly [fieldData]: {
    readonly type: T;
    readonly args: A;
    readonly argumentDomain: (args: A) => A;
    readonly mode: Mode;
    readonly event: E;
    readonly requires: (parent: Source, context: Context) => void;
    readonly profile: Profile;
  };
}
type Plain<M, A, C, T, P extends boolean> = (
  parent: M,
  args: Arguments<A & object>,
  ctx: C,
) => ResolveOutput<T, P, C>;
type Rich<M, A, C, T, P extends boolean> = (
  parent: M,
  args: Arguments<A & object>,
  ctx: C,
  field: ResolverField<A & object>,
) => ResolveOutput<T, P, C>;
type DefaultOnly = {
  readonly resolve?: never;
  readonly plainResolver?: never;
};
interface ScalarField<M, C, P extends boolean, R> {
  <const A extends ArgMap = {}, const N extends boolean = false>(
    options?: Omit<Base<R, A, N>, 'type'> & DefaultOnly & CheckOuter<R, N>,
  ): FieldDefinition<Apply<R, N>, A, 'default', never, any, any, P>;
  <const A extends ArgMap = {}, const N extends boolean = false>(
    options: Omit<Base<R, A, N>, 'type'> & {
      readonly resolve: Plain<M, Args<A>, C, Apply<R, N>, P>;
      readonly plainResolver: true;
    } & CheckOuter<R, N>,
  ): FieldDefinition<Apply<R, N>, A, 'resolve', never, M, C, P>;
  <const A extends ArgMap = {}, const N extends boolean = false>(
    options: Omit<Base<R, A, N>, 'type'> & {
      readonly resolve: Rich<M, Args<A>, C, Apply<R, N>, P>;
      readonly plainResolver?: false;
    } & CheckOuter<R, N>,
  ): FieldDefinition<Apply<R, N>, A, 'resolve', never, M, C, P>;
  <const A extends ArgMap = {}, const N extends boolean = false>(
    options: Omit<Base<R, A, N>, 'type'> & {
      readonly resolve: Plain<M, Args<A>, C, Apply<R, N>, P>;
      readonly plainResolver: boolean;
    } & CheckOuter<R, N>,
  ): FieldDefinition<Apply<R, N>, A, 'resolve', never, M, C, P>;
}
/** Defines object fields backed by properties, resolvers or batch resolvers. */
export interface FieldBuilder<M, C, P extends boolean = false> {
  field<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    const N extends boolean = false,
  >(
    options: Base<T, A, N> & DefaultOnly & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'default', never, any, any, P>;
  field<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    const N extends boolean = false,
  >(
    options: Base<T, A, N> & {
      readonly resolve: Plain<M, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver: true;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'resolve', never, M, C, P>;
  field<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    const N extends boolean = false,
  >(
    options: Base<T, A, N> & {
      readonly resolve: Rich<M, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver?: false;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'resolve', never, M, C, P>;
  field<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    const N extends boolean = false,
  >(
    options: Base<T, A, N> & {
      readonly resolve: Plain<M, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver: boolean;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'resolve', never, M, C, P>;
  batch<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    const N extends boolean = false,
  >(
    options: Base<T, A, N> & {
      readonly resolve: (
        field: ResolverField<Args<A>>,
        parents: readonly M[],
        ctx: C,
      ) => PromiseOrValue<readonly ResolveOutput<Apply<T, N>, P, C>[]>;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'batch', never, M, C, P>;
  readonly string: ScalarField<M, C, P, StringRef>;
  readonly id: ScalarField<M, C, P, IDRef>;
  readonly int: ScalarField<M, C, P, IntRef>;
  readonly float: ScalarField<M, C, P, FloatRef>;
  readonly boolean: ScalarField<M, C, P, BooleanRef>;
}
type InterfaceOnly = {
  readonly resolve?: never;
  readonly plainResolver?: never;
  readonly batch?: never;
  readonly subscribe?: never;
};
interface ScalarDeclaration<R, P extends boolean> {
  <const A extends ArgMap = {}, const N extends boolean = false>(
    options?: Omit<Base<R, A, N>, 'type'> & InterfaceOnly & CheckOuter<R, N>,
  ): FieldDefinition<Apply<R, N>, A, 'declaration', never, any, any, P>;
}
/** Defines the fields and arguments of an interface. */
export interface InterfaceFieldBuilder<P extends boolean = false> {
  field<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    const N extends boolean = false,
  >(
    options: Base<T, A, N> & InterfaceOnly & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'declaration', never, any, any, P>;
  readonly string: ScalarDeclaration<StringRef, P>;
  readonly id: ScalarDeclaration<IDRef, P>;
  readonly int: ScalarDeclaration<IntRef, P>;
  readonly float: ScalarDeclaration<FloatRef, P>;
  readonly boolean: ScalarDeclaration<BooleanRef, P>;
}
type ExternalVariant<T> =
  T extends NonNullRef<infer I>
    ? NonNullable<External<I>>
    : T extends readonly [infer I]
      ? readonly External<I>[] | null
      : T extends StringRef | IDRef | IntRef | FloatRef | BooleanRef
        ? InputOf<T> | null
        : T extends EnumRef<string, infer V>
          ? V | null
          : never;
type External<T> = 0 extends 1 & T
  ? never
  : [T] extends [never]
    ? never
    : (T extends unknown ? (value: ExternalVariant<T>) => void : never) extends (
          value: infer V,
        ) => void
      ? V
      : never;
type InvalidDefault<T, D> = T extends unknown
  ? [D] extends [ExternalVariant<T>]
    ? never
    : T
  : never;
type InputOptions<T, N extends boolean> = RawOptions & {
  readonly type: T;
  readonly nonNull?: N;
  readonly description?: string;
  readonly deprecationReason?: string;
};
type NoDefault<T> = {
  readonly deprecationReason?: [Extract<T, NonNullRef>] extends [never] ? string : never;
  readonly default?: never;
  readonly defaultLiteral?: never;
};
type LiteralDefault<T, N extends boolean> = [Extract<Apply<T, N>, NonNullRef>] extends [never]
  ? ConstValue
  : Exclude<ConstValue, { readonly kind: typeof Kind.Null }>;
interface InputField {
  <const T extends InputTypeUse, const N extends boolean = false>(
    options: InputOptions<T, N> & NoDefault<Apply<T, N>> & CheckOuter<T, N>,
  ): InputDefinition<Apply<T, N>, false>;
  <const T extends InputTypeUse, const N extends boolean = false, const D = unknown>(
    options: InputOptions<T, N> & {
      readonly default: D;
      readonly defaultLiteral?: never;
    } & CheckOuter<T, N> &
      NoInfer<
        [RefUse<T>] extends [Builtin | EnumRef<string, string>]
          ? [InvalidDefault<Apply<T, N>, D>] extends [never]
            ? unknown
            : Error<'Invalid default for declared input type'>
          : Error<'Use defaultLiteral for custom scalars and named input objects'>
      >,
  ): InputDefinition<Apply<T, N>, true>;
  <const T extends InputTypeUse, const N extends boolean = false>(
    options: InputOptions<T, N> & {
      readonly defaultLiteral: NoInfer<LiteralDefault<T, N>>;
      readonly default?: never;
    } & CheckOuter<T, N>,
  ): InputDefinition<Apply<T, N>, true>;
}
interface ScalarInput<R> {
  <const N extends boolean = false>(
    options?: Omit<InputOptions<R, N>, 'type'> & NoDefault<Apply<R, N>> & CheckOuter<R, N>,
  ): InputDefinition<Apply<R, N>, false>;
  <const N extends boolean = false>(
    options: Omit<InputOptions<R, N>, 'type'> & {
      readonly default: NoInfer<External<Apply<R, N>>>;
      readonly defaultLiteral?: never;
    } & CheckOuter<R, N>,
  ): InputDefinition<Apply<R, N>, true>;
  <const N extends boolean = false>(
    options: Omit<InputOptions<R, N>, 'type'> & {
      readonly defaultLiteral: NoInfer<LiteralDefault<R, N>>;
      readonly default?: never;
    } & CheckOuter<R, N>,
  ): InputDefinition<Apply<R, N>, true>;
}
/** Defines input fields and their optional defaults. */
export interface InputBuilder {
  readonly field: InputField;
  readonly string: ScalarInput<StringRef>;
  readonly id: ScalarInput<IDRef>;
  readonly int: ScalarInput<IntRef>;
  readonly float: ScalarInput<FloatRef>;
  readonly boolean: ScalarInput<BooleanRef>;
}
type SubscriptionSource<M, C, A extends ArgMap, E> = (
  root: M,
  args: Arguments<Args<A>>,
  ctx: C,
  field: ResolverField<Args<A>>,
) => PromiseOrValue<AsyncIterable<E>>;
/** Defines subscription fields from event sources and optional event resolvers. */
export interface SubscriptionFieldBuilder<M, C, P extends boolean = false> {
  subscription<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    E = unknown,
    const N extends boolean = false,
  >(
    subscribe: SubscriptionSource<M, C, A, E>,
    options: Base<T, A, N> & DefaultOnly & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'subscriptionDefault', E, M, C, P>;
  subscription<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    E = unknown,
    const N extends boolean = false,
  >(
    subscribe: SubscriptionSource<M, C, A, E>,
    options: Base<T, A, N> & {
      readonly resolve: Plain<E, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver: true;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'subscription', E, M, C, P>;
  subscription<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    E = unknown,
    const N extends boolean = false,
  >(
    subscribe: SubscriptionSource<M, C, A, E>,
    options: Base<T, A, N> & {
      readonly resolve: Rich<E, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver?: false;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'subscription', E, M, C, P>;
  subscription<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    E = unknown,
    const N extends boolean = false,
  >(
    subscribe: SubscriptionSource<M, C, A, E>,
    options: Base<T, A, N> & {
      readonly resolve: Plain<E, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver: boolean;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'subscription', E, M, C, P>;
}
type RefOf<R> = R extends DefinitionView<infer T> ? T : R;
type Prior<R> = R extends DefinitionView<unknown, unknown, infer F> ? F : {};
type Deps<R> = R extends DefinitionView<unknown, infer U> ? U : never;
type RefUse<T> = 0 extends 1 & T
  ? never
  : T extends NonNullRef<infer I>
    ? RefUse<I>
    : T extends readonly [infer I]
      ? RefUse<I>
      : T extends AnyRef
        ? T
        : never;
type InputUses<F> = F extends unknown
  ? { [K in keyof F]: F[K] extends InputDefinition<infer T, boolean> ? RefUse<T> : never }[keyof F]
  : never;
type FieldVariantUses<F> =
  F extends FieldDefinition<infer T, infer A, any, any> ? RefUse<T> | InputUses<A> : never;
type FieldUses<F> = { [K in keyof F]: FieldVariantUses<F[K]> }[keyof F];
type FieldMap = Readonly<Record<string, unknown>>;
type InterfaceMap = Readonly<Record<string, unknown>>;
type SubscriptionMap = Readonly<Record<string, unknown>>;
type AnyDefinition = DefinitionView<any, any, any, any> & {
  readonly ref: unknown;
  readonly [definitionData]: unknown;
};
type RefOfKind<K extends RefKind> = NamedRef<K, string, any, any, any, any>;
type Like<K extends RefKind> = RefOfKind<K> | (AnyDefinition & DefinitionView<RefOfKind<K>>);
type ObjectDefinition = AnyDefinition &
  DefinitionView<
    ObjectRef<string, any>,
    unknown,
    unknown,
    {
      readonly role: 'object';
      readonly interfaces: readonly unknown[];
    }
  >;
type SubscriptionDefinition = AnyDefinition &
  DefinitionView<
    ObjectRef<string, any>,
    unknown,
    unknown,
    {
      readonly role: 'subscription';
    }
  >;
type Ordinary = ObjectRef<string, any> | ObjectDefinition;
type SubscriptionRoot = ObjectRef<string, any> | SubscriptionDefinition;
type PropertyType<T> =
  T extends NonNullRef<infer U>
    ? NonNullRef<PropertyType<U>>
    : T extends readonly [infer U]
      ? readonly [PropertyType<U>]
      : T extends IDRef
        ? ScalarRef<'ID', string, string | number, string>
        : T;
type DefaultPropertyVariantError<V, M, T, A, P extends boolean, C> = V extends Function
  ? V extends (
      this: M,
      args: Arguments<Args<A>>,
      ctx: C,
      field: ResolverField<Args<A>>,
    ) => ResolveOutput<T, P, C>
    ? never
    : true
  : V extends ResolveOutput<T, P, C>
    ? never
    : true;
type PropertyError<M, T, A, K extends PropertyKey, P extends boolean, C> = [M] extends [object]
  ? K extends keyof M
    ? DefaultPropertyVariantError<M[K], M, PropertyType<T>, A, P, C>
    : true
  : true;
type DefaultPropertyError<M, Field, K extends PropertyKey, P extends boolean, C> =
  Field extends FieldDefinition<infer T, infer A, 'default'>
    ? PropertyError<M, T, A, K, P, C>
    : Field extends FieldDefinition<infer T, infer A, 'subscriptionDefault', infer E>
      ? PropertyError<E, T, A, K, P, C>
      : never;
type DefaultErrors<M, F, P extends boolean, C> = {
  [K in keyof F]: [DefaultPropertyError<M, F[K], K, P, C>] extends [never] ? never : K;
}[keyof F];
type FieldSourceVariantError<R, Field, C, P extends boolean> = Field extends {
  readonly [fieldData]: { readonly requires: infer Required; readonly profile: infer SourceP };
}
  ? Required extends (parent: Model<RefOf<R>>, context: C) => void
    ? Equal<SourceP, P> extends true
      ? never
      : true
    : true
  : never;
type FieldSourceErrors<R, F, C, P extends boolean> = {
  [K in keyof F]: [FieldSourceVariantError<R, F[K], C, P>] extends [never] ? never : K;
}[keyof F];
type CheckFieldSources<R, F, C, P extends boolean> = [FieldSourceErrors<R, F, C, P>] extends [never]
  ? unknown
  : Error<`Field callback parent/context/profile incompatible: ${Extract<FieldSourceErrors<R, F, C, P>, string>}`>;
type CheckObject<R, F, P extends boolean, C> = [DefaultErrors<Model<RefOf<R>>, F, P, C>] extends [
  never,
]
  ? unknown
  : Error<`Default resolver incompatible with field ${Extract<DefaultErrors<Model<RefOf<R>>, F, P, C>, string>}`>;
type Duplicate<R, F> = string extends keyof F
  ? unknown
  : Extract<keyof Prior<R>, keyof F> extends never
    ? unknown
    : Error<`Duplicate field ${Extract<keyof Prior<R> & keyof F, string>}`>;
type ObjConfig<R, F, I, C, P extends boolean> = RawOptions & {
  readonly fields: (f: Readonly<FieldBuilder<Model<RefOf<R>>, C, P>>) => F;
  readonly interfaces?: I;
  readonly description?: string;
};
type PriorMeta<R> = R extends DefinitionView<unknown, unknown, unknown, infer Meta> ? Meta : {};
type PriorInterfaces<R> =
  PriorMeta<R> extends { readonly interfaces: infer I extends readonly unknown[] }
    ? I
    : readonly [];
type JoinedInterfaces<R, I> = I extends readonly unknown[]
  ? readonly [...PriorInterfaces<R>, ...I]
  : PriorInterfaces<R>;
type PriorResolveNames<R> = PriorMeta<R> extends { readonly resolveNames: infer RN } ? RN : never;
type Def<R, F, I, Role extends string, C> = Definition<
  RefOf<R>,
  Deps<R> | FieldUses<F> | RefOf<I extends readonly any[] ? I[number] : never>,
  Prior<R> & F,
  {
    readonly interfaces: JoinedInterfaces<R, I>;
    readonly role: Role;
    readonly context: (ctx: C) => void;
  }
>;
type Uses<D> = Deps<D>;
type AllRefs<D> = D extends {
  readonly [definitionData]: unknown;
}
  ? RefOf<D>
  : never;
type Builtin = StringRef | IDRef | IntRef | FloatRef | BooleanRef;
type Matching<U, D> = D extends AnyDefinition
  ? PriorMeta<D> extends { readonly role: 'subscription' }
    ? never
    : Equal<U, RefOf<D>> extends true
      ? D
      : never
  : never;
type ExactBuiltin<U, B = Builtin> = B extends AnyRef
  ? Equal<U, B> extends true
    ? B
    : never
  : never;
type GuaranteedNames<I extends readonly unknown[]> = (
  I extends unknown
    ? (
        name: {
          [K in keyof I]: RefNames<RefOf<I[K]>> extends infer N extends string
            ? SingletonName<N> extends true
              ? N
              : never
            : never;
        }[number],
      ) => void
    : never
) extends (name: infer N) => void
  ? N
  : never;
type Missing<D, U = Uses<D>> = U extends AnyRef
  ? [ExactBuiltin<U>] extends [never]
    ? [Matching<U, D>] extends [never]
      ? U['name']
      : never
    : never
  : never;
type Implementers<D, N> =
  D extends DefinitionView<infer R, any, any, infer Meta>
    ? Meta extends {
        readonly interfaces: infer I extends readonly unknown[];
      }
      ? N extends GuaranteedNames<I>
        ? R extends NamedRef<'object', string, any, any, any, any>
          ? R
          : never
        : never
      : never
    : never;
type RefNames<R> = R extends AnyRef ? R['name'] : never;
type InterfaceErrors<D, All = D> =
  D extends DefinitionView<infer R, any, any, infer Meta>
    ? R extends NamedRef<'interface', infer N, any, any, any, any>
      ? Meta extends {
          readonly resolveNames: infer RN;
        }
        ? [RN] extends [never]
          ? Model<R> extends {
              readonly __typename: RefNames<Implementers<All, N>>;
            }
            ? never
            : N
          : Exclude<RN, RefNames<Implementers<All, N>>> extends never
            ? never
            : N
        : never
      : never
    : never;
type SameNameConflicts<R, All = R> = R extends AnyRef
  ? All extends AnyRef
    ? R['name'] extends All['name']
      ? Equal<R, All> extends true
        ? never
        : R['name']
      : never
    : never
  : never;
type DefinitionRole<D> =
  PriorMeta<D> extends { readonly role: infer Role }
    ? Role
    : RefOf<D> extends AnyRef
      ? RefOf<D>['kind']
      : never;
type ConflictingRoles<D, All = D> = D extends AnyDefinition
  ? All extends AnyDefinition
    ? [RefNames<RefOf<D>> & RefNames<RefOf<All>>] extends [never]
      ? never
      : Equal<DefinitionRole<D>, DefinitionRole<All>> extends true
        ? never
        : RefNames<RefOf<D>> & RefNames<RefOf<All>>
    : never
  : never;
type DefinitionsNamed<D, N> = D extends AnyDefinition
  ? RefNames<RefOf<D>> extends N
    ? D
    : never
  : never;
type PossibleFields<D> =
  D extends DefinitionView<any, any, infer F, any>
    ? F extends unknown
      ? Extract<keyof F, string>
      : never
    : never;
// NOTE(@kitten): keyof intersects conditional maps; the outer conditional joins fragments.
type GuaranteedFields<D> =
  D extends DefinitionView<any, any, infer F, any> ? Extract<keyof F, string> : never;
type FieldVariantAt<F, K extends PropertyKey> = F extends unknown
  ? K extends keyof F
    ? F[K]
    : never
  : never;
type FieldsAt<D, K extends PropertyKey> =
  D extends DefinitionView<any, any, infer F, any> ? FieldVariantAt<F, K> : never;
type InterfaceNames<D> =
  D extends DefinitionView<any, any, any, infer Meta>
    ? Meta extends { readonly interfaces: infer I extends readonly unknown[] }
      ? GuaranteedNames<I>
      : never
    : never;
type UnionMemberNames<D> =
  D extends DefinitionView<infer R, any, infer Members, any>
    ? R extends UnionRef<string, any>
      ? Members extends readonly unknown[]
        ? RefNames<RefOf<Members[number]>>
        : never
      : never
    : never;
type SingletonName<N extends string> =
  {} extends Record<N, never> ? false : IsUnion<N> extends true ? false : true;
// NOTE(@kitten): Widened names and maps defer their contract to native graph checks.
type SameGraphQLType<A, E> = 0 extends 1 & A
  ? true
  : 0 extends 1 & E
    ? true
    : A extends NonNullRef<infer AI>
      ? E extends NonNullRef<infer EI>
        ? SameGraphQLType<AI, EI>
        : false
      : E extends NonNullRef
        ? false
        : A extends readonly [infer AI]
          ? E extends readonly [infer EI]
            ? SameGraphQLType<AI, EI>
            : false
          : E extends readonly [unknown]
            ? false
            : A extends AnyRef
              ? E extends AnyRef
                ? [SingletonName<A['name']>, SingletonName<E['name']>] extends [true, true]
                  ? Equal<A['name'], E['name']>
                  : true
                : false
              : false;
type GraphQLSubtype<A, E, D> = 0 extends 1 & A
  ? true
  : 0 extends 1 & E
    ? true
    : A extends NonNullRef<infer AI>
      ? E extends NonNullRef<infer EI>
        ? GraphQLSubtype<AI, EI, D>
        : GraphQLSubtype<AI, E, D>
      : E extends NonNullRef
        ? false
        : A extends readonly [infer AI]
          ? E extends readonly [infer EI]
            ? GraphQLSubtype<AI, EI, D>
            : false
          : E extends readonly [unknown]
            ? false
            : A extends AnyRef
              ? E extends AnyRef
                ? [SingletonName<A['name']>, SingletonName<E['name']>] extends [true, true]
                  ? Equal<A['name'], E['name']> extends true
                    ? true
                    : E['kind'] extends 'interface'
                      ? A['kind'] extends 'object' | 'interface'
                        ? E['name'] extends InterfaceNames<DefinitionsNamed<D, A['name']>>
                          ? true
                          : false
                        : false
                      : E['kind'] extends 'union'
                        ? A['kind'] extends 'object'
                          ? A['name'] extends UnionMemberNames<DefinitionsNamed<D, E['name']>>
                            ? true
                            : false
                          : false
                        : false
                  : true
                : false
              : false;
type ArgumentTypeError<A, E> =
  A extends InputDefinition<infer AT, boolean>
    ? E extends InputDefinition<infer ET, boolean>
      ? [SameGraphQLType<AT, ET>] extends [true]
        ? never
        : true
      : true
    : true;
type RequiredArgumentError<A> =
  A extends InputDefinition<infer T, infer Default>
    ? T extends NonNullRef
      ? Default extends true
        ? never
        : true
      : never
    : true;
type ArgumentContractErrors<A, E> = A extends unknown
  ? E extends unknown
    ? string extends keyof A | keyof E
      ? never
      : | Exclude<keyof E, keyof A>
        | {
            [K in keyof A & keyof E]: [ArgumentTypeError<A[K], E[K]>] extends [never] ? never : K;
          }[keyof A & keyof E]
        | {
            [K in Exclude<keyof A, keyof E>]: [RequiredArgumentError<A[K]>] extends [never]
              ? never
              : K;
          }[Exclude<keyof A, keyof E>]
    : never
  : never;
type FieldContractError<A, E, D> =
  A extends FieldDefinition<infer AT, infer AA, any, any>
    ? E extends FieldDefinition<infer ET, infer EA, any, any>
      ? [GraphQLSubtype<AT, ET, D>] extends [true]
        ? [ArgumentContractErrors<AA, EA>] extends [never]
          ? never
          : true
        : true
      : true
    : true;
type InterfaceFieldErrors<A, E, D, K = PossibleFields<E>> = K extends string
  ? string extends PossibleFields<A> | PossibleFields<E>
    ? never
    : K extends GuaranteedFields<A>
      ? [FieldContractError<FieldsAt<A, K>, FieldsAt<E, K>, D>] extends [never]
        ? never
        : K
      : K
  : never;
type InterfaceContractErrors<D, All = D> =
  D extends DefinitionView<infer R, any, any, infer Meta>
    ? Meta extends { readonly interfaces: infer I extends readonly unknown[] }
      ? RefOf<I[number]> extends infer IR
        ? IR extends AnyRef
          ? InterfaceFieldErrors<
              DefinitionsNamed<All, RefNames<R>>,
              DefinitionsNamed<All, IR['name']>,
              All
            > extends infer K
            ? K extends string
              ? `${Extract<RefNames<R>, string>}.${K}`
              : never
            : never
          : never
        : never
      : never
    : never;
type KnownEmptyTypes<D, All = D> =
  D extends DefinitionView<infer R, any, any, any>
    ? R extends AnyRef
      ? R['kind'] extends 'object' | 'interface' | 'input'
        ? [PossibleFields<DefinitionsNamed<All, R['name']>>] extends [never]
          ? R['name']
          : never
        : never
      : never
    : never;
type SameRootName<A, B> =
  RefNames<RefOf<A>> extends infer AN extends string
    ? RefNames<RefOf<B>> extends infer BN extends string
      ? [SingletonName<AN>, SingletonName<BN>] extends [true, true]
        ? Equal<AN, BN> extends true
          ? AN
          : never
        : never
      : never
    : never;
type DuplicateRootNames<Q, M, S> = SameRootName<Q, M> | SameRootName<Q, S> | SameRootName<M, S>;
type CheckRootNames<Q, M, S> = [DuplicateRootNames<Q, M, S>] extends [never]
  ? unknown
  : Error<`Root operation types must have different names: ${DuplicateRootNames<Q, M, S>}`>;
type Complete<D> = [SameNameConflicts<AllRefs<D>>] extends [never]
  ? [ConflictingRoles<D>] extends [never]
    ? [Missing<D>] extends [never]
      ? [InterfaceErrors<D>] extends [never]
        ? [InterfaceContractErrors<D>] extends [never]
          ? [KnownEmptyTypes<D>] extends [never]
            ? unknown
            : Error<`Types must define at least one field: ${Extract<KnownEmptyTypes<D>, string>}`>
          : Error<`Invalid interface field contract: ${Extract<InterfaceContractErrors<D>, string>}`>
        : Error<`Invalid interface resolution: ${Extract<InterfaceErrors<D>, string>}`>
      : Error<`Types referenced but missing from schema({ types }): ${Extract<Missing<D>, string>}`>
    : Error<`Conflicting definition roles: ${Extract<ConflictingRoles<D>, string>}`>
  : Error<`Incompatible refs with the same name: ${Extract<SameNameConflicts<AllRefs<D>>, string>}`>;
type ContextErrors<D, C> =
  D extends DefinitionView<infer R, any, any, infer Meta>
    ? Meta extends { readonly context: (ctx: infer Required) => void }
      ? C extends Required
        ? never
        : RefNames<R>
      : never
    : never;
type CheckContexts<D, C> = [ContextErrors<D, C>] extends [never]
  ? unknown
  : Error<`Schema context does not satisfy definitions: ${Extract<ContextErrors<D, C>, string>}`>;
type RootRequirement<D> = (
  D extends unknown ? (root: D extends undefined ? unknown : Model<RefOf<D>>) => void : never
) extends (root: infer R) => void
  ? R
  : never;
type RootModel<Q, M, S> = RootRequirement<Q> & RootRequirement<M> & RootRequirement<S>;
type RootOption<R> = {} extends R
  ? {
      readonly root?: R;
    }
  : {
      readonly root: R;
    };
type InputShape<F> = Args<F>;
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type DeclaredInput<R> = RefOf<R> extends AnyRef ? InputOf<RefOf<R>> : never;
type BadInputDeclarations<F> = {
  [K in keyof F]-?: [F[K]] extends [InputDefinition<any, boolean>] ? never : K;
}[keyof F];
type InputMapError<F> =
  F extends Readonly<Record<string, unknown>>
    ? string extends keyof F
      ? Error<'Input field names must be a finite literal map'>
      : [BadInputDeclarations<F>] extends [never]
        ? never
        : Error<`Input fields require builder declarations: ${Extract<BadInputDeclarations<F>, string>}`>
    : Error<'Input fields require a declaration map'>;
type MismatchedKeys<A, B> = Exclude<keyof A, keyof B> | Exclude<keyof B, keyof A>;
type MismatchedFields<A, B> = {
  [K in keyof A & keyof B]-?: Equal<Pick<A, K>, Pick<B, K>> extends true ? never : K;
}[keyof A & keyof B];
type InputError<R, F> = R extends unknown
  ? F extends unknown
    ? [InputMapError<F>] extends [never]
      ? Equal<keyof DeclaredInput<R>, keyof F> extends true
        ? Equal<DeclaredInput<R>, InputShape<F>> extends true
          ? never
          : Error<`Input fields do not match declared input shape: ${Extract<MismatchedFields<DeclaredInput<R>, InputShape<F>>, string>}`>
        : Error<`Input field names do not match declared input shape: ${Extract<MismatchedKeys<F, DeclaredInput<R>>, string>}`>
      : InputMapError<F>
    : never
  : never;
type CheckInput<R, F> = 0 extends 1 & F
  ? unknown
  : [InputError<R, F>] extends [never]
    ? unknown
    : InputError<R, F>;
/** An input with exactly one field whose value is non-null. */
export type OneOf<T> = {
  [K in keyof T]-?: {
    readonly [J in K]-?: NonNullable<T[J]>;
  } & {
    readonly [J in Exclude<keyof T, K>]?: never;
  };
}[keyof T];
type BadOneOf<F> = {
  [K in keyof F]: F[K] extends InputDefinition<infer T, infer D>
    ? T extends NonNullRef
      ? K
      : D extends true
        ? K
        : never
    : K;
}[keyof F];
type IsUnion<T, All = T> = T extends All ? ([All] extends [T] ? false : true) : never;
type RequiredProperties<T> = {
  [K in keyof T]-?: {} extends Pick<T, K> ? never : K;
}[keyof T];
type OneOfVariantError<V, F> = V extends unknown
  ? Equal<keyof V, keyof F> extends true
    ? RequiredProperties<V> extends infer K
      ? [K] extends [never]
        ? true
        : IsUnion<K> extends true
          ? true
          : K extends keyof V & keyof F
            ? [Exclude<V[Exclude<keyof V, K>], undefined>] extends [never]
              ? [V[K]] extends [NonNullable<ArgValue<F[K]>>]
                ? never
                : true
              : true
            : true
      : never
    : true
  : never;
type OneOfError<R, F> = R extends unknown
  ? F extends unknown
    ? [InputMapError<F>] extends [never]
      ? [BadOneOf<F>] extends [never]
        ? [OneOfVariantError<DeclaredInput<R>, F>] extends [never]
          ? Equal<DeclaredInput<R>, OneOf<InputShape<F>>> extends true
            ? never
            : Error<'OneOf input must be an exclusive union'>
          : Error<'OneOf input must be an exclusive union'>
        : Error<`OneOf fields must be nullable without defaults: ${Extract<BadOneOf<F>, string>}`>
      : InputMapError<F>
    : never
  : never;
type CheckOneOf<R, F> = 0 extends 1 & F
  ? unknown
  : [OneOfError<R, F>] extends [never]
    ? unknown
    : OneOfError<R, F>;
type EnumNames<R> = RefOf<R> extends EnumRef<string, infer V> ? V : never;
type EnumValue<N extends string = string> =
  | N
  | {
      readonly name: N;
      readonly description?: string;
      readonly deprecationReason?: string;
      readonly value?: never;
    };
type EnumName<V> = V extends { readonly name: infer N extends string } ? N : V;
type EnumNamesOf<V extends readonly EnumValue[]> = { [K in keyof V]: EnumName<V[K]> };
type EnumError<R, V extends readonly string[]> = V extends unknown
  ? V extends readonly []
    ? Error<'Enums must define at least one value'>
    : Exclude<EnumNames<R>, V[number]> extends never
      ? number extends V['length']
        ? Error<'Enum values must be a literal tuple'>
        : TupleUnique<V>
      : Error<`Missing enum values: ${Exclude<EnumNames<R>, V[number]>}`>
  : never;
type EnumCheck<R, V extends readonly string[]> = [EnumError<R, V>] extends [never]
  ? unknown
  : EnumError<R, V>;
// NOTE(@kitten): Infinite template names are index signatures, not required keys.
type TupleUnique<T extends readonly string[], Seen = never> = T extends readonly [
  infer H extends string,
  ...infer Rest extends readonly string[],
]
  ? {} extends Record<H, never>
    ? Error<'Enum values must be single literals'>
    : [H] extends [never]
      ? Error<'Enum values must be single literals'>
      : IsUnion<H> extends true
        ? Error<'Enum values must be single literals'>
        : H extends Seen
          ? Error<`Duplicate enum value: ${H}`>
          : TupleUnique<Rest, Seen | H>
  : never;
type CheckOutputMembers<M extends readonly unknown[]> =
  Extract<PriorMeta<M[number]>, { readonly role: 'subscription' }> extends never
    ? unknown
    : Error<'Subscription types cannot be ordinary output types'>;
type InvalidFields<F, Mode> = {
  [K in keyof F]: F[K] extends FieldDefinition<any, any, infer M, any>
    ? M extends Mode
      ? never
      : K
    : K;
}[keyof F];
type CheckFields<F, Mode> = string extends keyof F
  ? unknown
  : [InvalidFields<F, Mode>] extends [never]
    ? unknown
    : Error<`Fields require builder declarations: ${Extract<InvalidFields<F, Mode>, string>}`>;
type BadInterfaces<R, I extends readonly unknown[]> = {
  [K in keyof I]: Model<RefOf<R>> extends Model<RefOf<I[K]>> ? never : RefNames<RefOf<I[K]>>;
}[number];
type CheckInterfaceTuple<I extends readonly unknown[]> = number extends I['length']
  ? Error<'Interfaces must be a finite literal tuple'>
  : unknown;
type CheckInterfaces<R, I extends readonly unknown[]> = CheckInterfaceTuple<I> &
  ([BadInterfaces<R, I>] extends [never]
    ? unknown
    : Error<`Backing model does not implement interface: ${BadInterfaces<R, I>}`>);
type UniqueUnionMembers<M extends readonly unknown[], Seen = never> = number extends M['length']
  ? unknown
  : M extends readonly [infer H, ...infer Rest]
    ? RefNames<RefOf<H>> extends infer N extends string
      ? SingletonName<N> extends true
        ? N extends Seen
          ? Error<`Duplicate union member: ${N}`>
          : UniqueUnionMembers<Rest, Seen | N>
        : UniqueUnionMembers<Rest, Seen>
      : never
    : unknown;
type UnionTypename<R> =
  Model<R> extends { readonly __typename: infer N extends string }
    ? string extends N
      ? string
      : N
    : string;
type UnionResolution<R, Members extends readonly unknown[]> = [UnionTypename<R>] extends [
  GuaranteedNames<Members>,
]
  ? unknown
  : { readonly resolveType: {} };
type UnionModels<R, M extends readonly unknown[]> =
  Equal<Model<RefOf<R>>, Model<RefOf<M[number]>>> extends true
    ? unknown
    : Error<'Union members must exactly cover its model'>;
type Key<R> =
  RefOf<R> extends {
    loader: LoaderHandle<infer K, any, any>;
  }
    ? K
    : never;
type Loaded<V> = Exclude<NonNullable<Awaited<V>>, FieldFailure>;
type LoadedCheck<V> = [Loaded<V>] extends [never]
  ? Error<'Loader rows must be objects'>
  : Loaded<V> extends object
    ? [Extract<Loaded<V>, LazyValue<any, any, any>>] extends [never]
      ? unknown
      : Error<'Loader rows must be objects'>
    : Error<'Loader rows must be objects'>;
type KeyConfig<R> =
  Key<R> extends string | number
    ? {
        readonly isKey?: (value: Key<R> | Model<RefOf<R>>) => value is Key<R>;
      }
    : {
        readonly isKey: (value: Key<R> | Model<RefOf<R>>) => value is Key<R>;
      };
type Discriminants<K, M> = {
  [P in keyof K & keyof M]: [K[P] & M[P]] extends [never] ? P : never;
}[keyof K & keyof M];
type KeyOverlap<R> =
  Key<R> extends Model<RefOf<R>>
    ? Error<'Loadable key overlaps model'>
    : Model<RefOf<R>> extends Key<R>
      ? Error<'Loadable key overlaps model'>
      : Key<R> extends string | number | bigint | boolean | symbol
        ? unknown
        : [Discriminants<Key<R>, Model<RefOf<R>>>] extends [never]
          ? Error<'Composite keys and models require incompatible discriminants'>
          : unknown;
/** A native schema with its root value, resolvers, scalar hooks and object loaders. */
export type BuilderBundle<C> = Readonly<{
  schema: Schema;
  root: unknown;
  plainResolvers?: NonNullable<ResolverOptions<C>['plainResolvers']>;
  resolvers?: NonNullable<ResolverOptions<C>['resolvers']>;
  batchResolvers?: NonNullable<ResolverOptions<C>['batchResolvers']>;
  abstractResolvers?: NonNullable<ResolverOptions<C>['abstractResolvers']>;
  subscribeResolvers?: NonNullable<ExecutionRequest<C>['subscribeResolvers']>;
  scalars?: ReadonlyMap<string, ScalarHooks>;
  objectLoaders?: Readonly<Record<string, ObjectLoader<C>>>;
}>;
/** Factories for types and fields that share a context type and feature settings. */
export interface Builder<C, P extends boolean = false> {
  readonly string: StringRef;
  readonly id: IDRef;
  readonly int: IntRef;
  readonly float: FloatRef;
  readonly boolean: BooleanRef;
  nonNull<const T extends NullableTypeUse>(type: T): NonNullRef<ReadonlyUse<T>>;
  objectRef<M>(
    ...args: [] | [name: Error<"Use t.objectRef<Model>()('Name')">]
  ): <const N extends string>(name: N & Literal<N>) => ObjectRef<N, M>;
  objectRef<const N extends string, K, V>(
    name: N & Literal<N>,
    loader: LoaderHandle<K, C, V> & LoadedCheck<V>,
  ): LoadableObjectRef<N, Loaded<V> & object, K, C, V>;
  interfaceRef<M extends object>(): <const N extends string>(
    name: N & Literal<N>,
  ) => InterfaceRef<N, M>;
  unionRef<M extends object>(): <const N extends string>(name: N & Literal<N>) => UnionRef<N, M>;
  inputRef<I>(): <const N extends string>(name: N & Literal<N>) => InputRef<N, I>;
  enumRef<V extends string>(): <const N extends string>(name: N & Literal<N>) => EnumRef<N, V>;
  scalarRef<I, R = I, O = R>(): <const N extends string>(
    name: N & Literal<N>,
  ) => ScalarRef<N, I, R, O>;
  loader<K, V, Q = K>(options: LoaderOptions<K, C, V, Q>): LoaderHandle<K, C, V>;
  readonly arg: InputField;
  object<
    const R extends Ordinary,
    const F extends FieldMap,
    const I extends readonly Like<'interface'>[] = readonly [],
  >(
    ref: R,
    config: ObjConfig<NoInfer<R>, F, I, C, P> &
      NoInfer<
        CheckObject<R, F, P, C> &
          CheckContexts<R, C> &
          CheckFieldSources<R, F, C, P> &
          CheckFields<F, 'default' | 'resolve' | 'batch'> &
          Duplicate<R, F> &
          CheckInterfaces<R, I> &
          (RefOf<R> extends {
            readonly loader: unknown;
          }
            ? Error<'Use loadableObject with loader-backed refs'>
            : unknown)
      >,
  ): Def<R, F, I, 'object', C>;
  readonly objectType: Builder<C, P>['object'];
  readonly queryType: Builder<C, P>['object'];
  readonly mutationType: Builder<C, P>['object'];
  loadableObject<
    const R extends Like<'object'> &
      (
        | {
            readonly loader: LoaderHandle<any, C, any>;
          }
        | (AnyDefinition &
            DefinitionView<
              {
                readonly loader: LoaderHandle<any, C, any>;
              } & AnyRef
            >)
      ),
    const F extends FieldMap,
    const I extends readonly Like<'interface'>[] = readonly [],
  >(
    ref: R,
    config: ObjConfig<NoInfer<R>, F, I, C, P> &
      KeyConfig<R> &
      KeyOverlap<R> &
      NoInfer<
        CheckObject<R, F, P, C> &
          CheckContexts<R, C> &
          CheckFieldSources<R, F, C, P> &
          Duplicate<R, F> &
          CheckFields<F, 'default' | 'resolve' | 'batch'> &
          CheckInterfaces<R, I>
      >,
  ): Def<R, F, I, 'loadable', C>;
  interface<
    const R extends Like<'interface'>,
    const F extends InterfaceMap,
    const I extends readonly Like<'interface'>[] = readonly [],
    const RN extends string = never,
  >(
    ref: R,
    config: RawOptions & {
      readonly fields: (f: Readonly<InterfaceFieldBuilder<P>>) => F;
      readonly interfaces?: I;
      readonly resolveType?: (
        value: Model<RefOf<R>>,
        ctx: C,
        field: ResolverField,
      ) => PromiseOrValue<RN | null | undefined>;
      readonly description?: string;
    } & NoInfer<
        Duplicate<R, F> &
          CheckInterfaceTuple<I> &
          CheckContexts<R, C> &
          CheckFields<F, 'declaration'> &
          CheckFieldSources<R, F, C, P> &
          ([RN | PriorResolveNames<R>] extends [never]
            ? Model<RefOf<R>> extends {
                readonly __typename: string;
              }
              ? unknown
              : Error<'Interface requires resolveType or literal __typename'>
            : unknown)
      >,
  ): Definition<
    RefOf<R>,
    Deps<R> | FieldUses<F> | RefOf<I[number]>,
    Prior<R> & F,
    {
      readonly interfaces: JoinedInterfaces<R, I>;
      readonly resolveNames: RN | PriorResolveNames<R>;
      readonly role: 'interface';
      readonly context: (ctx: C) => void;
    }
  >;
  readonly interfaceType: Builder<C, P>['interface'];
  union<
    const R extends RefOfKind<'union'>,
    const Members extends readonly Like<'object'>[],
    const RN extends RefNames<RefOf<Members[number]>> = RefNames<RefOf<Members[number]>>,
  >(
    ref: R,
    config: RawOptions & {
      readonly types: Members;
      readonly resolveType?: (
        value: Model<RefOf<R>>,
        ctx: C,
        field: ResolverField,
      ) => PromiseOrValue<RN | null | undefined>;
      readonly description?: string;
    } & UnionResolution<R, Members> &
      NoInfer<
        UnionModels<R, Members> &
          CheckOutputMembers<Members> &
          UniqueUnionMembers<Members> &
          (Members extends readonly [] ? Error<'Unions must define at least one member'> : unknown)
      >,
  ): Definition<
    RefOf<R>,
    RefOf<Members[number]>,
    Members,
    {
      readonly role: 'union';
      readonly context: (ctx: C) => void;
    }
  >;
  readonly unionType: Builder<C, P>['union'];
  enum<const R extends RefOfKind<'enum'>, const V extends readonly EnumValue<EnumNames<R>>[]>(
    ref: R,
    config: RawOptions & {
      readonly values: V;
      readonly description?: string;
    } & EnumCheck<R, EnumNamesOf<V>>,
  ): Definition<
    RefOf<R>,
    never,
    EnumNamesOf<V>,
    {
      readonly role: 'enum';
    }
  >;
  readonly enumType: Builder<C, P>['enum'];
  input<const R extends RefOfKind<'input'>, const Make extends (f: Readonly<InputBuilder>) => any>(
    ref: R,
    config: RawOptions & {
      readonly fields: Make;
      readonly oneOf?: false;
      readonly description?: string;
    } & NoInfer<CheckInput<R, ReturnType<Make>>>,
  ): Definition<
    RefOf<R>,
    InputUses<ReturnType<Make>>,
    ReturnType<Make>,
    {
      readonly oneOf: false;
    }
  >;
  input<const R extends RefOfKind<'input'>, const Make extends (f: Readonly<InputBuilder>) => any>(
    ref: R,
    config: RawOptions & {
      readonly fields: Make;
      readonly oneOf: true;
      readonly description?: string;
    } & NoInfer<CheckOneOf<R, ReturnType<Make>>>,
  ): Definition<
    RefOf<R>,
    InputUses<ReturnType<Make>>,
    ReturnType<Make>,
    {
      readonly oneOf: true;
    }
  >;
  readonly inputType: Builder<C, P>['input'];
  scalar<const R extends RefOfKind<'scalar'>>(
    ref: R,
    config: RawOptions & {
      readonly coerceInput?: (raw: unknown) => InputOf<RefOf<R>> | undefined;
      readonly coerceLiteral?: (
        literal: Value,
        variables: ValueMap,
      ) => InputOf<RefOf<R>> | undefined;
      readonly coerceResult?: (
        value: ResultOf<RefOf<R>>,
      ) => RefOf<R>[typeof refDomains]['serialized'] | undefined;
      readonly specifiedByURL?: string;
      readonly description?: string;
    },
  ): Definition<
    RefOf<R>,
    never,
    never,
    {
      readonly role: 'scalar';
    }
  >;
  readonly scalarType: Builder<C, P>['scalar'];
  subscription<const R extends SubscriptionRoot, const F extends SubscriptionMap>(
    ref: R,
    config: RawOptions & {
      readonly fields: (f: Readonly<SubscriptionFieldBuilder<Model<RefOf<R>>, C, P>>) => F;
      readonly description?: string;
    } & NoInfer<
        Duplicate<R, F> &
          CheckContexts<R, C> &
          CheckFields<F, 'subscription' | 'subscriptionDefault'> &
          CheckObject<R, F, P, C> &
          CheckFieldSources<R, F, C, P> &
          (RefOf<R> extends { readonly loader: unknown }
            ? Error<'Subscription roots cannot use loader-backed refs'>
            : unknown)
      >,
  ): Definition<
    RefOf<R>,
    Deps<R> | FieldUses<F>,
    Prior<R> & F,
    {
      readonly role: 'subscription';
      readonly context: (ctx: C) => void;
    }
  >;
  readonly subscriptionType: Builder<C, P>['subscription'];
  schema<
    const Q extends ObjectDefinition,
    const T extends readonly AnyDefinition[],
    const M extends ObjectDefinition | undefined = undefined,
    const S extends SubscriptionDefinition | undefined = undefined,
  >(
    options: RawOptions & {
      readonly query: Q;
      readonly mutation?: M;
      readonly subscription?: S;
      readonly types: T;
      readonly description?: string;
    } & RootOption<RootModel<Q, M, S>> &
      Complete<Q | M | S | T[number]> &
      CheckContexts<Q | M | S | T[number], C> &
      CheckRootNames<Q, M, S> &
      (number extends T['length'] ? Error<'schema types must be a literal tuple'> : unknown),
  ): BuilderBundle<C>;
}
/** Feature settings for schemas produced by a builder. */
export interface BuilderOptions {
  readonly features?: FeatureSettings;
}
