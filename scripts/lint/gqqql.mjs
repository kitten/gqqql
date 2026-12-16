// @ref LLP 0001#tooling-rules
import documentName from './document-name.mjs';
import paragraphs from './paragraphs.mjs';
import { scanRules } from './scans.mjs';
import { acceptsSourceComment } from '../check-documentation.mjs';

const functions = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const collections = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);
const input = /^(?:args|arguments|argumentValues|coerced|inputs?|variables|variableValues)$/;
const astKey = /^(?:ast|doc(?:ument)?)$/i;
const documentKey = /^(?:ast|doc(?:ument)?|query(?:Text)?|sourceText)$/i;
const documentStore = /(?:document|pars(?:e|ed)|query|ast)(?:s|Cache|Memo|Plans|Routing|Store|Features)?$/i;
const documentMemo = /(?:plans|schedules|routing|coercion(?:Cache|Plans|Programs))$/i;
const documentType = /\b(?:Document(?:Node)?|NativeDocument|FeatureDocument|ValidationDocument|OperationPlan|SelectionScope|TypeRef)\b/;

function name(node) {
  switch (node?.type) {
    case 'Identifier':
    case 'PrivateIdentifier': return node.name;
    case 'Literal': return typeof node.value === 'string' ? node.value : undefined;
    case 'MemberExpression': return !node.computed || node.property.type === 'Literal' ? name(node.property) : undefined;
  }
}

function unwrap(node) {
  while (node && ['TSAsExpression', 'TSTypeAssertion', 'TSNonNullExpression', 'ChainExpression'].includes(node.type)) {
    node = node.expression;
  }
  return node;
}

function member(node, object, method) {
  return node?.type === 'MemberExpression' && builtin(node.object, object) && name(node) === method;
}

function builtin(node, object) {
  return node?.type === 'Identifier' && node.name === object
    || node?.type === 'MemberExpression' && node.object.type === 'Identifier'
      && node.object.name === 'globalThis' && name(node) === object;
}

function owner(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (functions.has(current.type)) {
      const parent = current.parent;
      const method = parent.type === 'MethodDefinition' && name(parent.key);
      if (method) {
        const type = parent.parent.parent.id?.name;
        return type ? type + '.' + method : method;
      }
      const fn = name(current.id) ?? (parent.type === 'VariableDeclarator' ? name(parent.id) : name(parent.key));
      if (fn) return fn;
    }
  }
}

function binding(node) {
  for (let current = node; current && !functions.has(current.type); current = current.parent) {
    if (current.type === 'VariableDeclarator') return name(current.id);
    if (current.type === 'PropertyDefinition') {
      const type = current.parent.parent.id?.name;
      return type ? type + '.' + name(current.key) : name(current.key);
    }
    if (current.type === 'Property' && current.parent.type === 'ObjectExpression') return name(current.key);
    if (current !== node && current.type === 'AssignmentExpression') return name(current.left);
  }
}

function site(node) {
  return [owner(node), binding(node)].filter(Boolean).join('/') || '<module>';
}

function resolveVariable(source, node) {
  let scope = source.getScope(node);
  while (scope && !scope.set.has(node.name)) scope = scope.upper;
  return scope?.set.get(node.name);
}

function variableDeclaration(variable) {
  return variable?.defs.find(definition => definition.type === 'Variable')?.node;
}

function retainedReceiver(source, expression, seen = new Set()) {
  const node = unwrap(expression);
  if (!node) return false;
  if (node.type === 'ThisExpression') return true;
  if (node.type === 'MemberExpression') return retainedReceiver(source, node.object, seen);
  if (node.type === 'AssignmentExpression' && node.operator === '??=') {
    return retainedReceiver(source, node.left, seen);
  }
  if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && name(node.callee) === 'get') {
    return retainedReceiver(source, node.callee.object, seen);
  }
  if (node.type === 'LogicalExpression') {
    return retainedReceiver(source, node.left, seen) || retainedReceiver(source, node.right, seen);
  }
  if (node.type !== 'Identifier') return false;

  const variable = resolveVariable(source, node);
  const declaration = variableDeclaration(variable);
  if (!declaration || seen.has(variable)) return false;
  if (variable.scope.type === 'module' || variable.scope.type === 'global') return true;
  seen.add(variable);
  return retainedReceiver(source, declaration.init, seen);
}

