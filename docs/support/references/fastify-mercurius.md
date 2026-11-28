# Fastify 5.12.8 and Mercurius 16.13.0

| Area | Source | Observed path |
|---|---|---|
| Routing | [Fastify route.js](https://github.com/fastify/fastify/blob/v5.12.8/lib/route.js), [Mercurius routes.js](https://github.com/mercurius-js/mercurius/blob/v16.13.0/lib/routes.js) | Fastify dispatches through find-my-way. Mercurius registers GraphQL GET and POST routes with route-specific input schemas. |
| Request handling | [Fastify content-type-parser.js](https://github.com/fastify/fastify/blob/v5.12.8/lib/content-type-parser.js) | Parser dispatch caches media-type matches. The body reader accumulates raw chunks and decodes at completion. |
| Response handling | [Fastify reply.js](https://github.com/fastify/fastify/blob/v5.12.8/lib/reply.js), [Mercurius routes.js](https://github.com/mercurius-js/mercurius/blob/v16.13.0/lib/routes.js) | Fastify derives byte length for buffered payloads and sends through `res.end`. It has distinct stream paths. Mercurius supplies a response schema for route serialization. |
| Query reuse | [Mercurius query-cache.js](https://github.com/mercurius-js/mercurius/blob/v16.13.0/lib/query-cache.js), [Mercurius index.js](https://github.com/mercurius-js/mercurius/blob/v16.13.0/index.js) | Source strings lead to parsed and validated documents. The LRU promotes hits and caps both entry count and total source length. |
| JIT | [Mercurius index.js](https://github.com/mercurius-js/mercurius/blob/v16.13.0/index.js), [Mercurius adaptive-jit.js](https://github.com/mercurius-js/mercurius/blob/v16.13.0/lib/adaptive-jit.js) | Numeric thresholds compile after reuse. Adaptive mode schedules compilation against event-loop utilization. |
