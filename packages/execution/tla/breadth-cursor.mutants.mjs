export default [
  {
    name: 'follow a child while a sibling field is still ready',
    property: 'WaveOrder',
    find: 'index = Len(fields) /\\ waiting',
    replace: 'waiting',
  },
  {
    name: 'continue past an outstanding loader flush',
    property: 'AfterFlush',
    find: 'waiting = <<>> /\\ ~flush\n     THEN',
    replace: 'waiting = <<>>\n     THEN',
  },
  {
    name: 'let the final child overtake earlier queued groups',
    property: 'OrderedChildren',
    find: 'waiting = <<>> /\\ ~flush\n     THEN',
    replace: '~flush\n     THEN',
  },
].map(mutant => ({ ...mutant, file: 'BreadthCursor.tla' }));
