import { parse as parseWeb } from '@0no-co/graphql.web';
import { parse as parseGraphQL } from 'graphql';
import { bench, describe } from 'vitest';

const source = `
  query Catalog($limit: Int = 10, $withPrice: Boolean!) {
    products(first: $limit) {
      nodes {
        ...ProductDetails
        price @include(if: $withPrice) { amount currency }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
  fragment ProductDetails on Product {
    id
    name
    tags
  }
`;

describe('parse executable document', () => {
  bench('graphql.web', () => {
    parseWeb(source, { noLocation: true });
  });

  bench('graphql 17', () => {
    parseGraphQL(source, { noLocation: true });
  });
});
