// @ref LLP 0022#model-runner
export const actionProperties = new Set([
  'Incremental.tla:PreservesPublishedData',
  'Mutation.tla:effectsInDocumentOrder',
  'Mutation.tla:nothingBeginsAfterDataNulled',
]);

export function assertPass({ status, output }, label, module, enabled) {
  const summary = /^(\d[\d,]*) states? generated, (\d[\d,]*) distinct states? found, (\d[\d,]*) states? left on queue\.$/gm;
  const totals = [...output.matchAll(summary)].at(-1);
  const temporal = enabled.some(name => !actionProperties.has(module + ':' + name));
  const complete = [...output.matchAll(/^Checking (?:[\d,]+ branches of )?temporal properties for the complete state space/gm)].at(-1);
  const finished = output.lastIndexOf('Finished checking temporal properties');
  let problem;
  if (status !== 0 || !output.includes('No error has been found') || /^Error:/m.test(output)) {
    problem = 'failed model checking';
  } else if (!totals || !Number(totals[2].replaceAll(',', '')) || totals[3] !== '0') {
    problem = 'missing a nonempty completed state search';
  } else if (complete ? finished < complete.index : temporal) {
    problem = 'missing completed temporal checks';
  }
  if (problem) throw new Error(`${label}: ${problem}\n${output}`);
  return totals[2];
}

export function assertMutantConfig(original, generated, name) {
  if (!original || original.module !== generated.module || original.config !== generated.config) {
    throw new Error(`${name}: mutation changed the generated module name or configuration`);
  }
}
