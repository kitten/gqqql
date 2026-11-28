import { Kind } from '@gqqql/ast';
import type { Directive, Document, ExecutableDefinition, Field, Node, Operation, SelectionSet, StringValue, TypeSystemDefinition } from '@gqqql/ast';

/** Print an executable node, type-system node, or schema coordinate. */
export function print(node: Node): string {
  return render(node, '');
}

function join(nodes: readonly Node[], separator: string, indent: string): string {
  if (!nodes.length) return '';
  let text = render(nodes[0], indent);
  for (let i = 1; i < nodes.length; i++) text += separator + render(nodes[i], indent);
  return text;
}

function renderField(node: Field, indent: string): string {
  let text = node.alias === null ? node.name : node.alias + ': ' + node.name;
  if (node.arguments.length) text += '(' + join(node.arguments, ', ', indent) + ')';
  if (node.directives.length) text += ' ' + join(node.directives, ' ', indent);
  if (node.selectionSet !== null) text += ' ' + renderSelections(node.selectionSet, indent);
  return text;
}

function renderSelections(node: SelectionSet, indent: string): string {
  const { selections } = node;
  if (!selections.length) return '{}';
  const inner = indent + '  ';
  const separator = '\n' + inner;
  let text = '{';
  for (let i = 0; i < selections.length; i++) {
    const selection = selections[i];
    text += separator + (selection.kind === Kind.Field ? renderField(selection, inner) : render(selection, inner));
  }
  return text + '\n' + indent + '}';
}

function parens(nodes: readonly Node[], indent: string): string {
  return nodes.length ? '(' + join(nodes, ', ', indent) + ')' : '';
}

function braces(nodes: readonly Node[], indent: string): string {
  if (!nodes.length) return '{}';
  const inner = indent + '  ';
  return '{\n' + inner + join(nodes, '\n' + inner, inner) + '\n' + indent + '}';
}

function body(nodes: readonly Node[], indent: string): string {
  return nodes.length ? ' ' + braces(nodes, indent) : '';
}

function directives(nodes: readonly Directive[], indent: string): string {
  return nodes.length ? ' ' + join(nodes, ' ', indent) : '';
}

function description(node: StringValue | null, indent: string): string {
  return node ? printString(node, indent) + '\n' + indent : '';
}

function defaultValue(node: Node | null, indent: string): string {
  return node ? ' = ' + render(node, indent) : '';
}

const blockDelimiter = '"""';
const nonblank = /[^ \t]/;
const unindented = /^[^ \t]/;

