// @ref LLP 0013#builder-comparisons
// @ref LLP 0019#builder-composition-and-native-bundle
const domainNames = [
  'Account', 'Project', 'Issue', 'Comment', 'Document', 'Team', 'Workspace', 'Member',
  'Organization', 'Repository', 'Branch', 'Commit', 'Review', 'Deployment', 'Environment',
  'Service', 'Incident', 'Alert', 'Monitor', 'Dashboard', 'Report', 'Metric', 'Schedule',
  'Milestone', 'Release', 'Package', 'Artifact', 'Pipeline', 'Job', 'Task', 'Workflow',
  'Approval', 'Notification', 'Subscription', 'Invoice', 'Payment', 'Customer', 'Contact',
  'Contract', 'Product', 'Catalog', 'Order', 'Shipment', 'Inventory', 'Location', 'Asset',
  'Device', 'Credential', 'Policy', 'Role', 'Permission', 'Audit', 'Session', 'Integration',
  'Webhook', 'Template', 'Form', 'Response',
];
const named = name => ({name});
const required = type => ({nonNull: type});
const list = type => ({list: type});
const field = (name, type, extra = {}) => ({name, type, ...extra});
const nn = name => required(named(name));
const rows = name => required(list(nn(name)));
const readTypename = value => value.__typename;
const lower = name => name[0].toLowerCase() + name.slice(1);
const plural = name => name.endsWith('y') ? `${name.slice(0, -1)}ies` : name.endsWith('ch') ? `${name}es` : `${name}s`;

function createModel(domains) {
  const nodeFields = [field('id', nn('ID'))];
  const queryFields = [
    field('node', named('Node'), {args: [field('id', nn('ID'))]}),
    field('pageInfo', nn('PageInfo')),
  ];
  const types = [
    {kind: 'object', name: 'Query', fields: queryFields},
    {kind: 'interface', name: 'Node', fields: nodeFields},
    {kind: 'object', name: 'PageInfo', fields: [
      field('hasNextPage', nn('Boolean')), field('hasPreviousPage', nn('Boolean')),
      field('endCursor', named('String')),
    ]},
  ];
  for (const name of domains) {
    const key = lower(name), status = `${name}Status`, filter = `${name}Filter`;
    const resource = `${name}Resource`, revision = `${name}Revision`, event = `${name}Event`;
    const edge = `${name}Edge`, connection = `${name}Connection`, search = `${name}SearchResult`;
    const resourceFields = [field('id', nn('ID')), field('label', nn('String')), field('status', nn(status))];
    queryFields.push(
      field(key, named(name), {args: [field('id', nn('ID'), {default: `${key}-1`})]}),
      field(plural(key), nn(connection), {args: [
        field('first', nn('Int'), {default: 20}), field('after', named('String')),
        field('filter', named(filter)), field('statuses', list(nn(status)), {default: ['ACTIVE']}),
      ]}),
      field(`${key}Search`, rows(search), {args: [
        field('text', nn('String'), {default: ''}), field('limit', named('Int'), {default: 10}),
      ]}),
    );
    types.push(
      {kind: 'interface', name: resource, fields: resourceFields},
      {kind: 'object', name, interfaces: ['Node', resource], fields: [
        ...resourceFields, field('description', named('String')), field('score', named('Float')),
        field('archived', nn('Boolean')), field('revision', named(revision)),
        field('events', rows(event)), field('related', rows(name), {args: [
          field('limit', named('Int'), {default: 10}), field('filter', named(filter)),
          field('ids', list(nn('ID'))), field('includeArchived', nn('Boolean'), {default: false}),
        ]}),
      ]},
      {kind: 'object', name: revision, interfaces: ['Node', resource], fields: [
        ...resourceFields, field('revision', nn('Int')), field('current', nn(name)),
        field('parent', named(revision)),
      ]},
      {kind: 'object', name: event, interfaces: ['Node'], fields: [
        ...nodeFields, field('label', nn('String')), field('actor', named('Node')),
        field('subject', nn(resource)), field('previous', named(event)),
      ]},
      {kind: 'object', name: edge, fields: [field('cursor', nn('String')), field('node', nn(name))]},
      {kind: 'object', name: connection, fields: [
        field('edges', rows(edge)), field('pageInfo', nn('PageInfo')),
        field('totalCount', nn('Int')), field('latest', named(event)),
      ]},
      {kind: 'union', name: search, types: [name, revision, event]},
      {kind: 'enum', name: status, values: ['ACTIVE', 'PAUSED', 'ARCHIVED']},
      {kind: 'input', name: filter, fields: [
        field('text', named('String')), field('status', named(status), {default: 'ACTIVE'}),
        field('limit', nn('Int'), {default: 20}),
        field('tags', required(list(nn('String'))), {default: []}), field('parent', named(filter)),
      ]},
    );
  }
  return types;
}

