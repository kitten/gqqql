// @ref LLP 0004#differential-mutation-coverage
export const mutants = [
  {
    id: 'parse-leading-zero',
    file: 'packages/query-parser/src/lexer.ts',
    find: `  if (code === 48) code = state.source.charCodeAt(++cursor);
  else do { code = state.source.charCodeAt(++cursor); } while (isDigit(code));`,
    replace: '  do { code = state.source.charCodeAt(++cursor); } while (isDigit(code));',
  },
  {
    id: 'parse-newline-escape',
    file: 'packages/query-parser/src/lexer.ts',
    find: String.raw`case 110: return '\n';`,
    replace: "case 110: return 'n';",
  },
  {
    id: 'validate-unknown-field',
    file: 'packages/validation/src/structure.ts',
    find: "      context.report('Field ' + node.name + ' is not defined on ' + parent.name + '.', parent.name);",
    replace: '',
  },
  {
    id: 'validate-subscription-root-count',
    file: 'packages/validation/src/structure.ts',
    find: "      if (keys.size !== 1) context.report('A subscription must select exactly one root response field.');",
    replace: '',
  },
  {
    id: 'coerce-singleton-list',
    file: 'packages/values/src/input.ts',
    find: '      return result.ok ? success(Object.freeze([result.value])) : atInput(result, 0);',
    replace: '      return result;',
  },
  {
    id: 'coerce-default',
    file: 'packages/values/src/input.ts',
    find: '        ? defaultValue()',
    replace: '        ? absent',
  },
  {
    id: 'coerce-empty-oneof',
    file: 'packages/values/src/input.ts',
    find: '      if (oneOf) {',
    replace: '      if (oneOf && keys.length !== 0) {',
  },
  {
    id: 'coerce-custom-output',
    file: 'packages/values/src/scalars.ts',
    find: 'const result = hookResult(name, () => hooks.coerceResult!(raw));',
    replace: 'const result = success(raw);',
  },
  {
    id: 'collect-ignore-skip',
    file: 'packages/execution/src/plan.ts',
    find: "    if (directive.name === 'skip' ? value === true : value !== true) return false;",
    replace: "    if (directive.name === 'include' && value !== true) return false;",
  },
  {
    id: 'collect-drop-merged-selections',
    file: 'packages/execution/src/plan.ts',
    find: '    if (fields.length === 1) return first;',
    replace: '    if (fields.length > 0) return first;',
  },
  {
    id: 'collect-ignore-fragment-bindings',
    file: 'packages/execution/src/plan.ts',
    find: `      const variables = node.kind === Kind.FragmentSpread
        ? fragmentVariables(operation, node, fragment!, current.variables) : current.variables;`,
    replace: '      const variables = current.variables;',
  },
  {
    id: 'null-omit-bubbling',
    file: 'packages/execution/src/engine.ts',
    find: '    while (nullable.required && nullable.parent) nullable = nullable.parent;',
    replace: '',
  },
  {
    id: 'null-drop-error-indices',
    file: 'packages/execution/src/engine.ts',
    find: 'path: this.responsePath(position), coordinate: field.coordinate, cause, extensions',
    replace: "path: this.responsePath(position).filter(key => typeof key !== 'number'), coordinate: field.coordinate, cause, extensions",
  },
  {
    id: 'null-retain-root-data',
    file: 'packages/execution/src/engine.ts',
    find: '    write(nullable, null);',
    replace: '    if (nullable.parent) write(nullable, null);',
  },
  {
    id: 'shim-drop-ast-alias',
    file: 'packages/graphql-js/src/language/conversion.ts',
    find: "[Kind.FIELD]: [NativeKind.Field, [['alias', 'name'], name, args, directives, selectionSet]],",
    replace: "[Kind.FIELD]: [NativeKind.Field, [name, args, directives, selectionSet], { alias: null }],",
  },
  {
    id: 'shim-drop-result-errors',
    file: 'packages/graphql-js/src/execution.ts',
    find: '    errors: records.map(record => {',
    replace: '    errors: records.slice(0, 0).map(record => {',
  },
  {
    id: 'incremental-overshoot-initial-count',
    file: 'packages/execution/src/incremental.ts',
    find: "    return { initialCount, label: typeof result.value.label === 'string' ? result.value.label : undefined };",
    replace: "    return { initialCount: initialCount + 1, label: typeof result.value.label === 'string' ? result.value.label : undefined };",
  },
];

export const surfaceMutants = [
  {
    id: 'introspection-hide-deprecated-entries',
    suite: 'introspection.test.ts',
    file: 'packages/schema/src/introspection.ts',
    find: "  for (const item of items) if (includeDeprecated || !hasDirective(item, 'deprecated')) result.push(project(item));",
    replace: "  for (const item of items) if (!hasDirective(item, 'deprecated')) result.push(project(item));",
  },
  {
    id: 'introspection-drop-specified-by',
    suite: 'introspection.test.ts',
    file: 'packages/schema/src/introspection.ts',
    find: "            stringArgument(record, 'specifiedBy', 'url') ?? null : null;",
    replace: '            null : null;',
  },
  {
    id: 'sdl-ignore-extension-fields',
    suite: 'sdl.test.ts',
    file: 'packages/schema/src/build.ts',
    find: '          fields: [...merged.fields, ...extension.fields],',
    replace: '          fields: merged.fields,',
  },
  {
    id: 'sdl-print-without-input-defaults',
    suite: 'sdl.test.ts',
    file: 'packages/printer/src/index.ts',
    find: `    case Kind.InputValueDefinition:
      return description(node.description, indent) + node.name + ': ' + render(node.type, indent) +
        defaultValue(node.defaultValue, indent) + directives(node.directives, indent);`,
    replace: `    case Kind.InputValueDefinition:
      return description(node.description, indent) + node.name + ': ' + render(node.type, indent) +
        directives(node.directives, indent);`,
  },
  {
    id: 'subscription-reuse-setup-root-for-events',
    suite: 'subscription.test.ts',
    file: 'packages/execution/src/index.ts',
    find: '            .runSubscriptionEvent(event, collected ??= new Map()),',
    replace: '            .runSubscriptionEvent(request.root, collected ??= new Map()),',
  },
  {
    id: 'subscription-close-after-first-event',
    suite: 'subscription.test.ts',
    file: 'packages/execution/src/stream.ts',
    find: '        if (result.value.done) await close(false);',
    replace: '        await close(false);',
  },
  {
    id: 'subscription-hide-source-failure',
    suite: 'subscription.test.ts',
    file: 'packages/execution/src/stream.ts',
    find: '            throw result.error;',
    replace: '            return done;',
  },
  {
    id: 'subscription-cleanup-overrides-source-error',
    suite: 'subscription.test.ts',
    file: 'packages/execution/src/stream.ts',
    find: `          try {
            await close(false);
          } finally {
            throw result.error;
          }`,
    replace: `          await close(false);
          throw result.error;`,
  },
];
