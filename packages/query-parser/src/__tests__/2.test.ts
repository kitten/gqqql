// Spec §2 examples from the draft snapshot indexed in docs/support/spec-sections.md.
import { Kind } from '@gqqql/ast';
import { expect, it } from 'vitest';
import { parse, parseSchemaCoordinate, parseValue } from '../index';

const documents = [
  ["2.2 example 1", "\"\"\"\nRequest the current status of a time machine and its operator.\nYou can also check the status for a particular year.\n**Warning:** certain years may trigger an anomaly in the space-time continuum.\n\"\"\"\nquery GetTimeMachineStatus(\n  \"The unique serial number of the time machine to inspect.\"\n  $machineId: ID!\n  \"The year to check the status for.\"\n  $year: Int\n) {\n  timeMachine(id: $machineId) {\n    ...TimeMachineDetails\n    status(year: $year)\n  }\n}\n\n\"Details about a time machine and its operator.\"\nfragment TimeMachineDetails on TimeMachine {\n  id\n  model\n  lastMaintenance\n  operator {\n    name\n    licenseLevel\n  }\n}"],
  ["2.4 example 1", "\"\"\"\nMark story 12345 as \"liked\"\nand return the updated number of likes on the story\n\"\"\"\nmutation {\n  likeStory(storyID: 12345) {\n    story {\n      likeCount\n    }\n  }\n}"],
  ["2.4 example 2", "{\n  field\n}"],
  ["2.5 example 1", "{\n  id\n  firstName\n  lastName\n}"],
  ["2.6 example 1", "{\n  me {\n    id\n    firstName\n    lastName\n    birthday {\n      month\n      day\n    }\n    friends {\n      name\n    }\n  }\n}"],
  ["2.6 example 2", "# `me` could represent the currently logged in viewer.\n{\n  me {\n    name\n  }\n}\n\n# `user` represents one of many users in a graph of data, referred to by a\n# unique identifier.\n{\n  user(id: 4) {\n    name\n  }\n}"],
  ["2.7 example 1", "{\n  user(id: 4) {\n    id\n    name\n    profilePic(size: 100)\n  }\n}"],
  ["2.7 example 2", "{\n  user(id: 4) {\n    id\n    name\n    profilePic(width: 100, height: 50)\n  }\n}"],
  ["2.7 example 3", "{\n  picture(width: 200, height: 100)\n}"],
  ["2.7 example 4", "{\n  picture(height: 100, width: 200)\n}"],
  ["2.8 example 1", "{\n  user(id: 4) {\n    id\n    name\n    smallPic: profilePic(size: 64)\n    bigPic: profilePic(size: 1024)\n  }\n}"],
  ["2.8 example 2", "{\n  zuck: user(id: 4) {\n    id\n    name\n  }\n}"],
  ["2.9 example 1", "query noFragments {\n  user(id: 4) {\n    friends(first: 10) {\n      id\n      name\n      profilePic(size: 50)\n    }\n    mutualFriends(first: 10) {\n      id\n      name\n      profilePic(size: 50)\n    }\n  }\n}"],
  ["2.9 example 2", "query withFragments {\n  user(id: 4) {\n    friends(first: 10) {\n      ...friendProfile\n    }\n    mutualFriends(first: 10) {\n      ...friendProfile\n    }\n  }\n}"],
  ["2.9 example 3", "\"Fields required to render a friend's profile\"\nfragment friendProfile on User {\n  id\n  name\n  profilePic(size: 50)\n}"],
  ["2.9 example 4", "query withNestedFragments {\n  user(id: 4) {\n    friends(first: 10) {\n      ...friendFields\n    }\n    mutualFriends(first: 10) {\n      ...friendFields\n    }\n  }\n}\n\nfragment friendFields on User {\n  id\n  name\n  ...standardProfilePic\n}\n\nfragment standardProfilePic on User {\n  profilePic(size: 50)\n}"],
  ["2.9.1 example 1", "query FragmentTyping {\n  profiles(handles: [\"zuck\", \"coca-cola\"]) {\n    handle\n    ...userFragment\n    ...pageFragment\n  }\n}\n\nfragment userFragment on User {\n  friends {\n    count\n  }\n}\n\nfragment pageFragment on Page {\n  likers {\n    count\n  }\n}"],
  ["2.9.2 example 1", "query inlineFragmentTyping {\n  profiles(handles: [\"zuck\", \"coca-cola\"]) {\n    handle\n    ... on User {\n      friends {\n        count\n      }\n    }\n    ... on Page {\n      likers {\n        count\n      }\n    }\n  }\n}"],
  ["2.9.2 example 2", "query inlineFragmentNoType($expandedInfo: Boolean) {\n  user(handle: \"zuck\") {\n    id\n    name\n    ... @include(if: $expandedInfo) {\n      firstName\n      lastName\n      birthday\n    }\n  }\n}"],
  ["2.10.4 example 1", "mutation {\n  sendEmail(message: \"\"\"\n    Hello,\n      World!\n\n    Yours,\n      GraphQL.\n  \"\"\")\n}"],
  ["2.10.4 example 2", "mutation {\n  sendEmail(message: \"Hello,\\n  World!\\n\\nYours,\\n  GraphQL.\")\n}"],
  ["2.10.5 example 1", "{\n  field(arg: null)\n  field\n}"],
  ["2.10.8 example 1", "{\n  nearestThing(location: { lon: 12.43, lat: -53.211 })\n}"],
  ["2.10.8 example 2", "{\n  nearestThing(location: { lat: -53.211, lon: 12.43 })\n}"],
  ["2.11 example 1", "query getZuckProfile(\n  \"The size of the profile picture to fetch.\"\n  $devicePicSize: Int\n) {\n  user(id: 4) {\n    id\n    name\n    profilePic(size: $devicePicSize)\n  }\n}"],
] as const;

const standaloneStrings = [
  ["2.10.4 example 3", "\"\"\"\nThis starts with and ends with an empty line,\nwhich makes it easier to read.\n\"\"\""],
  ["2.10.4 block-string readability counter-example", "\"\"\"This does not start with or end with any empty lines,\nwhich makes it a little harder to read.\"\"\""],
] as const;

const typeSystem = [
  ["2.13 example 1", "type Person\n  @addExternalFields(source: \"profiles\")\n  @excludeField(name: \"photo\") {\n  name: String\n}"],
  ["2.13 example 2", "type Person\n  @excludeField(name: \"photo\")\n  @addExternalFields(source: \"profiles\") {\n  name: String\n}"],
] as const;

it.each(documents)('%s parses as an executable document', (_name, source) => {
  const document = parse(source);
  expect(document.kind).toBe(Kind.Document);
  expect(document.definitions.length).toBeGreaterThan(0);
});

it.each(standaloneStrings)('%s parses as a standalone string', (_name, source) => {
  // The counter-example in §2.10.4 illustrates readability. It is syntactically valid.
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
] as const)('2.14 parses %s', (source, kind) => {
  expect(parseSchemaCoordinate(source).kind).toBe(kind);
});
