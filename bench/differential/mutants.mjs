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
