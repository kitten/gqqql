import { Kind } from '@gqqql/ast';
import { parse, parseSchemaCoordinate } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';

export const executable = {
  parse,
  documentKind: Kind.Document,
  operationKind: Kind.Operation,
  fragmentKind: Kind.Fragment,
};

export const fragmentExecutable = { ...executable, parse: parseWithFragmentArguments };

export const coordinate = {
  parse: parseSchemaCoordinate,
  project(node) {
    switch (node.kind) {
      case Kind.TypeCoordinate: return { kind: 'type', path: [node.name] };
      case Kind.MemberCoordinate: return { kind: 'member', path: [node.type, node.member] };
      case Kind.ArgumentCoordinate: return { kind: 'argument', path: [node.type, node.member, node.argument] };
      case Kind.DirectiveCoordinate: return { kind: 'directive', path: [node.name] };
      case Kind.DirectiveArgumentCoordinate: return { kind: 'directiveArgument', path: [node.name, node.argument] };
      default: throw new TypeError('Unexpected schema coordinate AST tag.');
    }
  },
};
