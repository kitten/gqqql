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
declare const fieldData: unique symbol;
declare const inputData: unique symbol;
type RefKind = 'object' | 'interface' | 'union' | 'enum' | 'input' | 'scalar';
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
export type ObjectRef<N extends string, M> = NamedRef<'object', N, M, never, M, never>;
export type InterfaceRef<N extends string, M extends object> = NamedRef<'interface', N, M, never, M, never>;
export type UnionRef<N extends string, M extends object> = NamedRef<'union', N, M, never, M, never>;
export type EnumRef<N extends string, V extends string> = NamedRef<'enum', N, never, V, V, V>;
export type InputRef<N extends string, I> = NamedRef<'input', N, never, I, never, never>;
export type ScalarRef<N extends string, I, R = I, O = R> = NamedRef<'scalar', N, never, I, R, O>;
export type LoadableObjectRef<N extends string, M extends object, K, C, V> = NamedRef<
  'object',
  N,
  M,
  never,
  M | K,
  never
> & {
  readonly loader: LoaderHandle<K, C, V>;
};
type AnyRef = NamedRef<RefKind, string, any, any, any, any>;
type NullableTypeUse = AnyRef | readonly [TypeUse];
type SnapshotUse<T extends TypeUse> = T extends readonly [infer U extends TypeUse]
  ? readonly [SnapshotUse<U>]
  : T;
export interface NonNullRef<T extends NullableTypeUse = NullableTypeUse> {
  readonly type: T;
  readonly [nonNullTag]: true;
}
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
  ?
      | (Iterable<ResolveOutput<I, P, C>> & object)
      | ([P] extends [true] ? AsyncIterable<ResolveOutput<I, P, C>> : never)
  : T extends AnyRef
    ? T['kind'] extends 'interface' | 'union'
      ? ResultOf<T> & object
      : ResultOf<T>
    : never;
export type Output<T, P extends boolean = false, C = unknown> =
  T extends NonNullRef<infer I> ? NonNullable<OutputBase<I, P, C>> : Maybe<OutputBase<T, P, C>>;
type Completion<V, C> =
  | V
  | FieldFailure
  | PromiseLike<Completion<V, C>>
  | LazyValue<any, C, Completion<V, C>>;
export type ResolveOutput<T, P extends boolean = false, C = unknown> = Completion<
  Output<T, P, C>,
  C
>;
type InputBase<T> = T extends readonly [infer I]
  ? readonly Input<I>[]
  : T extends AnyRef
    ? InputOf<T>
    : never;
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
type CheckArgs<T> = T extends {
  readonly '~error': string;
}
  ? [error: T]
  : [];
type Error<Message extends string> = {
  readonly '~error': Message;
};
type Literal<N extends string> = string extends N ? Error<'Type name must be a literal'> : unknown;
type CheckOuter<T, N extends boolean> = boolean extends N
  ? Error<'nonNull must be a literal boolean'>
  : N extends true
    ? T extends NonNullRef
      ? Error<'Type is already non-null'>
      : unknown
    : unknown;
export interface Definition<R, Uses, Signatures, Metadata = {}> {
  readonly ref: R;
  readonly [definitionData]: {
    readonly uses: Uses;
    readonly signatures: Signatures;
    readonly metadata: Metadata;
  };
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
};
type BadArgs<A> = {
  [K in keyof A]: A[K] extends InputDefinition<unknown, boolean> ? never : K;
}[keyof A];
type CheckArgMap<A> = string extends keyof A
  ? unknown
  : [BadArgs<A>] extends [never]
    ? unknown
    : Error<'Arguments require t.arg declarations'>;