function quoted(value: string): string {
  return JSON.stringify(value).replace(/[\u007f-\u009f]/g, char =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

function printString(node: StringValue, indent: string): string {
  const value = node.value;
  if (!node.block || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(value)) return quoted(value);
  if (!value) return blockDelimiter + blockDelimiter;

  if (!value.includes('\n')) {
    if (!nonblank.test(value)) return quoted(value);
    const end = /["\\]$/.test(value) ? '\n' + indent : '';
    return blockDelimiter + value.replace(/"""/g, '\\"""') + end + blockDelimiter;
  }

  // Spec §2.10.4 excludes the first physical line when measuring common indent.
  const lines = value.split('\n');
  const first = lines[0];
  const last = lines[lines.length - 1];
  if (!nonblank.test(first) || !nonblank.test(last)) return quoted(value);
  let laterLineSetsIndent = false;
  for (let index = 1; index < lines.length; index++) {
    if (unindented.test(lines[index])) {
      laterLineSetsIndent = true;
      break;
    }
  }
  if (!laterLineSetsIndent && !unindented.test(first)) return quoted(value);
  const newline = '\n' + indent;
  const start = laterLineSetsIndent ? '' : newline;
  const escaped = value.replace(/"""/g, '\\"""');
  return blockDelimiter + start + escaped.replaceAll('\n', newline) + newline + blockDelimiter;
}

function needsExplicitQuery(node: ExecutableDefinition | TypeSystemDefinition | undefined): boolean {
  switch (node?.kind) {
    case Kind.Schema: return !node.operations.length;
    case Kind.ObjectType:
    case Kind.InterfaceType:
    case Kind.InputObjectType: return !node.fields.length;
    case Kind.EnumType: return !node.values.length;
    default: return false;
  }
}

function renderDocument(document: Document<ExecutableDefinition | TypeSystemDefinition>, indent: string): string {
  const definitions = document.definitions;
  let text = '';
  for (let i = 0; i < definitions.length; i++) {
    if (i) text += '\n\n';
    const definition = definitions[i];
    text += definition.kind === Kind.Operation && needsExplicitQuery(definitions[i - 1])
      ? renderOperation(definition, indent, true)
      : render(definition, indent);
  }
  return text;
}

function renderOperation(node: Operation, indent: string, explicit = false): string {
  if (!explicit && node.operation === 'query' && node.name === null && node.description === null &&
      !node.variables.length && !node.directives.length) {
    return renderSelections(node.selectionSet, indent);
  }
  return description(node.description, indent) + node.operation +
    (node.name === null ? '' : ' ' + node.name) + parens(node.variables, indent) +
    directives(node.directives, indent) + ' ' + renderSelections(node.selectionSet, indent);
}

function render(node: Node, indent: string): string {
  switch (node.kind) {
    case Kind.Document:
      return renderDocument(node, indent);
    case Kind.SchemaDocument:
      return join(node.definitions, '\n\n', indent);
    case Kind.Operation:
      return renderOperation(node, indent);
    case Kind.Fragment:
      return description(node.description, indent) + 'fragment ' + node.name +
        parens(node.variables, indent) + ' on ' + node.typeCondition +
        directives(node.directives, indent) + ' ' + render(node.selectionSet, indent);
    case Kind.VariableDefinition:
      return description(node.description, indent) + '$' + node.name + ': ' +
        render(node.type, indent) + defaultValue(node.defaultValue, indent) + directives(node.directives, indent);
    case Kind.SelectionSet:
      return renderSelections(node, indent);
    case Kind.Field:
      return renderField(node, indent);
    case Kind.FragmentSpread:
      return '...' + node.name + parens(node.arguments, indent) + directives(node.directives, indent);
    case Kind.InlineFragment:
      return '...' + (node.typeCondition === null ? '' : ' on ' + node.typeCondition) +
        directives(node.directives, indent) + ' ' + render(node.selectionSet, indent);
    case Kind.Argument:
    case Kind.ObjectField:
      return node.name + ': ' + render(node.value, indent);
    case Kind.Directive:
      return '@' + node.name + parens(node.arguments, indent);
    case Kind.Variable:
      return '$' + node.name;
    case Kind.Int:
    case Kind.Float:
    case Kind.Enum:
      return node.value;
    case Kind.String:
      return printString(node, indent);
    case Kind.Boolean:
      return String(node.value);
    case Kind.Null:
      return 'null';
    case Kind.List:
      return '[' + join(node.items, ', ', indent) + ']';
    case Kind.Object:
      return '{' + join(node.fields, ', ', indent) + '}';
    case Kind.NamedType:
    case Kind.TypeCoordinate:
      return node.name;
    case Kind.ListType:
      return '[' + render(node.type, indent) + ']';
    case Kind.NonNullType:
      return render(node.type, indent) + '!';
    case Kind.MemberCoordinate:
      return node.type + '.' + node.member;
    case Kind.ArgumentCoordinate:
      return node.type + '.' + node.member + '(' + node.argument + ':)';
    case Kind.DirectiveCoordinate:
      return '@' + node.name;
    case Kind.DirectiveArgumentCoordinate:
      return '@' + node.name + '(' + node.argument + ':)';
    case Kind.Schema:
      return description(node.description, indent) + (node.extension ? 'extend ' : '') + 'schema' +
        directives(node.directives, indent) +
        (node.extension ? body(node.operations, indent) : ' ' + braces(node.operations, indent));
    case Kind.RootOperation:
      return node.operation + ': ' + node.type;
    case Kind.ScalarType:
    case Kind.ObjectType:
    case Kind.InterfaceType:
    case Kind.UnionType:
    case Kind.EnumType:
    case Kind.InputObjectType: {
      const prefix = description(node.description, indent) + (node.extension ? 'extend ' : '');
      const suffix = directives(node.directives, indent);
      switch (node.kind) {
        case Kind.ScalarType:
          return prefix + 'scalar ' + node.name + suffix;
        case Kind.ObjectType:
        case Kind.InterfaceType:
          return prefix + (node.kind === Kind.ObjectType ? 'type ' : 'interface ') + node.name +
            (node.interfaces.length ? ' implements ' + node.interfaces.join(' & ') : '') +
            suffix + body(node.fields, indent);
        case Kind.UnionType:
          return prefix + 'union ' + node.name + suffix +
            (node.members.length ? ' = ' + node.members.join(' | ') : '');
        case Kind.EnumType:
          return prefix + 'enum ' + node.name + suffix + body(node.values, indent);
        case Kind.InputObjectType:
          return prefix + 'input ' + node.name + suffix + body(node.fields, indent);
      }
      break;
    }
    case Kind.FieldDefinition:
      return description(node.description, indent) + node.name + parens(node.arguments, indent) +
        ': ' + render(node.type, indent) + directives(node.directives, indent);
    case Kind.InputValueDefinition:
      return description(node.description, indent) + node.name + ': ' + render(node.type, indent) +
        defaultValue(node.defaultValue, indent) + directives(node.directives, indent);
    case Kind.EnumValueDefinition:
      return description(node.description, indent) + node.name + directives(node.directives, indent);
    case Kind.DirectiveDefinition: {
      const name = 'directive @' + node.name;
      if (node.extension) return 'extend ' + name + directives(node.directives, indent);
      return description(node.description, indent) + name + parens(node.arguments, indent) +
        directives(node.directives, indent) + (node.repeatable ? ' repeatable' : '') +
        ' on ' + node.locations.join(' | ');
    }
  }
}
