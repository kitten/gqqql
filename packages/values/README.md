# @gqqql/values

Governed by [LLP 0009](../../llp/0009-execution.guide.md).

Compile plans against a validated schema. An argument plan also assumes
executable validation has checked argument names, uniqueness, and variable
types. The same plan can be evaluated across requests.

| Plan factory | Evaluation |
| --- | --- |
| `compileInputCoercion(schema, typeRef, options?)` | `coerceInput(value)` for a runtime value or `coerceLiteral(ast, coercedVariables?)` for an AST value |
| `compileVariableCoercion(schema, variableDefinitions, options?)` | `coerce(rawVariables?)` for request variables |
| `compileArgumentCoercion(schema, argumentDefinitions, arguments, options?)` | `coerce(coercedVariables?)` for field or directive arguments |
| `compileLeafResultCoercion(scalarOrEnum, options?)` | `coerce(resolvedValue)` for a non-null scalar or enum result |

Evaluation returns `{ ok: true, value }` or `{ ok: false, error }` with the
first coercion error. Input errors can carry `extensions.inputPath` with
variable or argument names, input fields, and list indices. The execution
caller supplies response paths and schema coordinates when applicable.

JavaScript `undefined` represents an omitted value. Coerced maps omit those
entries and retain explicit `null`. An omitted list item occupies its position
as `null` when its element type permits it. Coerced maps have a null prototype.
The package freezes the maps and lists it constructs because plans can share
coerced defaults and constant arguments across executions.

Pass custom scalar hooks through `options.scalars`, a map keyed by scalar
name. `coerceInput` gets a runtime value, `coerceLiteral` gets the AST and the
coerced variable map, and `coerceResult` gets the resolver's internal value.
Hooks are synchronous and should return immutable values when used for
constants or defaults. A missing hook, an undefined return, or a throw yields
a failure. A thrown value is available as the error's `cause`. Enum internal
values are their declared names.

Built-in results use native booleans, strings, finite floats, and 32-bit
integers. ID also accepts integers and serializes them as decimal strings.
Literals retain exact ID integer spelling (with zero normalized), while
runtime JavaScript numbers have already undergone transport parsing.
