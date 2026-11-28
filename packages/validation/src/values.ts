import { Kind, type ObjectValue, type Value } from '@gqqql/ast';
import { inputType, type InputObject } from '@gqqql/schema';
import { Next } from '@gqqql/visitor';
import { nullable, singletonType, type InputPosition, type RuleContext, type ValidationRule } from './context';

function inputObject(context: RuleContext): InputObject | undefined {
  const expected = context.frame.input;
  if (!expected) return;
  const type = inputType(context.schema, singletonType(expected.type));
  if (type?.kind === Kind.InputObjectType) return type;
}

function missingFields(value: ObjectValue, type: InputObject) {
  const fields = new Set(value.fields.map(field => field.name));
  return type.fields.filter(field =>
    field.type.kind === Kind.NonNullType && field.defaultValue === null && !fields.has(field.name),
  );
}

function acceptsLiteral(context: RuleContext, node: Exclude<Value, { kind: typeof Kind.Variable }>, position: InputPosition) {
  if (node.kind === Kind.Null) return position.type.kind !== Kind.NonNullType;
  const type = nullable(position.type);
  if (type.kind === Kind.ListType && node.kind === Kind.List) return true;

  // An unwrapped literal can coerce as a singleton at each list wrapping.
  const named = inputType(context.schema, singletonType(type));
  if (!named) return true; // The enclosing position's type is checked elsewhere.
  if (named.kind === Kind.EnumType) return node.kind === Kind.Enum && named.valueMap.has(node.value);
  if (named.kind === Kind.InputObjectType) {
    if (node.kind !== Kind.Object) return false;
    if (node.fields.some(field => !named.fieldMap.has(field.name)) || missingFields(node, named).length) return false;
    if (!named.directives.some(directive => directive.name === 'oneOf')) return true;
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
    default: return true; // SDL-only custom scalar behavior is opaque.
  }
}

export const valuesOfCorrectType: ValidationRule = context => ({
  enter(node) {
    switch (node.kind) {
      case Kind.Int:
      case Kind.Float:
      case Kind.String:
      case Kind.Boolean:
      case Kind.Null:
      case Kind.Enum:
      case Kind.List:
      case Kind.Object: {
        const input = context.frame.input;
        if (input && !acceptsLiteral(context, node, input)) {
          context.report('Literal cannot be coerced to its input type.', input.coordinate);
        }
        break;
      }
    }
    return Next;
  },
});

export const inputObjectFieldNames: ValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Object) {
      const type = inputObject(context);
      for (const field of node.fields) {
        if (type && !type.fieldMap.has(field.name)) {
          context.report('Unknown input field ' + field.name + '.', type.name);
        }
      }
    }
    return Next;
  },
});

export const inputObjectFieldUniqueness: ValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Object && node.fields.length > 1) {
      const seen = new Set<string>();
      const type = inputObject(context);
      for (const field of node.fields) {
        if (seen.has(field.name)) {
          const coordinate = type && (type.fieldMap.has(field.name) ? type.name + '.' + field.name : type.name);
          context.report('Duplicate input field ' + field.name + '.', coordinate);
        }
        seen.add(field.name);
      }
    }
    return Next;
  },
});

export const inputObjectRequiredFields: ValidationRule = context => ({
  enter(node) {
    if (node.kind === Kind.Object) {
      const type = inputObject(context);
      if (type) {
        for (const field of missingFields(node, type)) {
          context.report('Required input field ' + field.name + ' is missing.', type.name + '.' + field.name);
        }
      }
    }
    return Next;
  },
});
