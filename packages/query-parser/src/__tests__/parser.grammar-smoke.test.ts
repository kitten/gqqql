import { Kind } from '@gqqql/ast';
import { expect, it } from 'vitest';
import { parse, parseSchemaCoordinate, parseValue } from '../index';

const documents = [
  [
    'described query and fragment',
    '"""\nRequest the current status of a time machine and its operator.\nYou can also check the status for a particular year.\n**Warning:** certain years may trigger an anomaly in the space-time continuum.\n"""\nquery GetTimeMachineStatus(\n  "The unique serial number of the time machine to inspect."\n  $machineId: ID!\n  "The year to check the status for."\n  $year: Int\n) {\n  timeMachine(id: $machineId) {\n    ...TimeMachineDetails\n    status(year: $year)\n  }\n}\n\n"Details about a time machine and its operator."\nfragment TimeMachineDetails on TimeMachine {\n  id\n  model\n  lastMaintenance\n  operator {\n    name\n    licenseLevel\n  }\n}',
  ],
  [
    'described mutation',
    '"""\nMark story 12345 as "liked"\nand return the updated number of likes on the story\n"""\nmutation {\n  likeStory(storyID: 12345) {\n    story {\n      likeCount\n    }\n  }\n}',
  ],
  [
    'nested object selections',
    '{\n  me {\n    id\n    firstName\n    lastName\n    birthday {\n      month\n      day\n    }\n    friends {\n      name\n    }\n  }\n}',
  ],
  [
    'commented anonymous operations',
    '# `me` could represent the currently logged in viewer.\n{\n  me {\n    name\n  }\n}\n\n# `user` represents one of many users in a graph of data, referred to by a\n# unique identifier.\n{\n  user(id: 4) {\n    name\n  }\n}',
  ],
  ['field arguments', '{\n  user(id: 4) {\n    id\n    name\n    profilePic(size: 100)\n  }\n}'],
  [
    'multiple field arguments',
    '{\n  user(id: 4) {\n    id\n    name\n    profilePic(width: 100, height: 50)\n  }\n}',
  ],
  ['argument order', '{\n  picture(width: 200, height: 100)\n}'],
  ['reversed argument order', '{\n  picture(height: 100, width: 200)\n}'],
  [
    'nested aliases',
    '{\n  user(id: 4) {\n    id\n    name\n    smallPic: profilePic(size: 64)\n    bigPic: profilePic(size: 1024)\n  }\n}',
  ],
  ['root alias', '{\n  sampleUser: user(id: 4) {\n    id\n    name\n  }\n}'],
  [
    'repeated selections',
    'query noFragments {\n  user(id: 4) {\n    friends(first: 10) {\n      id\n      name\n      profilePic(size: 50)\n    }\n    mutualFriends(first: 10) {\n      id\n      name\n      profilePic(size: 50)\n    }\n  }\n}',
  ],
  [
    'repeated fragment spreads',
    'query withFragments {\n  user(id: 4) {\n    friends(first: 10) {\n      ...friendProfile\n    }\n    mutualFriends(first: 10) {\n      ...friendProfile\n    }\n  }\n}',
  ],
  [
    'described fragment',
    '"Fields required to render a friend\'s profile"\nfragment friendProfile on User {\n  id\n  name\n  profilePic(size: 50)\n}',
  ],
  [
    'nested fragment spreads',
    'query withNestedFragments {\n  user(id: 4) {\n    friends(first: 10) {\n      ...friendFields\n    }\n    mutualFriends(first: 10) {\n      ...friendFields\n    }\n  }\n}\n\nfragment friendFields on User {\n  id\n  name\n  ...standardProfilePic\n}\n\nfragment standardProfilePic on User {\n  profilePic(size: 50)\n}',
  ],
  [
    'abstract fragment conditions',
    'query FragmentTyping {\n  profiles(handles: ["sampleUser", "samplePage"]) {\n    handle\n    ...userFragment\n    ...pageFragment\n  }\n}\n\nfragment userFragment on User {\n  friends {\n    count\n  }\n}\n\nfragment pageFragment on Page {\n  likers {\n    count\n  }\n}',
  ],
  [
    'typed inline fragments',
    'query inlineFragmentTyping {\n  profiles(handles: ["sampleUser", "samplePage"]) {\n    handle\n    ... on User {\n      friends {\n        count\n      }\n    }\n    ... on Page {\n      likers {\n        count\n      }\n    }\n  }\n}',
  ],
  [
    'untyped conditional inline fragment',
    'query inlineFragmentNoType($expandedInfo: Boolean) {\n  user(handle: "sampleUser") {\n    id\n    name\n    ... @include(if: $expandedInfo) {\n      firstName\n      lastName\n      birthday\n    }\n  }\n}',
  ],
  [
    'block-string argument',
    'mutation {\n  sendEmail(message: """\n    Hello,\n      World!\n\n    Yours,\n      GraphQL.\n  """)\n}',
  ],
  [
    'escaped-string argument',
    'mutation {\n  sendEmail(message: "Hello,\\n  World!\\n\\nYours,\\n  GraphQL.")\n}',
  ],
  ['explicit and omitted null argument', '{\n  field(arg: null)\n  field\n}'],
  ['input object field order', '{\n  nearestThing(location: { lon: 12.43, lat: -53.211 })\n}'],
  ['reversed input object fields', '{\n  nearestThing(location: { lat: -53.211, lon: 12.43 })\n}'],
  [
    'described variable',
    'query getSampleProfile(\n  "The size of the profile picture to fetch."\n  $devicePicSize: Int\n) {\n  user(id: 4) {\n    id\n    name\n    profilePic(size: $devicePicSize)\n  }\n}',
  ],
] as const;

const standaloneStrings = [
  [
    'multiline block string',
    '"""\nThis starts with and ends with an empty line,\nwhich makes it easier to read.\n"""',
  ],
  [
    'inline block string',
    '"""This does not start with or end with any empty lines,\nwhich makes it a little harder to read."""',
  ],
] as const;

const typeSystem = [
  [
    'ordered SDL directives',
    'type Person\n  @addExternalFields(source: "profiles")\n  @excludeField(name: "photo") {\n  name: String\n}',
  ],
  [
    'reversed SDL directives',
    'type Person\n  @excludeField(name: "photo")\n  @addExternalFields(source: "profiles") {\n  name: String\n}',
  ],
] as const;

it.each(documents)('%s parses as an executable document', (_name, source) => {
  const document = parse(source);
  expect(document.kind).toBe(Kind.Document);
  expect(document.definitions.length).toBeGreaterThan(0);
});

it.each(standaloneStrings)('%s parses as a standalone string', (_name, source) => {
  expect(parseValue(source)).toMatchObject({ kind: Kind.String, block: true });
});

it.each(typeSystem)('%s belongs to the type-system grammar', (_name, source) => {
  expect(() => parse(source)).toThrow();
});

it.each([
  ['Business', Kind.TypeCoordinate],
  ['Business.name', Kind.MemberCoordinate],
  ['SearchCriteria.filter', Kind.MemberCoordinate],
  ['SearchFilter.OPEN_NOW', Kind.MemberCoordinate],
  ['Query.searchBusiness(criteria:)', Kind.ArgumentCoordinate],
  ['@private', Kind.DirectiveCoordinate],
  ['@private(scope:)', Kind.DirectiveArgumentCoordinate],
] as const)('parses coordinate %s', (source, kind) => {
  expect(parseSchemaCoordinate(source).kind).toBe(kind);
});
