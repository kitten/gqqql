import { schemaProfile } from '@gqqql/schema/internal';
import { incrementalDelivery } from './incremental';
import { configured } from './rules';

export { ruleCompletion, standardPass } from './integration';
export { reportUnknownField } from './context';
export { validate } from './validate';
export { configured, groupBuiltInRules, on } from './rules';

export const incrementalDeliveryRule = configured({
  ...incrementalDelivery,
  prepare: context => schemaProfile(context.schema)?.incrementalDelivery ? incrementalDelivery.prepare(context) : () => {},
});
