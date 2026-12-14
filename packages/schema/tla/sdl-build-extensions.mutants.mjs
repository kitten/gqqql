export default [
  {
    name: 'allow local validation of an unproved schema',
    scenario: 'ordered', property: 'RouteAgrees',
    find: 'proved /\\ batch.uses', replace: 'batch.uses',
  },
  {
    name: 'prepend additions on a changed owner',
    scenario: 'ordered', property: 'MembersAgree',
    find: 'O!Merge(g.types[i], x)',
    replace: '[O!Merge(g.types[i], x) EXCEPT !.fields = x.fields \\o g.types[i].fields]',
  },
  {
    name: 'infer a conventional operation omitted by an explicit schema',
    scenario: 'explicit', property: 'RootsAgree',
    find: '~g.schemaDef /\\ "Mutation"', replace: '"Mutation"',
  },
  {
    name: 'compare extension names only against the original definition',
    scenario: 'collision', property: 'VerdictAgrees',
    find: 'previous == [g EXCEPT', replace: 'previous == [Base EXCEPT',
  },
  {
    name: 'discard an unresolved extension at the next edit',
    scenario: 'history', property: 'VerdictAgrees',
    find: 'pending \\o batch.extensions', replace: 'batch.extensions',
  },
  {
    name: 'forget unresolved members when their definition arrives',
    scenario: 'repair', property: 'MembersAgree',
    find: 'pending \\o batch.extensions',
    replace: '(IF batch.types = <<>> THEN pending ELSE <<>>) \\o batch.extensions',
  },
  {
    name: 'skip the incoming edge from an old implementer',
    scenario: 'interface', property: 'VerdictAgrees',
    find: 'ELSE O!Verdict(g)', replace: 'ELSE LocalErrors(g, batch)',
  },
  {
    name: 'recheck only new directive applications after an input extension',
    scenario: 'input', property: 'VerdictAgrees',
    find: 'ELSE O!Verdict(g)', replace: 'ELSE O!Verdict([g EXCEPT !.uses = batch.uses])',
  },
  {
    name: 'validate directive definitions with extensions already merged',
    scenario: 'cycle', property: 'VerdictAgrees',
    find: 'ELSE O!Verdict(g)', replace: 'ELSE O!Verdict(O!DirectivesExtended(g))',
  },
  {
    name: 'require prior proof even after full validation repairs a native graph',
    scenario: 'repair', property: 'ProofAgrees',
    find: "proved' = (native", replace: "proved' = (proved",
  },
  {
    name: 'publish proof after a failed local check',
    scenario: 'reserved', property: 'ProofAgrees',
    find: "proved' = (native /\\ invalid = {})", replace: "proved' = native",
  },
].map(mutant => ({ ...mutant, file: 'SdlBuildExtensions.tla' }));