type RawOptions = {
  readonly [refDomains]?: never;
  readonly [nonNullTag]?: never;
  readonly [definitionData]?: never;
  readonly [fieldData]?: never;
  readonly [inputData]?: never;
};
type Base<T, A extends ArgMap, N extends boolean> = CheckArgMap<A> & RawOptions & {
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
type ExternalBase<T> = T extends readonly [infer I]
  ? readonly External<I>[]
  : T extends StringRef | IDRef | IntRef | FloatRef | BooleanRef
    ? InputOf<T>
    : T extends EnumRef<string, infer V>
      ? V
      : never;
type External<T> = 0 extends 1 & T
  ? never
  : T extends NonNullRef<infer I>
    ? NonNullable<ExternalBase<I>>
    : [ExternalBase<T>] extends [never]
      ? never
      : ExternalBase<T> | null;
type InputOptions<T, N extends boolean> = RawOptions & {
  readonly type: T;
  readonly nonNull?: N;
  readonly description?: string;
};
type NoDefault = {
  readonly default?: never;
  readonly defaultLiteral?: never;
};
type LiteralDefault<T, N extends boolean> =
  Apply<T, N> extends NonNullRef
    ? Exclude<ConstValue, { readonly kind: typeof Kind.Null }>
    : ConstValue;
interface InputField {
  <const T extends InputTypeUse, const N extends boolean = false>(
    options: InputOptions<T, N> & NoDefault & CheckOuter<T, N>,
  ): InputDefinition<Apply<T, N>, false>;
  <const T extends InputTypeUse, const N extends boolean = false, const D = unknown>(
    options: InputOptions<T, N> & {
      readonly default: D;
      readonly defaultLiteral?: never;
    } & CheckOuter<T, N>,
    ...check: CheckArgs<
      [D] extends [External<Apply<NoInfer<T>, NoInfer<N>>>]
        ? unknown
        : Error<'Invalid default for declared input type'>
    >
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
    options?: Omit<InputOptions<R, N>, 'type'> & NoDefault & CheckOuter<R, N>,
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
export interface InputBuilder {
  readonly field: InputField;
  readonly string: ScalarInput<StringRef>;
  readonly id: ScalarInput<IDRef>;
  readonly int: ScalarInput<IntRef>;
  readonly float: ScalarInput<FloatRef>;
  readonly boolean: ScalarInput<BooleanRef>;
}
type SubBase<M, C, T, A extends ArgMap, E, N extends boolean> = Base<T, A, N> & {
  readonly subscribe: (
    root: M,
    args: Arguments<Args<A>>,
    ctx: C,
    field: ResolverField<Args<A>>,
  ) => PromiseOrValue<AsyncIterable<E>>;
};
export interface SubscriptionFieldBuilder<M, C, P extends boolean = false> {
  subscription<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    E = unknown,
    const N extends boolean = false,
  >(
    options: SubBase<M, C, T, A, E, N> & {
      readonly resolve: Plain<NoInfer<E>, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver: true;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'subscription', E, M, C, P>;
  subscription<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    E = unknown,
    const N extends boolean = false,
  >(
    options: SubBase<M, C, T, A, E, N> & {
      readonly resolve: Rich<NoInfer<E>, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver?: false;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'subscription', E, M, C, P>;
  subscription<
    const T extends OutputTypeUse,
    const A extends ArgMap = {},
    E = unknown,
    const N extends boolean = false,
  >(
    options: SubBase<M, C, T, A, E, N> & {
      readonly resolve: Plain<NoInfer<E>, Args<A>, C, Apply<T, N>, P>;
      readonly plainResolver: boolean;
    } & CheckOuter<T, N>,
  ): FieldDefinition<Apply<T, N>, A, 'subscription', E, M, C, P>;
}
type RefOf<R> = R extends {
  readonly ref: infer T;
  readonly [definitionData]: unknown;
}
  ? T
  : R;
type Prior<R> = R extends {
  readonly [definitionData]: {
    readonly signatures: infer F;
  };
}
  ? F
  : {};
type Deps<R> = R extends {
  readonly [definitionData]: {
    readonly uses: infer U;
  };
}
  ? U
  : never;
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
type InputMap = Readonly<Record<string, unknown>>;
type AnyDefinition = Definition<AnyRef, any, any, any>;
type Like<K extends RefKind> =
  | NamedRef<K, string, any, any, any, any>
  | Definition<NamedRef<K, string, any, any, any, any>, any, any, any>;
type Ordinary =
  | ObjectRef<string, any>
  | Definition<
      ObjectRef<string, any>,
      any,
      any,
      {
        readonly role: 'object';
        readonly interfaces: readonly any[];
      }
    >;
type SubscriptionRoot =
  | ObjectRef<string, any>
  | Definition<ObjectRef<string, any>, any, any, { readonly role: 'subscription' }>;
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
type DefaultPropertyError<M, Field, K extends PropertyKey, P extends boolean, C> =
  Field extends FieldDefinition<infer T, infer A, 'default'>
    ? [M] extends [object]
      ? K extends keyof M
        ? DefaultPropertyVariantError<M[K], M, T, A, P, C>
        : true
      : true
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
  readonly fields: (f: FieldBuilder<Model<RefOf<R>>, C, P>) => F;
  readonly interfaces?: I;
  readonly description?: string;
};
type PriorMeta<R> = R extends { readonly [definitionData]: { readonly metadata: infer Meta } }
  ? Meta
  : {};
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
  ? Equal<U, B> extends true ? B : never
  : never;
type Missing<D, U = Uses<D>> = U extends AnyRef
  ? [ExactBuiltin<U>] extends [never]
    ? [Matching<U, D>] extends [never] ? U['name'] : never
    : never
  : never;
type Implementers<D, N> =
  D extends Definition<infer R, any, any, infer Meta>
    ? Meta extends {
        readonly interfaces: infer I extends readonly unknown[];
      }
      ? N extends (RefOf<I[number]> extends infer IR extends AnyRef ? IR['name'] : never)
        ? R extends NamedRef<'object', string, any, any, any, any>
          ? R
          : never
        : never
      : never
    : never;
type RefNames<R> = R extends AnyRef ? R['name'] : never;
type InterfaceErrors<D, All = D> =
  D extends Definition<infer R, any, any, infer Meta>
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
type Complete<D> = [SameNameConflicts<AllRefs<D>>] extends [never]
  ? [Missing<D>] extends [never]
    ? [InterfaceErrors<D>] extends [never]
      ? unknown
      : Error<`Invalid interface resolution: ${Extract<InterfaceErrors<D>, string>}`>
    : Error<`Types referenced but missing from schema({ types }): ${Extract<Missing<D>, string>}`>
  : Error<`Incompatible refs with the same name: ${Extract<SameNameConflicts<AllRefs<D>>, string>}`>;
type ContextErrors<D, C> =
  D extends Definition<infer R, any, any, infer Meta>
    ? Meta extends { readonly context: (ctx: infer Required) => void }
      ? C extends Required
        ? never
        : RefNames<R>
      : never
    : never;
type CheckContexts<D, C> = [ContextErrors<D, C>] extends [never]
  ? unknown
  : Error<`Schema context does not satisfy definitions: ${Extract<ContextErrors<D, C>, string>}`>;
type RootModel<Q, M, S> = Model<RefOf<Q>> &
  (M extends undefined ? unknown : Model<RefOf<M>>) &
  (S extends undefined ? unknown : Model<RefOf<S>>);
type RootOption<R> = {} extends R
  ? {
      readonly root?: R;
    }
  : {
      readonly root: R;
    };
type InputShape<F extends InputMap> = Args<F>;
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type DeclaredInput<R> = RefOf<R> extends AnyRef ? InputOf<RefOf<R>> : never;
type CheckInput<R, F extends InputMap> = string extends keyof F
  ? unknown
  : Equal<keyof DeclaredInput<R>, keyof F> extends true
    ? Equal<DeclaredInput<R>, InputShape<F>> extends true
      ? unknown
      : Error<'Input fields do not match declared input shape'>
    : Error<'Input field names do not match declared input shape'>;
type OneOfShape<F extends InputMap> = {
  [K in keyof F]: {
    [J in K]: NonNullable<ArgValue<F[J]>>;
  } & {
    [J in Exclude<keyof F, K>]?: never;
  };
}[keyof F];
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
type OneOfVariantError<V, F extends InputMap> = V extends unknown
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
type CheckOneOf<R, F extends InputMap> = string extends keyof F
  ? unknown
  : [BadOneOf<F>] extends [never]
    ? [OneOfVariantError<DeclaredInput<R>, F>] extends [never]
      ? Equal<DeclaredInput<R>, OneOfShape<F>> extends true
        ? unknown
        : Error<'OneOf input must be an exclusive union'>
      : Error<'OneOf input must be an exclusive union'>
    : Error<'OneOf fields must be nullable without defaults'>;
type EnumNames<R> = RefOf<R> extends EnumRef<string, infer V> ? V : never;
type EnumError<R, V extends readonly string[]> = V extends unknown
  ? Exclude<EnumNames<R>, V[number]> extends never
    ? number extends V['length']
      ? Error<'Enum values must be a literal tuple'>
      : TupleUnique<V>
    : Error<'Enum values must cover the declared names'>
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
          ? Error<'Duplicate enum value'>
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
  [K in keyof I]: Model<RefOf<R>> extends Model<RefOf<I[K]>> ? never : K;
}[number];
type CheckInterfaces<R, I extends readonly unknown[]> = [BadInterfaces<R, I>] extends [never]
  ? unknown
  : Error<'Backing model does not implement every interface model'>;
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
export interface Builder<C, P extends boolean = false> {
  readonly string: StringRef;
  readonly id: IDRef;
  readonly int: IntRef;
  readonly float: FloatRef;
  readonly boolean: BooleanRef;
  nonNull<const T extends NullableTypeUse>(type: T): NonNullRef<SnapshotUse<T>>;
  objectRef<M>(): <const N extends string>(name: N & Literal<N>) => ObjectRef<N, M>;
  objectRef<const N extends string, K, V>(
    name: N & Literal<N>,
    loader: LoaderHandle<K, C, V> & LoadedCheck<V>,
  ): LoadableObjectRef<N, Loaded<V> & object, K, C, V>;
  interfaceRef<M extends object>(): <const N extends string>(name: N & Literal<N>) => InterfaceRef<N, M>;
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
    config: ObjConfig<NoInfer<R>, F, I, C, P>,
    ...check: CheckArgs<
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
    >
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
        | Definition<
            {
              readonly loader: LoaderHandle<any, C, any>;
            } & AnyRef,
            any,
            any,
            any
          >
      ),
    const F extends FieldMap,
    const I extends readonly Like<'interface'>[] = readonly [],
  >(
    ref: R,
    config: ObjConfig<NoInfer<R>, F, I, C, P> & KeyConfig<R> & KeyOverlap<R>,
    ...check: CheckArgs<
      CheckObject<R, F, P, C> &
        CheckContexts<R, C> &
        CheckFieldSources<R, F, C, P> &
        Duplicate<R, F> &
        CheckFields<F, 'default' | 'resolve' | 'batch'> &
        CheckInterfaces<R, I>
    >
  ): Def<R, F, I, 'loadable', C>;
  interface<
    const R extends Like<'interface'>,
    const F extends InterfaceMap,
    const I extends readonly Like<'interface'>[] = readonly [],
    const RN extends string = never,
  >(
    ref: R,
    config: RawOptions & {
      readonly fields: (f: InterfaceFieldBuilder<P>) => F;
      readonly interfaces?: I;
      readonly resolveType?: (
        value: Model<RefOf<R>>,
        ctx: C,
        field: ResolverField,
      ) => PromiseOrValue<RN | null | undefined>;
      readonly description?: string;
    },
    ...check: CheckArgs<
      Duplicate<R, F> &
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
    >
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
  union<const R extends Like<'union'>, const Members extends readonly Like<'object'>[]>(
    ref: R,
    config: RawOptions & {
      readonly types: Members;
      readonly resolveType: (
        value: Model<RefOf<R>>,
        ctx: C,
        field: ResolverField,
      ) => PromiseOrValue<RefOf<Members[number]>['name'] | null | undefined>;
      readonly description?: string;
    },
    ...check: CheckArgs<UnionModels<R, Members> & CheckOutputMembers<Members>>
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
  enum<const R extends Like<'enum'>, const V extends readonly EnumNames<R>[]>(
    ref: R,
    config: RawOptions & {
      readonly values: V;
      readonly description?: string;
    } & EnumCheck<R, V>,
  ): Definition<
    RefOf<R>,
    never,
    V,
    {
      readonly role: 'enum';
    }
  >;
  readonly enumType: Builder<C, P>['enum'];
  input<const R extends Like<'input'>, const F extends Record<string, unknown>>(
    ref: R,
    config: RawOptions & {
      readonly fields: (f: InputBuilder) => F;
      readonly oneOf?: false;
      readonly description?: string;
    },
    ...check: CheckArgs<CheckInput<R, F>>
  ): Definition<
    RefOf<R>,
    InputUses<F>,
    F,
    {
      readonly oneOf: false;
    }
  >;
  input<const R extends Like<'input'>, const F extends Record<string, unknown>>(
    ref: R,
    config: RawOptions & {
      readonly fields: (f: InputBuilder) => F;
      readonly oneOf: true;
      readonly description?: string;
    },
    ...check: CheckArgs<CheckOneOf<R, F>>
  ): Definition<
    RefOf<R>,
    InputUses<F>,
    F,
    {
      readonly oneOf: true;
    }
  >;
  readonly inputType: Builder<C, P>['input'];
  scalar<const R extends Like<'scalar'>>(
    ref: R,
    config: RawOptions & {
      readonly coerceInput: (raw: unknown) => InputOf<RefOf<R>>;
      readonly coerceLiteral: (literal: Value, variables: ValueMap) => InputOf<RefOf<R>>;
      readonly coerceResult: (
        value: ResultOf<RefOf<R>>,
      ) => RefOf<R>[typeof refDomains]['serialized'];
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
      readonly fields: (f: SubscriptionFieldBuilder<Model<RefOf<R>>, C, P>) => F;
      readonly description?: string;
    },
    ...check: CheckArgs<
      Duplicate<R, F> &
        CheckContexts<R, C> &
        CheckFields<F, 'subscription'> &
        CheckFieldSources<R, F, C, P> &
        (RefOf<R> extends { readonly loader: unknown }
          ? Error<'Subscription roots cannot use loader-backed refs'>
          : unknown)
    >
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
    const Q extends Definition<
      ObjectRef<string, any>,
      any,
      any,
      {
        readonly role: 'object';
        readonly interfaces: readonly any[];
      }
    >,
    const T extends readonly AnyDefinition[],
    const M extends
      | Definition<
          ObjectRef<string, any>,
          any,
          any,
          {
            readonly role: 'object';
            readonly interfaces: readonly any[];
          }
        >
      | undefined = undefined,
    const S extends
      | Definition<
          ObjectRef<string, any>,
          any,
          any,
          {
            readonly role: 'subscription';
          }
        >
      | undefined = undefined,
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
      (number extends T['length'] ? Error<'schema types must be a literal tuple'> : unknown),
  ): BuilderBundle<C>;
}
export interface BuilderOptions {
  readonly features?: FeatureSettings;
}
