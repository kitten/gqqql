export default [
  {
    name: 'materialize fields while reserving placeholders',
    property: 'placeholdersAreEmpty',
    find: 'slot: registered + 1, ready: false, fields: [], targets: []',
    replace: 'slot: registered + 1, ready: false, fields: definition.fields, targets: []',
  },
  {
    name: 'prepend extension members to the existing field sequence',
    property: 'orderedFieldsAgree',
    find: '[...pending[extension.name], ...extension.fields]',
    replace: '[...extension.fields, ...pending[extension.name]]',
  },
  {
    name: 'resolve wrapped references to their owner instead of their named leaf',
    property: 'referencesAgree',
    find: 'fields.map((f) => table[f.type.name].slot)',
    replace: 'fields.map((f) => table[f.type.wrappers.length === 0 ? f.type.name : name].slot)',
  },
  {
    name: 'apply default operation roots even for an explicit schema',
    property: 'rootsAgree',
    find: 'roots = explicitSchema ? [...declared, ...fromExtensions] : [defaultQuery];',
    replace: 'roots = [defaultQuery];',
  },
];
