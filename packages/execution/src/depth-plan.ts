import { Kind, type TypeRef } from '@gqqql/ast';
import type { Object as ObjectType } from '@gqqql/schema/internal';
import { directScopeFields, type FieldPlan, type OperationPlan, type SelectionScope } from './plan';
import { recipeKey, type RecipeScopeIndex } from './operation-recipe';
import { OutputKind, type Instruction, type Output } from './projector';

interface ProjectionBuilder {
  readonly coordinates: Set<string>;
  readonly targets: ObjectType[];
  bytes: number;
}

function fieldsFor(
  plan: OperationPlan,
  scope: SelectionScope,
  type: ObjectType,
  builder: ProjectionBuilder,
  listDepth: number,
): readonly Instruction[] | undefined {
  if (type.name.startsWith('__')) return;

  const fields = directScopeFields(plan, scope, type);
  if (!fields) return;
  builder.targets.push(type);
  builder.bytes += 8;
  const program: Instruction[] = [];
  for (const field of fields) {
    if (field.definition.arguments.length !== 0) return;
    if (field.coordinate) builder.coordinates.add(field.coordinate);
    else if (field.name !== '__typename') return;
    builder.bytes += 96 + field.responseKey.length * 2;
    const output = compile(plan, field, field.definition.type, builder, listDepth);
    if (!output) return;

    const [key] = Object.keys({ [field.responseKey]: 0 });
    program.push({ name: field.name, key, output });
  }

  return program;
}

function compile(
  plan: OperationPlan,
  field: FieldPlan,
  type: TypeRef,
  builder: ProjectionBuilder,
  listDepth: number,
): Output | undefined {
  builder.bytes += 48;
  if (field.name === '__typename') {
    return { kind: OutputKind.Typename, required: true, value: field.parentType.name };
  }

  const required = type.kind === Kind.NonNullType;
  const shape = required ? type.type : type;
  if (shape.kind === Kind.ListType) {
    builder.bytes += 8;
    const item = compile(plan, field, shape.type, builder, listDepth + 1);
    return (
      item && {
        kind: OutputKind.List,
        required,
        item,
        chargeItems: listDepth > 0 || item.kind === OutputKind.List,
      }
    );
  }
  const leaf = field.namedReturnType;
  if (leaf?.kind === Kind.ObjectType && field.children) {
    builder.bytes += 8;
    const fields = fieldsFor(plan, field.children, leaf, builder, listDepth);
    if (!fields) return;

    let charge = 0;
    if (listDepth > 1) charge = fields.length;
    else if (listDepth === 1) {
      for (const field of fields) if (field.output.kind === OutputKind.List) charge++;
    }
    return { kind: OutputKind.Object, required, fields, charge };
  }
  if (leaf?.kind === Kind.EnumType) {
    return { kind: OutputKind.Enum, required, values: leaf.valueMap };
  }
  if (leaf?.kind !== Kind.ScalarType) return;
  switch (leaf.name) {
    case 'Boolean':
      return { kind: OutputKind.Boolean, required };
    case 'Float':
      return { kind: OutputKind.Float, required };
    case 'ID':
      return { kind: OutputKind.ID, required };
    case 'Int':
      return { kind: OutputKind.Int, required };
    case 'String':
      return { kind: OutputKind.String, required };
  }
}

export interface DepthPlan {
  readonly output: Output;
  readonly coordinates: ReadonlySet<string>;
  readonly targets: readonly ObjectType[];
}

export function depthPlan(operation: OperationPlan, field: FieldPlan): DepthPlan | null {
  const program = (operation.scopes as RecipeScopeIndex)[recipeKey]?.program;
  if (program?.projection !== undefined) return program.projection;
  // NOTE(@kitten): The base includes the retained targets array. Charge each reference in fieldsFor.
  const builder: ProjectionBuilder = { coordinates: new Set(), targets: [], bytes: 160 };
  const output = compile(operation, field, field.definition.type, builder, 0);
  const projection = output
    ? { output, coordinates: builder.coordinates, targets: builder.targets }
    : null;
  if (program && (!projection || builder.bytes <= program.budget.remaining)) {
    if (projection) program.budget.remaining -= builder.bytes;
    program.projection = projection;
  }
  return projection;
}
