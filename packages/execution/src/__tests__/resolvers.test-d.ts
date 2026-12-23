import { expectTypeOf } from 'vitest';
import {
  getSelection,
  type BatchResolver,
  type FieldResolver,
  type PlainFieldResolver,
  type ResolverSelection,
} from '../index';

type Inputs = { config: { ids: number[]; limit: number } };
type Context = { reads: number };

const resolve: FieldResolver<unknown, Inputs, Context> = (_parent, args, context, field) => {
  expectTypeOf(args).toEqualTypeOf<typeof field.args>();
  expectTypeOf(args.config.ids).toEqualTypeOf<readonly number[]>();
  // @ts-expect-error
  args.config.limit++;
  // @ts-expect-error
  field.args.config.ids.push(2);
  const selection = getSelection(field);
  expectTypeOf(selection).toEqualTypeOf<ResolverSelection>();
  // @ts-expect-error
  field.selection;
  // @ts-expect-error
  selection.has = () => true;
  // @ts-expect-error
  selection.names().push('name');
  for (const entry of selection) {
    expectTypeOf(entry).toEqualTypeOf<readonly [string, ResolverSelection]>();
    // @ts-expect-error
    entry[0] = 'alias';
  }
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

expectTypeOf(getSelection).toBeCallableWith({} as Parameters<BatchResolver<Context, Inputs>>[0]);
expectTypeOf<ReturnType<ResolverSelection['names']>>().toEqualTypeOf<readonly string[]>();
expectTypeOf<ReturnType<ResolverSelection['forType']>>().toEqualTypeOf<ResolverSelection>();
expectTypeOf<ReturnType<ResolverSelection['at']>>().toEqualTypeOf<ResolverSelection>();