function approved(context, key) {
  const file = context.filename.replaceAll('\\', '/');
  return Object.entries(context.options[0] ?? {}).some(([path, sites]) =>
    file.endsWith('/' + path) && Object.hasOwn(sites, key)
    && /^[@]ref LLP \d{4}#[a-z0-9-]+$/.test(sites[key]));
}

function guard(message, visitors) {
  const messages = typeof message === 'string' ? { problem: message } : message;
  return {
    meta: { schema: [{ type: 'object' }, { type: 'boolean' }], messages },
    create(context) {
      return visitors((node, detail, messageId = 'problem', data = {}, declaration = site(node)) => {
        const key = (declaration ?? '<anonymous>') + (detail ? '/' + detail : '');
        if (context.options[1] === true) {
          context.report({ node, message: JSON.stringify({ site: declaration === null ? null : key }) });
        } else if (declaration === null || !approved(context, key)) {
          context.report({ node, messageId, data: { ...data, site: key } });
        }
      }, context);
    },
  };
}

const noUnlistedProxy = guard(
  'Use a proxy only at an approved boundary. Unexpected Proxy at "{{site}}".',
  (report, context) => ({
    Identifier(node) {
      if (node.name !== 'Proxy') return;
      const reference = context.sourceCode.getScope(node).references.find(ref => ref.identifier === node);
      if (reference && !reference.resolved?.defs.length) report(node);
    },
    MemberExpression(node) {
      if (member(node, 'globalThis', 'Proxy')) report(node);
    },
  }),
);

const noUnlistedDocumentCache = guard(
  'Review retained collection "{{site}}" against LLP 0005#reuse-and-retention.',
  (report, context) => {
    const source = context.sourceCode;
    function allocation(node, retained, detail) {
      const storage = binding(node);
      const ancestors = source.getAncestors(node);
      const field = ancestors.findLast(ancestor =>
        functions.has(ancestor.type) || ancestor.type === 'PropertyDefinition');
      const declaration = ancestors.findLast(ancestor => ancestor.type === 'VariableDeclarator');
      const inputs = node.typeArguments ?? declaration?.id.typeAnnotation;
      const types = inputs ? source.getText(inputs) : '';
      const typedDocument = documentType.test(types);
      const fn = name(field?.id) ?? name(field?.parent?.id) ?? name(field?.parent?.key);
      const assignment = ancestors.findLast(ancestor => ancestor.type === 'AssignmentExpression');
      const literalKeys = /<\s*(?:Const)?Value(?:Node)?\s*,/.test(types);
      const factoryCache = field && (literalKeys || /^(?:create|make)[A-Z]/.test(fn ?? '')
        && (typedDocument || documentStore.test(storage ?? '') || documentMemo.test(storage ?? '')))
        && declaration && source.getDeclaredVariables(declaration).some(variable =>
          variable.references.some(reference => reference.from.variableScope !== variable.scope.variableScope));
      if (
        (!field && (retained || typedDocument || documentStore.test(storage ?? '')))
        || field?.type === 'PropertyDefinition'
        || (assignment && (owner(node)?.endsWith('.constructor') || assignment.left.type === 'Identifier')
          && retainedReceiver(source, assignment.left))
        || factoryCache
      ) report(node, factoryCache && declaration.parent.parent !== field.body ? 'nested-binding' : detail);
    }
    return {
      NewExpression(node) {
        const collection = name(node.callee);
        if (!collections.has(collection) || !builtin(node.callee, collection)) return;
        const values = node.arguments[0];
        allocation(node, collection !== 'Set' || !values || (values.type === 'ArrayExpression' && !values.elements.length));
      },
      PropertyDefinition(node) {
        if (!node.static && node.parent.parent.id?.name === 'CachedDocument'
          && !['kind', 'definitions'].includes(name(node.key))) report(node);
      },
      AssignmentExpression(node) {
        const target = node.left;
        if (target.type !== 'MemberExpression' || !target.computed) return;
        if (astKey.test(name(target.object) ?? '')) report(node);
        else if (documentStore.test(name(target.object) ?? '') && retainedReceiver(source, target.object)) report(node);
      },
      CallExpression(node) {
        const callee = node.callee;
        if (member(callee, 'Object', 'create') && node.arguments[0]?.value === null
          && documentStore.test(binding(node) ?? '')) allocation(node, true, 'dictionary');
        if (callee.type !== 'MemberExpression' || !['set', 'add'].includes(name(callee))) return;
        const key = unwrap(node.arguments[0]);
        const value = unwrap(node.arguments[1]);
        if ((documentKey.test(name(key) ?? '') || astKey.test(name(value) ?? ''))
          && retainedReceiver(source, callee.object)) {
          const detail = typeof value?.value === 'number' ? name(callee.object) + '.set/' + value.value : undefined;
          report(node, detail);
        }
      },
    };
  },
);

const noUnlistedFreeze = guard(
  'Use readonly ownership at "{{site}}". Review development-only freezes against LLP 0003#ast-shape.',
  report => ({
    CallExpression(node) {
      if (member(node.callee, 'Object', 'freeze')) report(node);
    },
  }),
);

const descriptors = ['getOwnPropertyDescriptor', 'getOwnPropertyDescriptors'];
const noDescriptorProbe = guard(
  'Use the property-read contract at "{{site}}" instead of probing a descriptor.',
  report => ({
    CallExpression(node) {
      if (descriptors.some(method => member(node.callee, 'Object', method) || member(node.callee, 'Reflect', method))) {
        report(node, name(node.arguments[1]));
      } else if (node.callee.type === 'MemberExpression' && ['__lookupGetter__', '__lookupSetter__'].includes(name(node.callee))) {
        report(node);
      }
    },
    VariableDeclarator(node) {
      if (node.id.type === 'ObjectPattern' && (builtin(node.init, 'Object') || builtin(node.init, 'Reflect'))) {
        for (const property of node.id.properties) {
          if (property.type === 'Property' && descriptors.includes(name(property.key))) report(property);
        }
      }
    },
  }),
);

function emptyObject(node, source) {
  if (node?.type === 'CallExpression' && node.callee.type === 'Identifier' && !node.arguments.length) {
    const definition = resolveVariable(source, node.callee)?.defs[0];
    return definition?.type === 'ImportBinding' && name(definition.node.imported) === 'createValueMap'
      && definition.parent.source.value === '@gqqql/values/internal';
  }
  return node?.type === 'ObjectExpression' && node.properties.length === 0
    || node?.type === 'CallExpression' && member(node.callee, 'Object', 'create') && node.arguments[0]?.value === null;
}

const noDefensiveInputCopy = guard(
  'Reuse request-local inputs. Review boundary copies at "{{site}}".',
  (report, context) => ({
    SpreadElement(node) {
      if ((node.parent.type === 'ObjectExpression' || (node.parent.type === 'ArrayExpression' && node.parent.elements.length === 1))
          && input.test(name(unwrap(node.argument)) ?? '')) report(node, 'spread/' + name(unwrap(node.argument)));
    },
    CallExpression(node) {
      const [target, ...sources] = node.arguments;
      const copiesInput = operand => {
        const expression = unwrap(operand);
        return input.test(name(expression) ?? '') && !(expression?.type === 'Identifier' && expression.name === 'arguments');
      };
      if (member(node.callee, 'Object', 'assign') && emptyObject(unwrap(target), context.sourceCode) && sources.some(copiesInput)) {
        report(node, 'assign');
      } else if (((member(node.callee, 'Array', 'from') || builtin(node.callee, 'structuredClone')) && copiesInput(target))
        || (node.callee.type === 'MemberExpression' && name(node.callee) === 'slice'
          && node.arguments.length === 0 && copiesInput(node.callee.object))
        || (target?.type === 'CallExpression' && copiesInput(target.arguments[0])
          && ((member(node.callee, 'Object', 'fromEntries') && member(target.callee, 'Object', 'entries'))
            || (member(node.callee, 'JSON', 'parse') && member(target.callee, 'JSON', 'stringify'))))) report(node);
    },
  }),
);

const singleThenableHelper = guard(
  'Classify thenables in the approved pending helper rather than at "{{site}}".',
  (report, context) => ({
    UnaryExpression(node) {
      const operand = unwrap(node.argument);
      if (node.operator !== 'typeof') return;
      const value = operand?.type === 'Identifier'
        ? unwrap(variableDeclaration(resolveVariable(context.sourceCode, operand))?.init) : operand;
      if (value?.type === 'MemberExpression' && name(value) === 'then') report(node);
    },
    BinaryExpression(node) {
      if (node.operator === 'in' && node.left.type === 'Literal' && node.left.value === 'then') report(node);
    },
  }),
);

function spreadDetail(node) {
  for (let branch = node; branch.parent && !functions.has(branch.parent.type); branch = branch.parent) {
    const { type, test, consequent } = branch.parent;
    if (type === 'IfStatement' && test.type === 'BinaryExpression' && test.operator === '==='
        && test.left.operator === 'typeof' && test.right.value === 'string') {
      return 'leading-spread/typeof-' + name(test.left.argument) + '-string/' + (branch === consequent ? 'then' : 'else');
    }
  }
  return 'leading-spread';
}

const noNullProtoInHotPath = guard(
  'Use an ordinary fixed-shape record at "{{site}}" or cite its LLP record contract.',
  report => ({
    CallExpression(node) {
      if (member(node.callee, 'Object', 'create') && node.arguments[0]?.value === null) report(node);
      if (node.arguments[1]?.value === null && (member(node.callee, 'Object', 'setPrototypeOf')
          || member(node.callee, 'Reflect', 'setPrototypeOf'))) report(node, 'prototype-mutation');
    },
    Property(node) {
      if (node.parent.type === 'ObjectExpression' && !node.computed
          && name(node.key) === '__proto__' && node.value.type === 'Literal' && node.value.value === null) {
        const properties = node.parent.properties;
        const leadingSpread = properties.length === 2 && properties[0].type === 'SpreadElement' && properties[1] === node;
        report(node.parent, leadingSpread ? spreadDetail(node) : 'literal');
      }
    },
  }),
);

const noPolicyComments = {
  create(context) {
    return {
      Program() {
        const source = context.sourceCode;
        for (const comment of source.getAllComments()) {
          const raw = source.getText(comment);
          const exportDoc = raw.startsWith('/**') && source.getTokenAfter(comment)?.value === 'export';
          if (!acceptsSourceComment(raw, exportDoc)) {
            context.report({ node: comment, message: 'Record policy in an LLP and use a source reference.' });
          }
        }
      },
    };
  },
};

const noLegacyFragmentOption = {
  create(context) {
    return {
      Identifier(node) {
        if (node.name === 'experimentalFragmentArguments') {
          context.report({ node, message: 'Use fragmentArguments as specified in LLP 0017.' });
        }
      },
      Literal(node) {
        if (node.value === 'experimentalFragmentArguments' && (node === node.parent.key || node === node.parent.property)) {
          context.report({ node, message: 'Use fragmentArguments as specified in LLP 0017.' });
        }
      },
    };
  },
};

export default { rules: {
  'structured-paragraphs': paragraphs,
  'bounded-document-name': documentName,
  ...scanRules(guard),
  'no-unlisted-proxy': noUnlistedProxy,
  'no-unlisted-freeze': noUnlistedFreeze,
  'no-unlisted-document-cache': noUnlistedDocumentCache,
  'no-descriptor-probe': noDescriptorProbe,
  'no-defensive-input-copy': noDefensiveInputCopy,
  'single-thenable-helper': singleThenableHelper,
  'no-null-proto-in-hot-path': noNullProtoInHotPath,
  'no-policy-comments': noPolicyComments,
  'no-legacy-fragment-option': noLegacyFragmentOption,
} };
