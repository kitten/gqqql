export default [
  { name: 'track each scan on the fresh binding', property: 'repeatScanBounded',
    find: 'if (scanned)', replace: 'if (summaries.includes(binding))' },
  { name: 'charge a scan on a summary hit', property: 'repeatScanBounded',
    find: 'if (summaries.includes(binding)) return;', replace: '' },
  { name: 'emit a local argument mismatch before checking the union', property: 'firstIssueAgrees',
    find: "else if (differentShape) diagnostic = 'shape';", replace: '' },
  { name: 'skip local-only keys during the merged visit', property: 'firstIssueAgrees',
    find: "if (firstLocal) diagnostic = 'local';\n  else if (differentShape)", replace: 'if (differentShape)' },
];
