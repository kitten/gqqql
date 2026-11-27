import type { ASTNode, DefinitionNode, DocumentNode, ExecutableDefinitionNode, TypeDefinitionNode, TypeSystemDefinitionNode, TypeSystemExtensionNode } from './ast';

export function isExecutableDefinitionNode(node: ASTNode): node is ExecutableDefinitionNode {
  return node.kind === 'OperationDefinition' || node.kind === 'FragmentDefinition';
}

const typeSystemDefinitions = new Set<ASTNode['kind']>([
  'SchemaDefinition', 'DirectiveDefinition', 'ScalarTypeDefinition', 'ObjectTypeDefinition',
  'InterfaceTypeDefinition', 'UnionTypeDefinition', 'EnumTypeDefinition', 'InputObjectTypeDefinition',
]);

const typeSystemExtensions = new Set<ASTNode['kind']>([
  'SchemaExtension', 'DirectiveExtension', 'ScalarTypeExtension', 'ObjectTypeExtension',
  'InterfaceTypeExtension', 'UnionTypeExtension', 'EnumTypeExtension', 'InputObjectTypeExtension',
]);

export function isTypeSystemDefinitionNode(node: ASTNode): node is TypeSystemDefinitionNode {
  return typeSystemDefinitions.has(node.kind);
}

export function isTypeDefinitionNode(node: ASTNode): node is TypeDefinitionNode {
  return isTypeSystemDefinitionNode(node) && node.kind !== 'SchemaDefinition' && node.kind !== 'DirectiveDefinition';
}

export function isTypeSystemExtensionNode(node: ASTNode): node is TypeSystemExtensionNode {
  return typeSystemExtensions.has(node.kind);
}

export function isDefinitionNode(node: ASTNode): node is DefinitionNode {
  return isExecutableDefinitionNode(node) || isTypeSystemDefinitionNode(node) || isTypeSystemExtensionNode(node);
}

export function concatAST(documents: readonly DocumentNode[]): DocumentNode {
  return { kind: 'Document', definitions: documents.flatMap(document => document.definitions) };
}
