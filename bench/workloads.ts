import assert from 'node:assert/strict';
import { parse as parseWeb, print as printWeb } from '@0no-co/graphql.web';
import { parse as parse17, print as print17 } from 'graphql';
import { parse as parse16, print as print16 } from 'graphql16';

interface Workload {
  name: string;
  source: string;
  definitions: readonly string[];
}

// Authored for this suite using syntax shared by all the parser baselines.
const documents: readonly Workload[] = [
  {
    name: 'kitchen-sink',
    definitions: ['Catalog', 'UpdateProduct', 'ProductDetails'],
    source: String.raw`
      # Executable grammar with variables, directives, fragments and values.
      query Catalog($limit: Int = 10, $withPrice: Boolean!, $ids: [ID!]!) {
        firstPage: products(first: $limit, filter: { ids: $ids, active: true }) {
          nodes {
            ...ProductDetails
            ... on PhysicalProduct { weight(unit: KILOGRAM) }
            ... @include(if: $withPrice) { price { amount currency } }
          }
          pageInfo { hasNextPage, endCursor }
        }
      }

      mutation UpdateProduct {
        updateProduct(input: {
          id: "p\u0031"
          description: """
            Ships in two boxes.
            Keep dry.
          """
          tags: ["new", "sale"]
          discount: -1.25e-2
          metadata: null
        }) {
          ...ProductDetails
        }
      }

      fragment ProductDetails on Product {
        id
        name
        tags
        note @skip(if: false)
      }
    `,
  },
  {
    name: 'introspection',
    definitions: ['InspectSchema', 'TypeSummary', 'InputSummary', 'TypeReference'],
    source: `
      query InspectSchema {
        __schema {
          queryType { name }
          mutationType { name }
          subscriptionType { name }
          types { ...TypeSummary }
          directives {
            name
            description
            locations
            args { ...InputSummary }
          }
        }
      }

      fragment TypeSummary on __Type {
        kind
        name
        description
        fields(includeDeprecated: true) {
          name
          description
          args { ...InputSummary }
          type { ...TypeReference }
          isDeprecated
          deprecationReason
        }
        inputFields { ...InputSummary }
        interfaces { ...TypeReference }
        possibleTypes { ...TypeReference }
        enumValues(includeDeprecated: true) {
          name
          description
          isDeprecated
          deprecationReason
        }
      }

      fragment InputSummary on __InputValue {
        name
        description
        type { ...TypeReference }
        defaultValue
      }

      fragment TypeReference on __Type {
        kind
        name
        ofType {
          kind
          name
          ofType {
            kind
            name
            ofType {
              kind
              name
              ofType { kind name }
            }
          }
        }
      }
    `,
  },
  {
    name: 'order-dashboard',
    definitions: ['OrderDashboard', 'OrderCard', 'OrderLine', 'Address', 'Money'],
    source: `
      query OrderDashboard(
        $account: ID!
        $cursor: String
        $pageSize: Int = 30
        $from: DateTime!
        $until: DateTime!
        $includeEvents: Boolean! = false
      ) {
        account(id: $account) {
          id
          displayName
          status
          manager { id name email }
          billingAddress { ...Address }
          shippingAddresses { ...Address }
          preferences { currency timeZone language }
          orderTotals(from: $from, until: $until) {
            paid { ...Money }
            pending { ...Money }
            refunded { ...Money }
            countsByStatus { status count }
          }
          orders(
            first: $pageSize
            after: $cursor
            filter: { placedAt: { from: $from, until: $until }, statuses: [OPEN, SHIPPED] }
            sort: { field: PLACED_AT, direction: DESC }
          ) {
            totalCount
            pageInfo { startCursor endCursor hasPreviousPage hasNextPage }
            edges {
              cursor
              node {
                ...OrderCard
                events(first: 10) @include(if: $includeEvents) {
                  nodes {
                    timestamp
                    actor { id displayName }
                    ... on ShipmentEvent { status trackingNumber carrier }
                    ... on PaymentEvent { status amount { ...Money } }
                  }
                }
              }
            }
          }
          oldestOpenOrders: orders(first: 5, filter: { statuses: [OPEN] }) {
            nodes { id number placedAt recipient { name } }
          }
        }
      }

      fragment OrderCard on Order {
        id
        number
        status
        placedAt
        updatedAt
        recipient { name email address { ...Address } }
        totals {
          subtotal { ...Money }
          shipping { ...Money }
          taxes { ...Money }
          total { ...Money }
        }
        lines(first: 10) {
          pageInfo { endCursor hasNextPage }
          nodes { ...OrderLine }
        }
        shipments {
          status
          carrier
          trackingNumber
          estimatedDelivery
          destination { ...Address }
          packages { weight { amount unit } length width height }
        }
        payments {
          id
          status
          method { brand lastFour }
          amount { ...Money }
        }
      }

      fragment OrderLine on LineItem {
        id
        sku
        name
        quantity
        unitPrice { ...Money }
        adjustments { label amount { ...Money } }
        product {
          id
          title
          vendor { id name }
          media(first: 1) { nodes { url altText width height } }
          options { name value }
        }
      }

      fragment Address on PostalAddress {
        line1
        line2
        city
        region
        postalCode
        countryCode
      }

      fragment Money on MoneyAmount { amount currency }
    `,
  },
];

