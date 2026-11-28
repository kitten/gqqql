export const argumentInputSDL = `
  enum ArgumentMode { FAST SLOW }
  input ArgumentSelector @oneOf { code: ID, mode: ArgumentMode }
  input ArgumentInput { selection: ArgumentSelector!, ids: [ID!]!, weights: [Int!]! = [1, 2] }
`;

export const argumentFieldSDL = `
  summarize(config: ArgumentInput!, label: String!, samples: [Int!]!, mode: ArgumentMode! = FAST): String!
`;

export function summarize(_source, { config, label, samples, mode }) {
  const { selection, ids, weights } = config;
  return [label, selection.code ?? selection.mode, ...ids, ...weights, ...samples, mode].join('|');
}

export function argumentWorkload(width, mixed) {
  const keys = Array.from({ length: width }, (_, index) => 'row' + index);
  const shared = { selection: { code: 'active' }, ids: 'id' };
  const inline = '{ selection: { code: "active" }, ids: "id" }';
  const variables = mixed ? Object.assign({ config: shared },
    Object.fromEntries(keys.map((key, index) => [key, index + 1]))) : undefined;
  const parameters = mixed
    ? 'query WideArguments($config: ArgumentInput!, ' + keys.map(key => '$' + key + ': Int!').join(', ') + ') '
    : '';
  const query = parameters + '{\n' + keys.map((key, index) => {
    const config = mixed ? '$config' : inline;
    const samples = mixed ? '[' + index + ', $' + key + ']' : String(index);
    const mode = index % 2 === 1 ? ', mode: SLOW' : '';
    return '  ' + key + ': summarize(config: ' + config + ', label: "' + key + '", samples: ' + samples + mode + ')';
  }).join('\n') + '\n}';
  const data = Object.fromEntries(keys.map((key, index) => {
    const samples = mixed ? index + '|' + (index + 1) : index;
    return [key, key + '|active|id|1|2|' + samples + (index % 2 === 1 ? '|SLOW' : '|FAST')];
  }));
  return { query, variables, data };
}
