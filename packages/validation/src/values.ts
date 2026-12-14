import { EMPTY, Kind, type ObjectValue, type Value } from '@gqqql/ast';
import { inputType, type InputObject } from '@gqqql/schema/internal';
import { nullable, supplied, singletonType, type Frame, type InputPosition, type RuleContext, on } from './context';

function inputObject(context: RuleContext): InputObject | undefined {
  const expected = context.frame.input;
  if (!expected) return;
  const type = inputType(context.schema, singletonType(expected.type));
  if (type?.kind === Kind.InputObjectType) return type;
}

function missingFields(frame: Frame, value: ObjectValue, type: InputObject) {
  if (frame.missing) return frame.missing;
  let missing: string[] | undefined;
  for (const field of type.fields) {
    if (field.type.kind !== Kind.NonNullType || field.defaultValue !== null) continue;
    if (value.fields.length > 1 ? supplied(frame, value.fields).has(field.name) : value.fields[0]?.name === field.name) continue;
    (missing ??= []).push(field.name);
  }
  return frame.missing = missing ?? EMPTY;
}

function acceptsLiteral(context: RuleContext, node: Exclude<Value, { kind: typeof Kind.Variable }>, position: InputPosition) {
  if (node.kind === Kind.Null) return position.type.kind !== Kind.NonNullType;
  const type = nullable(position.type);
  if (type.kind === Kind.ListType && node.kind === Kind.List) return true;

  // NOTE(@kitten): Unwrap each singleton list layer.
  const named = inputType(context.schema, singletonType(type));
  if (!named) return true;
  if (named.kind === Kind.EnumType) return node.kind === Kind.Enum && named.valueMap.has(node.value);
  if (named.kind === Kind.InputObjectType) {
    if (node.kind !== Kind.Object) return false;
    if (node.fields.some(field => !named.fieldMap.has(field.name)) || missingFields(context.frame, node, named).length) return false;
    if (!named.isOneOf) return true;
    return node.fields.length === 1 && node.fields[0].value.kind !== Kind.Null;
  }

  switch (named.name) {
    case 'Int':
      return node.kind === Kind.Int && Number(node.value) >= -2147483648 && Number(node.value) <= 2147483647;
    case 'Float':
      return (node.kind === Kind.Int || node.kind === Kind.Float) && Number.isFinite(Number(node.value));
    case 'String': return node.kind === Kind.String;
    case 'Boolean': return node.kind === Kind.Boolean;
    case 'ID': return node.kind === Kind.Int || node.kind === Kind.String;
    default:
      context.checkScalarLiteral?.(named.name, node);
      return true;
  }
}

export const valuesOfCorrectType = on([
  Kind.Int, Kind.Float, Kind.String, Kind.Boolean, Kind.Null, Kind.Enum, Kind.List, Kind.Object,
], context => node => {
  const input = context.frame.input;
  if (input && !acceptsLiteral(context, node, input)) {
    context.report('Literal cannot be coerced to its input type.', input.coordinate);
  }
});

export const inputObjectFieldNames = on([Kind.Object], context => node => {
  const type = inputObject(context);
  for (const field of node.fields) {
    if (type && !type.fieldMap.has(field.name)) {
      context.report('Unknown input field ' + field.name + '.', type.name);
    }
  }
});

export const inputObjectFieldUniqueness = on([Kind.Object], context => node => {
  if (node.fields.length < 2) return;
  supplied(context.frame, node.fields);
  const type = inputObject(context);
  for (const name of context.frame.duplicates ?? EMPTY) {
    const coordinate = type && (type.fieldMap.has(name) ? type.name + '.' + name : type.name);
    context.report('Duplicate input field ' + name + '.', coordinate);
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
