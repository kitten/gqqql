import { Kind, type TypeRef } from '@gqqql/ast';
import type { InputType, Object as ObjectType } from '@gqqql/schema';
import { collectFields, type FieldPlan, type OperationPlan, type SelectionScope } from './plan';

type Leaf = Extract<InputType, { kind: typeof Kind.ScalarType | typeof Kind.EnumType }>;

export const enum OutputKind { List, Object, Boolean, ID, Int, String, Leaf }

export type Output =
  | { readonly kind: OutputKind.List; readonly required: boolean; readonly item: Output }
  | { readonly kind: OutputKind.Object; readonly required: boolean; readonly fields: readonly Instruction[] }
  | { readonly kind: OutputKind.Leaf; readonly required: boolean; readonly leaf: Leaf }
  | { readonly kind: OutputKind.Boolean | OutputKind.ID | OutputKind.Int | OutputKind.String; readonly required: boolean };

export interface Instruction {
  readonly name: string;
  readonly key: string;
  readonly coordinate: string;
  readonly output: Output;
}

function fieldsFor(plan: OperationPlan, scope: SelectionScope, type: ObjectType): readonly Instruction[] | undefined {
  if (scope.sets.length !== 1 || type.name.startsWith('__')) return;
  const set = scope.sets[0];
  if (set.selections.some(selection => selection.kind !== Kind.Field || selection.directives.length !== 0)) return;
  const fields = collectFields(plan, scope, type, {});
  if (fields.length !== set.selections.length) return;
  const program: Instruction[] = [];
  for (const field of fields) {
    if (!field.coordinate || field.definition.arguments.length !== 0) return;
    const output = compile(plan, field, field.definition.type);
    if (!output) return;
    program.push({ name: field.name, key: field.responseKey, coordinate: field.coordinate, output });
  }
  return program;
}

function compile(plan: OperationPlan, field: FieldPlan, type: TypeRef): Output | undefined {
  const required = type.kind === Kind.NonNullType;
  const shape = required ? type.type : type;
  if (shape.kind === Kind.ListType) {
    const item = compile(plan, field, shape.type);
    return item && { kind: OutputKind.List, required, item };
  }
  const leaf = field.namedReturnType;
  if (leaf?.kind === Kind.ObjectType && field.children) {
    const fields = fieldsFor(plan, field.children, leaf);
    return fields && { kind: OutputKind.Object, required, fields };
  }
  if (leaf?.kind === Kind.EnumType) return { kind: OutputKind.Leaf, required, leaf };
  if (leaf?.kind !== Kind.ScalarType) return;
  switch (leaf.name) {
    case 'Boolean': return { kind: OutputKind.Boolean, required };
    case 'ID': return { kind: OutputKind.ID, required };
    case 'Int': return { kind: OutputKind.Int, required };
    case 'String': return { kind: OutputKind.String, required };
    case 'Float': return { kind: OutputKind.Leaf, required, leaf };
  }
}

export interface DepthPlan {
  readonly output: Output;
  readonly coordinates: ReadonlySet<string>;
}

const plans = new WeakMap<FieldPlan, DepthPlan | null>();

export function depthPlan(operation: OperationPlan, field: FieldPlan): DepthPlan | null {
  const previous = plans.get(field);
  if (previous !== undefined) return previous;
  const output = compile(operation, field, field.definition.type);
  const coordinates = new Set<string>();
  function collect(output: Output): void {
    if (output.kind === OutputKind.List) collect(output.item);
    if (output.kind === OutputKind.Object) {
      for (const field of output.fields) {
        coordinates.add(field.coordinate);
        collect(field.output);
      }
    }
  }
  let plan = null;
  if (output) {
    collect(output);
    plan = { output, coordinates };
  }
  plans.set(field, plan);
  return plan;
}
