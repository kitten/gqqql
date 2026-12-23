export default [
  {
    name: 'deliver the matching leave after enter Skip',
    property: 'ruleTracesAgree',
    find: 'trace: rule.trace };',
    replace: 'trace: resume ? [...rule.trace, frame.visit] : rule.trace };',
  },
  {
    name: 'abort the shared walk when any rule breaks',
    property: 'ruleTracesAgree',
    find: 'nextRules.every((rule) => rule.suspended === stopped)',
    replace: 'nextRules.some((rule) => rule.suspended === stopped)',
  },
  {
    name: 'treat leave Skip as Break',
    property: 'ruleTracesAgree',
    find: "decision === 'Break' ? stopped",
    replace: "(decision === 'Break' || (decision === 'Skip' && !frame.visit.entering)) ? stopped",
  },
  {
    name: 'keep a skipped rule suspended during later siblings',
    property: 'ruleTracesAgree',
    find: 'suspended: resume ? active : rule.suspended',
    replace: 'suspended: rule.suspended',
  },
  {
    name: 'ignore leave Break',
    property: 'ruleTracesAgree',
    find: "decision === 'Break' ? stopped",
    replace: "decision === 'Break' && frame.visit.entering ? stopped",
  },
  {
    name: 'expand children when every rule is suspended or stopped',
    property: 'descentHasActiveRule',
    find: 'frame.visit.entering && descend',
    replace: 'frame.visit.entering',
  },
];
