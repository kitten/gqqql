# @gqqql/runtime

```ts
import { createGraphQL } from '@gqqql/runtime';

const graphql = createGraphQL({
  features: { experimentalFragmentArguments: true, oneOf: true, incrementalDelivery: true },
});
const schema = graphql.schemaFromSDL('type Query { greeting: String }');
const handle = graphql.createRunner({ schema, root: { greeting: 'Hello' } });
```

See [LLP 0017](../../llp/0017-feature-profiles.guide.md).
