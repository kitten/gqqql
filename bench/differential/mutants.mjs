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
    file: 'packages/validation/src/context.ts',
    find: "  if (parent) report('Field ' + name + ' is not defined on ' + parent.name + '.', parent.name);",
    replace: '',
  },
  {
    id: 'validate-subscription-root-count',
    file: 'packages/validation/src/structure.ts',
    find: "    if (keys.size !== 1) context.report('A subscription must select exactly one root response field.');",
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
    find: '  const first = fields[0];',
    replace: '  const first = fields[0];\n  if (fields.length > 0) return first;',
  },
  {
    id: 'collect-ignore-fragment-bindings',
    file: 'packages/execution/src/plan.ts',
    find: '    prepared.set(caller, values);\n  }\n  return values;',
    replace: '    prepared.set(caller, values);\n  }\n  return caller;',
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
    file: 'packages/execution/src/execute.ts',
    find: '            : new Engine(operation, options, variables, coercion).runSubscriptionEvent(event, fields);',
    replace: '            : new Engine(operation, options, variables, coercion).runSubscriptionEvent(request.root, fields);',
  },
  {
    id: 'subscription-close-after-first-event',
    suite: 'subscription.test.ts',
    file: 'packages/execution/src/stream.ts',
    find: `        if (result.value.done) await close(false);
        else if (hasTimeout(result.value.value)) void close(false).catch(() => undefined);`,
    replace: `        await close(false);
        if (!result.value.done && hasTimeout(result.value.value)) void close(false).catch(() => undefined);`,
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

export const deliveryProtocolMutants = [
  {
    id: 'delivery-offset-pending-ids',
    suite: 'incremental.test.ts',
    file: 'packages/execution/src/incremental.ts',
    find: 'const id = String(this.nextId++);',
    replace: 'const id = String(++this.nextId);',
  },
  {
    id: 'delivery-drop-completion',
    suite: 'incremental.test.ts',
    file: 'packages/execution/src/incremental.ts',
    find: '        completed.push({ id, ...(outcome.errors && { errors: outcome.errors }) });',
    replace: '        if (outcome.errors) completed.push({ id, errors: outcome.errors });',
  },
  {
    id: 'delivery-move-deferred-error-to-completion',
    suite: 'incremental.test.ts',
    file: 'packages/execution/src/incremental.ts',
    find: ': { complete: true, patch: { id, data: result.data, ...(errors && { errors }) }, timedOut };',
    replace: ': { complete: true, errors, patch: { id, data: result.data }, timedOut };',
  },
  {
    id: 'delivery-offset-stream-index',
    suite: 'incremental.test.ts',
    file: 'packages/execution/src/incremental.ts',
    find: 'patch: { id, subPath: [index++], items: [result.data.item], ...(errors && { errors }) }',
    replace: 'patch: { id, subPath: [index++ + 1], items: [result.data.item], ...(errors && { errors }) }',
  },
  {
    id: 'delivery-leak-stream-on-return',
    suite: 'incremental.test.ts',
    file: 'packages/execution/src/incremental.ts',
    find: '    for (const source of this.sources) this.release(source);',
    replace: '    this.sources.clear();',
  },
  {
    id: 'delivery-retain-invalidated-work',
    suite: 'incremental.test.ts',
    file: 'packages/execution/src/incremental.ts',
    find: 'if (!work.alive() || (invalidate && byPath(invalidate, work.path))) {',
    replace: 'if (!work.alive()) {',
  },
  {
    id: 'http-wrong-get-mutation-status',
    suite: 'http.test.ts',
    file: 'packages/runtime/src/runner.ts',
    find: `        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, 405, 'POST'))
          : single(result, 405, 'POST');`,
    replace: `        return formatResult
          ? formatHTTP(request, fetchRequest, reply, { phase, operation, result }, formatted => single(formatted, 400, 'POST'))
          : single(result, 400, 'POST');`,
  },
  {
    id: 'http-send-legacy-type-for-modern',
    suite: 'http.test.ts',
    file: 'packages/runtime/src/runner.ts',
    find: "(legacyFailure ? modern : media) + '; charset=utf-8'",
    replace: "(legacyFailure ? modern : legacy) + '; charset=utf-8'",
  },
  {
    id: 'http-execute-without-variables',
    suite: 'http.test.ts',
    file: 'packages/runtime/src/runner.ts',
    find: 'variables: parameters.variables, context,',
    replace: 'variables: undefined, context,',
  },
  {
    id: 'http-partial-as-ok',
    suite: 'http.test.ts',
    file: 'packages/runtime/src/response.ts',
    find: '  return result.errors?.length ? 294 : 200;',
    replace: '  return 200;',
  },
  {
    id: 'http-accept-non-json-body',
    suite: 'http.test.ts',
    file: 'packages/runtime/src/request.ts',
    find: `  if (!acceptsJSON(request.headers.get('Content-Type') ?? '') ||
      (encoding !== null && encoding.toLowerCase() !== 'identity')) {`,
    replace: "  if (encoding !== null && encoding.toLowerCase() !== 'identity') {",
  },
  {
    id: 'ws-send-pong-instead-of-ack',
    suite: 'websocket.test.ts',
    file: 'packages/runtime/src/websocket.ts',
    find: "send({ type: 'connection_ack' })",
    replace: "send({ type: 'pong' })",
  },
  {
    id: 'ws-complete-before-result',
    suite: 'websocket.test.ts',
    file: 'packages/runtime/src/websocket.ts',
    find: "          const sent = send({ type: 'next', id, payload: security.maskErrors ? maskResult(result) : result });",
    replace: "          await terminal('complete');\n          const sent = send({ type: 'next', id, payload: security.maskErrors ? maskResult(result) : result });",
  },
  {
    id: 'ws-wrong-duplicate-operation-close',
    suite: 'websocket.test.ts',
    file: 'packages/runtime/src/websocket.ts',
    find: "if (active.has(id)) return close(4409, 'Operation ID already subscribed');",
    replace: "if (active.has(id)) return close(4400, 'Operation ID already subscribed');",
  },
  {
    id: 'ws-client-complete-leaks-source',
    suite: 'websocket.test.ts',
    file: 'packages/runtime/src/websocket.ts',
    find: '            active.delete(id);\n            cancel(operation);',
    replace: '            active.delete(id);',
  },
];