function typeText(type) {
  if (type.nonNull) return `${typeText(type.nonNull)}!`;
  if (type.list) return `[${typeText(type.list)}]`;
  return type.name;
}
function constantText(value, type, enums) {
  if (type.nonNull) return constantText(value, type.nonNull, enums);
  if (value === null) return 'null';
  if (type.list) return `[${value.map(item => constantText(item, type.list, enums)).join(', ')}]`;
  return enums.has(type.name) ? value : JSON.stringify(value);
}
function renderSDL(model) {
  const enums = new Set(model.filter(type => type.kind === 'enum').map(type => type.name));
  const inputText = field => `${field.name}: ${typeText(field.type)}${Object.hasOwn(field, 'default') ? ` = ${constantText(field.default, field.type, enums)}` : ''}`;
  const fieldText = field => `${field.name}${field.args ? `(${field.args.map(inputText).join(', ')})` : ''}: ${typeText(field.type)}`;
  // NOTE(@kitten): Explicit roots keep the Subscription domain out of the subscription root slot.
  return 'schema { query: Query }\n\n' + model.map(type => {
    if (type.kind === 'enum') return `enum ${type.name} { ${type.values.join(' ')} }`;
    if (type.kind === 'union') return `union ${type.name} = ${type.types.join(' | ')}`;
    const keyword = type.kind === 'object' ? 'type' : type.kind;
    const interfaces = type.interfaces ? ` implements ${type.interfaces.join(' & ')}` : '';
    return `${keyword} ${type.name}${interfaces} {\n  ${type.fields.map(type.kind === 'input' ? inputText : fieldText).join('\n  ')}\n}`;
  }).join('\n\n');
}

function buildModel(createBuilder, model, root) {
  const t = createBuilder(), refs = new Map();
  const factories = {object: 'objectRef', interface: 'interfaceRef', union: 'unionRef', enum: 'enumRef', input: 'inputRef'};
  for (const type of model) refs.set(type.name, t[factories[type.kind]]()(type.name));
  const scalars = {String: 'string', ID: 'id', Int: 'int', Float: 'float', Boolean: 'boolean'};
  const use = type => type.nonNull ? t.nonNull(use(type.nonNull)) : type.list ? [use(type.list)] : refs.get(type.name) ?? t[scalars[type.name]];
  const inputOptions = field => ({type: use(field.type), ...(Object.hasOwn(field, 'default') ? {default: field.default} : {})});
  const fields = type => f => Object.fromEntries(type.fields.map(field => {
    const options = type.kind === 'input' ? {
      ...(Object.hasOwn(field, 'default') ? {default: field.default} : {}),
    } : {
      ...(field.args ? {args: Object.fromEntries(field.args.map(arg => [arg.name, t.arg(inputOptions(arg))]))} : {}),
    };
    const leaf = field.type.nonNull ?? field.type, shorthand = scalars[leaf.name];
    if (shorthand) {
      if (field.type.nonNull) options.nonNull = true;
      return [field.name, f[shorthand](options)];
    }
    options.type = use(field.type);
    return [field.name, f.field(options)];
  }));
  const definitions = model.map(type => {
    const ref = refs.get(type.name);
    if (type.kind === 'enum') return t.enum(ref, {values: [...type.values]});
    if (type.kind === 'union') return t.union(ref, {types: type.types.map(name => refs.get(name)), resolveType: readTypename});
    return t[type.kind](ref, {
      fields: fields(type),
      ...(type.interfaces ? {interfaces: type.interfaces.map(name => refs.get(name))} : {}),
      ...(type.kind === 'interface' ? {resolveType: readTypename} : {}),
    });
  });
  return t.schema({query: definitions[0], types: definitions.slice(1), root});
}

