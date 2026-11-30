# @gqqql/execution

`execute(request)` handles queries and mutations. `subscribe(request)` opens
a subscription and returns an async iterator of execution results, or a
request error. Both functions return directly when the work is synchronous
and return a promise when it has to wait.

Pass a schema and a parsed document, plus optional `operationName`, `variables`,
`root`, `context` and `signal`. The request assumes a validated document by
default. Set `validate: true` to run the default rules, or pass validation
options. `plan(schema, document, operationName)` retrieves the reusable
operation plan. `execute` and `subscribe` look up that same plan internally.

Register resolvers by schema coordinate, such as `Query.items`.

- `batchResolvers` receive `(field, parents, context)` and return one result
  per parent, in parent order. The result array and individual values can be
  asynchronous.
- `resolvers` receive `(parent, args, context, field)`. With no resolver the
  executor reads the named property from the parent and calls it when it is a
  function.
- `abstractResolvers` are keyed by interface or union name. They return the
  concrete type name. The default reads `__typename` from the resolved value.
- `subscribeResolvers` have the per-object signature and return the source
  async iterable. Event payloads become the root values for ordinary field
  resolution.

`field.args` holds coerced arguments. `field.path(index)` computes a response
path for a parent in the current batch. `field.signalAt(index)` observes
cancellation for that position, while `field.signal` scopes cancellation to
the whole resolver call. `fieldFailure(cause)` supplies an error value for
one result position. `lazy(loader, key)` queues a value for a shared loader
that receives `(keys, context, signal)` and returns one value per key.

Use [@gqqql/values](../values/README.md) scalar hooks for custom input, literal
and result coercion. Use `@gqqql/runner/response` to serialize a result and negotiate
the response media type.

`executeIncrementally(request)` enables experimental `@defer` and
`@stream` for the request and validates it by default. It returns an
ordinary GraphQL result when all data fits in a single payload. Otherwise
it returns an async iterator whose first payload contains `data` and
`pending`. Later payloads contain patches and completion notices.
Use the first payload for `httpStatus` and `@gqqql/runner/response`'s
`encodeMultipart` or `encodeEventStream` to frame the stream. Returning
the iterator aborts outstanding work and closes unexhausted list iterators.
See [LLP 0010](../../llp/0010-incremental-delivery.guide.md).
