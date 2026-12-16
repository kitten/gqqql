import { EMPTY, Kind, type ObjectValue, type Value } from '@gqqql/ast';
import { inputType, type InputObject } from '@gqqql/schema/internal';
import {
  documentName,
  duplicateSupplied,
  findSupplied,
  nullable,
  type Frame,
  type RuleContext,
  on,
} from './context';

function inputObject(context: RuleContext): InputObject | undefined {
  const type = context.frame.objectType;
  if (type?.kind === Kind.InputObjectType) return type;
}

function missingFields(frame: Frame, value: ObjectValue, type: InputObject) {
  if (frame.missing) return frame.missing;
  let missing: string[] | undefined;
  for (const field of type.fields) {
    if (field.type.kind !== Kind.NonNullType || field.defaultValue !== null) continue;
    if (findSupplied(frame, value.fields, field.name)) continue;
    (missing ??= []).push(field.name);
  }
  return (frame.missing = missing ?? EMPTY);
}

function acceptsLiteral(
  context: RuleContext,
  node: Exclude<Value, { kind: typeof Kind.Variable }>,
) {
  const position = context.frame.input;
  if (!position) return true;
  if (node.kind === Kind.Null) return position.type.kind !== Kind.NonNullType;

  const type = nullable(position.type);
  if (type.kind === Kind.ListType && node.kind === Kind.List) return true;

  const named =
    node.kind === Kind.Object ? context.frame.objectType : inputType(context.schema, type);
  if (!named) return true;
  if (named.kind === Kind.EnumType) {
    return node.kind === Kind.Enum && named.valueMap.has(node.value);
  }
  if (named.kind === Kind.InputObjectType) {
    if (node.kind !== Kind.Object) return false;
    for (const field of node.fields) if (!named.fieldMap.has(field.name)) return false;
    if (missingFields(context.frame, node, named).length) return false;
    if (!named.isOneOf) return true;
    return node.fields.length === 1 && node.fields[0].value.kind !== Kind.Null;
  }

  switch (named.name) {
    case 'Int': {
      if (node.kind !== Kind.Int) return false;
      const value = Number(node.value);
      return value >= -2147483648 && value <= 2147483647;
    }
    case 'Float':
      return (
        (node.kind === Kind.Int || node.kind === Kind.Float) && Number.isFinite(Number(node.value))
      );
    case 'String':
      return node.kind === Kind.String;
    case 'Boolean':
      return node.kind === Kind.Boolean;
    case 'ID':
      return node.kind === Kind.Int || node.kind === Kind.String;
    default:
      context.checkScalarLiteral?.(named.name, node);
      return true;
  }
}

export const valuesOfCorrectType = on(
  [Kind.Int, Kind.Float, Kind.String, Kind.Boolean, Kind.Null, Kind.Enum, Kind.List, Kind.Object],
  context => node => {
    if (!acceptsLiteral(context, node)) {
      context.report(
        'Literal cannot be coerced to its input type.',
        context.frame.input?.coordinate,
      );
    }
  },
);

export const inputObjectFieldNames = on([Kind.Object], context => node => {
  const type = inputObject(context);
  for (const field of node.fields) {
    if (type && !type.fieldMap.has(field.name)) {
      context.report('Unknown input field ' + documentName(field.name) + '.', type.name);
    }
  }
});

export const inputObjectFieldUniqueness = on([Kind.Object], context => node => {
  if (node.fields.length < 2) return;
  const type = inputObject(context);
  for (const name of duplicateSupplied(context.frame, node.fields)) {
    const coordinate = type && (type.fieldMap.has(name) ? type.name + '.' + name : type.name);
    context.report('Duplicate input field ' + documentName(name) + '.', coordinate);
  }
});

export const inputObjectRequiredFields = on([Kind.Object], context => node => {
  const type = inputObject(context);
  if (type) {
    for (const name of missingFields(context.frame, node, type)) {
      context.report('Required input field ' + name + ' is missing.', type.name + '.' + name);
    }
  }
});
