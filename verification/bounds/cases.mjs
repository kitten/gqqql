// @ref LLP 0004#generated-bounds
import { createGraphQL } from '@gqqql/runtime';
import { checkInputUsage } from '../harness/inputs.mjs';
import { properties } from '../harness/property.mjs';
import { scheduleProperties } from '../harness/schedules.mjs';
import { limitSchema } from '../helpers/runner-limits';
import { admissionProperties } from './admission.mjs';
import { batchProperties } from './batch.mjs';
import { cancellationProperties } from './cancellation.mjs';
import { compatibilityProperties } from './compatibility.mjs';
import { decodedProperties } from './decoded.mjs';
import { runnerDomains } from './domains.mjs';
import { drivers } from './drivers.mjs';
import { models } from './models.mjs';
import { projectionProperties } from './projections.mjs';
import { resolverProperties } from './resolver.mjs';
import { resourceProperties } from './resources.mjs';
import { subscriptionProperties } from './subscription.mjs';
import { syntaxProperties } from './syntax.mjs';

export const oracleSeeds = [20604, 60207];
const { checks, property } = properties();
export { checks };

const api = createGraphQL();
const schema = api.schemaFromSDL(limitSchema);
const suite = { api, schema, ...runnerDomains(schema), property };
syntaxProperties(suite);
admissionProperties(suite);
batchProperties(suite);
resolverProperties(suite);
subscriptionProperties(suite);
cancellationProperties(suite);
decodedProperties(suite);
compatibilityProperties(suite);
projectionProperties(suite);
await resourceProperties(suite);
await scheduleProperties(suite, models, drivers);
checkInputUsage(suite.inputs, checks);
