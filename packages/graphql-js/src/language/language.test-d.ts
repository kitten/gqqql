import type { ASTNode as GraphQLASTNode, ASTVisitor as GraphQLASTVisitor, DocumentNode as GraphQLDocumentNode,
  ParseOptions as GraphQLParseOptions } from 'graphql';
import { expectTypeOf } from 'vitest';
import { Kind, parse, print, visit, type ASTNode, type ASTVisitor, type DocumentNode, type ParseOptions } from './index';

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
