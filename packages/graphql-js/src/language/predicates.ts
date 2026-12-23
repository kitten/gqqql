import type {
  ASTNode,
  DefinitionNode,
  DocumentNode,
  ExecutableDefinitionNode,
  TypeDefinitionNode,
  TypeSystemDefinitionNode,
  TypeSystemExtensionNode,
} from './ast';

/** Tests whether a node defines an operation or fragment. */
export function isExecutableDefinitionNode(node: ASTNode): node is ExecutableDefinitionNode {
  return node.kind === 'OperationDefinition' || node.kind === 'FragmentDefinition';
}

const typeSystemDefinitions = new Set<ASTNode['kind']>([
  'SchemaDefinition',
  'DirectiveDefinition',
  'ScalarTypeDefinition',
  'ObjectTypeDefinition',
  'InterfaceTypeDefinition',
  'UnionTypeDefinition',
  'EnumTypeDefinition',
  'InputObjectTypeDefinition',
]);

const typeSystemExtensions = new Set<ASTNode['kind']>([
  'SchemaExtension',
  'DirectiveExtension',
  'ScalarTypeExtension',
  'ObjectTypeExtension',
  'InterfaceTypeExtension',
  'UnionTypeExtension',
  'EnumTypeExtension',
  'InputObjectTypeExtension',
]);

/** Tests whether a node defines a schema, type or directive. */
export function isTypeSystemDefinitionNode(node: ASTNode): node is TypeSystemDefinitionNode {
  return typeSystemDefinitions.has(node.kind);
}

/** Tests whether a node defines a named schema type. */
export function isTypeDefinitionNode(node: ASTNode): node is TypeDefinitionNode {
  return (
    isTypeSystemDefinitionNode(node) &&
    node.kind !== 'SchemaDefinition' &&
    node.kind !== 'DirectiveDefinition'
  );
}

/** Tests whether a node extends a schema, type or directive. */
export function isTypeSystemExtensionNode(node: ASTNode): node is TypeSystemExtensionNode {
  return typeSystemExtensions.has(node.kind);
}

/** Tests whether a node can appear at the top level of a document. */
export function isDefinitionNode(node: ASTNode): node is DefinitionNode {
  return (
    isExecutableDefinitionNode(node) ||
    isTypeSystemDefinitionNode(node) ||
    isTypeSystemExtensionNode(node)
  );
}

/** Combines document definitions in input order. */
export function concatAST(documents: readonly DocumentNode[]): DocumentNode {
  return { kind: 'Document', definitions: documents.flatMap(document => document.definitions) };
}
