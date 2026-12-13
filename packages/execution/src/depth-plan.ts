import { Kind, type TypeRef } from '@gqqql/ast';
import type { Object as ObjectType } from '@gqqql/schema/internal';
import { directScopeFields, type FieldPlan, type OperationPlan, type SelectionScope } from './plan';
import { OutputKind, type Instruction, type Output } from './projector';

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

export function depthPlan(operation: OperationPlan, field: FieldPlan): DepthPlan | null {
  const coordinates = new Set<string>();
  const output = compile(operation, field, field.definition.type, coordinates);
  return output ? { output, coordinates } : null;
}
