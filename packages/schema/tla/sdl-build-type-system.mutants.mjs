import mutants from './sdl-build.mutants.mjs';

const oracleProperties = {
  orderedFieldsAgree: 'OrderedFieldsAgreeWithTypeSystem',
  rootsAgree: 'RootsAgreeWithTypeSystem',
};

export default mutants.map(mutant => ({
  ...mutant,
  file: 'sdl-build.ts',
  module: 'SdlBuildTypeSystem.tla',
  property: oracleProperties[mutant.property] ?? mutant.property,
}));
