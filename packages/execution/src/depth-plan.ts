import { Kind, type TypeRef } from '@gqqql/ast';
import type { InputType, Object as ObjectType } from '@gqqql/schema';
import { directScopeFields, type FieldPlan, type OperationPlan, type SelectionScope } from './plan';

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
  readonly output: Output;
}

function fieldsFor(
  plan: OperationPlan, scope: SelectionScope, type: ObjectType, coordinates: Set<string>,
): readonly Instruction[] | undefined {
  if (type.name.startsWith('__')) return;
  const fields = directScopeFields(plan, scope, type);
  if (!fields) return;
  const program: Instruction[] = [];
  for (const field of fields) {
    if (!field.coordinate || field.definition.arguments.length !== 0) return;
    coordinates.add(field.coordinate);
    const output = compile(plan, field, field.definition.type, coordinates);
    if (!output) return;
    const [key] = Object.keys({ [field.responseKey]: 0 });
    program.push({ name: field.name, key, output });
  }
  return program;
}

function compile(
  plan: OperationPlan, field: FieldPlan, type: TypeRef, coordinates: Set<string>,
): Output | undefined {
  const required = type.kind === Kind.NonNullType;
  const shape = required ? type.type : type;
  if (shape.kind === Kind.ListType) {
    const item = compile(plan, field, shape.type, coordinates);
    return item && { kind: OutputKind.List, required, item };
  }
  const leaf = field.namedReturnType;
  if (leaf?.kind === Kind.ObjectType && field.children) {
    const fields = fieldsFor(plan, field.children, leaf, coordinates);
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
  const coordinates = new Set<string>();
  const output = compile(operation, field, field.definition.type, coordinates);
  const plan = output ? { output, coordinates } : null;
  plans.set(field, plan);
  return plan;
}