function createRoot(domains) {
  const pageInfo = {hasNextPage: false, hasPreviousPage: false, endCursor: 'cursor-1'};
  const byId = new Map(), root = {pageInfo, node: ({id}) => byId.get(id) ?? null};
  for (const name of domains) {
    const key = lower(name);
    const record = {__typename: name, id: `${key}-1`, label: `${name} current`, status: 'ACTIVE', description: null, score: 4.5, archived: false};
    const revision = {__typename: `${name}Revision`, id: `${key}-revision-1`, label: `${name} revision`, status: 'ACTIVE', revision: 1, current: record, parent: null};
    const event = {__typename: `${name}Event`, id: `${key}-event-1`, label: `${name} event`, actor: record, subject: record, previous: null};
    record.revision = revision;
    record.events = [event];
    record.related = ({limit, ids, includeArchived}) => (!includeArchived && record.archived) || (ids && !ids.includes(record.id)) ? [] : [record].slice(0, limit ?? 10);
    const edge = {cursor: 'cursor-1', node: record};
    byId.set(record.id, record); byId.set(revision.id, revision); byId.set(event.id, event);
    root[key] = ({id}) => byId.get(id)?.__typename === name ? byId.get(id) : null;
    root[plural(key)] = ({first, after, filter, statuses}) => {
      const matches = !after && (!filter?.text || record.label.includes(filter.text)) && (!statuses || statuses.includes(record.status));
      return {edges: matches ? [edge].slice(0, first) : [], pageInfo, totalCount: matches ? 1 : 0, latest: event};
    };
    root[`${key}Search`] = ({text, limit}) => [record, revision, event].filter(value => value.label.includes(text)).slice(0, limit ?? 10);
  }
  return root;
}

function createFixture(name, domainCount) {
  const domains = domainNames.slice(0, domainCount), model = createModel(domains);
  const root = createRoot(domains), sdl = renderSDL(model);
  const typeCounts = Object.fromEntries(['object', 'interface', 'union', 'enum', 'input'].map(kind => [kind, model.filter(type => type.kind === kind).length]));
  const fields = model.flatMap(type => type.fields ?? []), arguments_ = fields.flatMap(field => field.args ?? []);
  const abstractResolvers = Object.fromEntries(model.filter(type => type.kind === 'interface' || type.kind === 'union').map(type => [type.name, readTypename]));
  const descriptor = Object.freeze({
    name, domains: domainCount, explicitTypeCount: model.length, typeCounts: Object.freeze(typeCounts),
    fieldCount: fields.length, argumentCount: arguments_.length,
    defaultCount: [...fields, ...arguments_].filter(field => Object.hasOwn(field, 'default')).length,
    recursiveInputCount: domainCount, sdlBytes: new TextEncoder().encode(sdl).length,
    construction: 'Fresh builder refs, wrappers, fields, arguments, definitions and schema per invocation; shared declarative model and SDL text prepared before timing.',
    typescriptScale: 'Runtime JavaScript fixture; TypeScript inference at these sizes is not measured.',
  });
  const source = `{
    record: account { id label status archived revision { id revision current { id } } related(limit: 1) { id } events { id subject { id label } actor { id } } }
    page: accounts(first: 1) { totalCount pageInfo { hasNextPage endCursor } edges { cursor node { id label } } latest { id } }
    search: accountSearch(limit: 3) { __typename ... on Account { id label } ... on AccountRevision { id revision } ... on AccountEvent { id label } }
    node(id: "account-1") { id ... on Account { label } }
  }`;
  const expected = {data: {
    record: {id: 'account-1', label: 'Account current', status: 'ACTIVE', archived: false,
      revision: {id: 'account-revision-1', revision: 1, current: {id: 'account-1'}}, related: [{id: 'account-1'}],
      events: [{id: 'account-event-1', subject: {id: 'account-1', label: 'Account current'}, actor: {id: 'account-1'}}]},
    page: {totalCount: 1, pageInfo: {hasNextPage: false, endCursor: 'cursor-1'},
      edges: [{cursor: 'cursor-1', node: {id: 'account-1', label: 'Account current'}}], latest: {id: 'account-event-1'}},
    search: [{__typename: 'Account', id: 'account-1', label: 'Account current'},
      {__typename: 'AccountRevision', id: 'account-revision-1', revision: 1},
      {__typename: 'AccountEvent', id: 'account-event-1', label: 'Account event'}],
    node: {id: 'account-1', label: 'Account current'},
  }};
  return Object.freeze({descriptor, sdl, root, source, expected, abstractResolvers: Object.freeze(abstractResolvers), build: createBuilder => buildModel(createBuilder, model, root)});
}

export const fixtureNames = Object.freeze(['medium', 'large']);
const domainCounts = { medium: 8, large: 58 };
const cache = Object.create(null);
export function getFixture(name) {
  if (!Object.hasOwn(domainCounts, name)) throw Error(`Unknown fixture: ${name}`);
  return (cache[name] ??= createFixture(name, domainCounts[name]));
}
