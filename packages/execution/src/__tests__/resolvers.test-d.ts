import { expectTypeOf } from 'vitest';
import type { BatchResolver, FieldResolver, PlainFieldResolver } from '../index';

type Inputs = { config: { ids: number[]; limit: number } };
type Context = { reads: number };

const resolve: FieldResolver<unknown, Inputs, Context> = (_parent, args, context, field) => {
  expectTypeOf(args).toEqualTypeOf<typeof field.args>();
  expectTypeOf(args.config.ids).toEqualTypeOf<readonly number[]>();
  // @ts-expect-error
  args.config.limit++;
  // @ts-expect-error
  field.args.config.ids.push(2);
  context.reads++;
  return [...args.config.ids];
};
expectTypeOf(resolve).toBeFunction();
expectTypeOf<Parameters<PlainFieldResolver<unknown, Inputs, Context>>[1]>().toEqualTypeOf<
  Parameters<typeof resolve>[1]
>();
expectTypeOf<Parameters<BatchResolver<Context, Inputs>>[0]['args']>().toEqualTypeOf<
  Parameters<typeof resolve>[1]
>();