const smallOperations = Array.from({ length: 32 }, (_, index) => `Card${index + 1}`);
export const workloads: readonly Workload[] = [...documents, {
  name: 'many-small-operations',
  definitions: smallOperations,
  source: smallOperations.map(name => `query ${name}($id: ID!) { node(id: $id) { id } }`).join('\n'),
}];

export type Phase = 'parse' | 'print';

function implementation<Document>(
  name: string,
  parse: (source: string) => Document,
  print: (document: Document) => string,
  check?: (document: Document, printed: string, workload: Workload) => void,
) {
  return {
    name,
    prepare(phase: Phase, workload: Workload): () => unknown {
      const { source } = workload;
      const document = parse(source);
      assert.deepStrictEqual(parse(source), document, `${name}: unstable parse for ${workload.name}`);
      if (phase === 'parse' && !check) return () => parse(source);

      const printed = print(document);
      assert.equal(print(document), printed, `${name}: unstable print for ${workload.name}`);
      check?.(document, printed, workload);
      // All printers receive their own pre-parsed document.
      return phase === 'parse' ? () => parse(source) : () => print(document);
    },
  };
}

async function nativeImplementation() {
  const [parser, printer] = await Promise.all([
    import('@gqqql/query-parser'),
    import('@gqqql/printer'),
  ]);
  if (!('parse' in parser) || typeof parser.parse !== 'function' ||
      !('print' in printer) || typeof printer.print !== 'function') {
    throw new Error('The parse/print suite requires the LLP 0006 parser and printer exports.');
  }
  const { parse } = parser;
  const { print } = printer;
  return implementation('gqqql', parse as (source: string) => unknown, print as (doc: unknown) => string,
    (document, printed, workload) => {
      const ast = document as { definitions: readonly { name: string }[] };
      assert.deepStrictEqual(ast.definitions.map(node => node.name), workload.definitions, workload.name);
      const reparsed = parse(printed);
      assert.deepStrictEqual(reparsed, document, `${workload.name}: print changed the AST`);
    });
}

export async function benchmarkCases(phase: Phase) {
  const noLocation = { noLocation: true };
  const implementations = [
    implementation('graphql.web', source => parseWeb(source, noLocation), printWeb),
    implementation('graphql 16', source => parse16(source, noLocation), print16),
    implementation('graphql 17', source => parse17(source, noLocation), print17),
  ];
  if (process.env.GQQQL_BENCH_BASELINES_ONLY !== '1') {
    implementations.unshift(await nativeImplementation());
  }
  return workloads.map(workload => ({
    workload: workload.name,
    cases: implementations.map(({ name, prepare }) => ({ name, run: prepare(phase, workload) })),
  }));
}
