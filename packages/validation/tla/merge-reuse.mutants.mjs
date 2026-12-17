export default [
  { name: 'skip the selection charge on a spread-list hit', property: 'selectionChargesAgree',
    find: 'if (!accounted.includes(site))', replace: 'if (!grouped && !accounted.includes(site))' },
  { name: 'charge a scope again on a second visit', property: 'selectionChargesAgree',
    find: 'if (!accounted.includes(site))', replace: 'if (site === 1 || !accounted.includes(site))' },
  { name: 'canonicalize the two merged root orders', property: 'orderedConflictsAgree',
    find: 'const key = order;', replace: 'const key = 1;' },
  { name: 'forget a spread conflict on a cached bucket', property: 'shapeReplayAgrees',
    find: 'let conflict = blocked.includes(site);', replace: 'let conflict = false;' },
  { name: 'skip the shape check for a successful bucket', property: 'shapeReplayAgrees',
    find: 'if (!conflict) shapes', replace: 'if (!conflict && site === 1) shapes' },
];
