import type {
  ASTNode as GraphQLASTNode,
  ASTVisitor as GraphQLASTVisitor,
  DocumentNode as GraphQLDocumentNode,
  ParseOptions as GraphQLParseOptions,
} from 'graphql';
import { expectTypeOf } from 'vitest';
import {
  Kind,
  parse,
  print,
  visit,
  type ASTKindToNode,
  type ASTNode,
  type ASTVisitor,
  type ConstDirectiveNode,
  type ConstListValueNode,
  type ConstObjectFieldNode,
  type ConstValueNode,
  type DocumentNode,
  type ParseOptions,
  type SchemaDefinitionNode,
  type SchemaExtensionNode,
  type SelectionSetNode,
  type VariableNode,
} from '../index';

expectTypeOf<ASTNode>().toExtend<GraphQLASTNode>();
expectTypeOf<GraphQLASTNode>().toExtend<ASTNode>();
expectTypeOf<ASTVisitor>().toExtend<GraphQLASTVisitor>();
expectTypeOf<GraphQLASTVisitor>().toExtend<ASTVisitor>();
expectTypeOf<DocumentNode>().toExtend<GraphQLDocumentNode>();
expectTypeOf<GraphQLDocumentNode>().toExtend<DocumentNode>();
expectTypeOf<ParseOptions>().toExtend<GraphQLParseOptions>();
expectTypeOf<GraphQLParseOptions>().toExtend<ParseOptions>();
expectTypeOf(print).parameter(0).toExtend<GraphQLASTNode>();
expectTypeOf<Kind.FIELD>().toEqualTypeOf<'Field'>();
expectTypeOf(visit(parse('{}'), { Field: node => node.name })).toEqualTypeOf<DocumentNode>();

declare const sourceFile: unique symbol;
declare module '../ast' {
  interface ObjectTypeExtensionNode {
    readonly [sourceFile]?: string;
  }
}
expectTypeOf<ASTKindToNode[Kind.OBJECT_TYPE_EXTENSION][typeof sourceFile]>().toEqualTypeOf<
  string | undefined
>();
expectTypeOf<typeof sourceFile>().not.toExtend<keyof ASTKindToNode[Kind.OBJECT_TYPE_DEFINITION]>();
expectTypeOf<keyof ASTKindToNode>().toEqualTypeOf<Kind>();
expectTypeOf<ConstListValueNode['values'][number]>().toEqualTypeOf<ConstValueNode>();
expectTypeOf<ConstObjectFieldNode['value']>().toEqualTypeOf<ConstValueNode>();
expectTypeOf<
  NonNullable<ConstDirectiveNode['arguments']>[number]['value']
>().toEqualTypeOf<ConstValueNode>();
expectTypeOf<VariableNode>().not.toExtend<ConstValueNode>();
expectTypeOf<SchemaDefinitionNode['operationTypes']>().toEqualTypeOf<
  NonNullable<SchemaExtensionNode['operationTypes']>
>();
expectTypeOf<undefined>().toExtend<SchemaExtensionNode['operationTypes']>();

declare const set: SelectionSetNode;
set.kind = Kind.SELECTION_SET;
set.selections = [];
