// @ref LLP 0001#release-workflows
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { getDependencyReleaseLine, getReleaseLine } from '../../scripts/changelog.js';

const user = '[@kitten](https://github.com/kitten)';
const pull = '[#12](https://github.com/kitten/gqqql/pull/12)';
const commit = '[`abcdef0`](https://github.com/kitten/gqqql/commit/abcdef0123456789abcdef0123456789abcdef01)';

function info(result) {
  return async query => {
    assert.equal(query.repo, 'kitten/gqqql');
    return result;
  };
}

test('prefixes patch fixes, attributes the author, and lists pull and commit links', async () => {
  const line = await getReleaseLine(
    { summary: 'fix the parser.', commit: 'abcdef0123456789abcdef0123456789abcdef01' },
    'patch',
    null,
    info({ pull, commit, user }),
  );
  assert.equal(line, `- ⚠️ fix the parser, by ${user} (See ${pull} and ${commit})`);
});

test('uses a See line as the pull reference without a commit lookup', async () => {
  const line = await getReleaseLine(
    { summary: `fix the parser.\nSee: ${pull}`, commit: 'abcdef0' },
    'patch',
    null,
    async () => { throw new Error('network'); },
  );
  assert.equal(line, `- ⚠️ fix the parser (See ${pull})`);
});

test('omits attribution when the user is missing', async () => {
  const sameLine = await getReleaseLine(
    { summary: 'fix the parser.', commit: 'abcdef0' },
    'patch',
    null,
    info({ pull, commit }),
  );
  const nextLine = await getReleaseLine(
    { summary: 'Fix the crash!', commit: 'abcdef0' },
    'patch',
    null,
    info({}),
  );
  assert.equal(sameLine, `- ⚠️ fix the parser (See ${pull} and ${commit})`);
  assert.equal(nextLine, '- ⚠️ Fix the crash!');
  assert.doesNotMatch(`${sameLine}\n${nextLine}`, /undefined|Submitted by/);
});

test('starts a submitted-by line when the summary already ends a paragraph', async () => {
  const line = await getReleaseLine(
    { summary: 'Fix the crash!', commit: 'abcdef0' },
    'patch',
    null,
    info({ user }),
  );
  assert.equal(line, `- ⚠️ Fix the crash!\n  Submitted by ${user}`);
  const minor = await getReleaseLine(
    { summary: 'Fix the types:', commit: 'abcdef0' },
    'minor',
    null,
    info({}),
  );
  assert.equal(minor, '- Fix the types');
});

test('keeps a See line that is inside a fenced example', async () => {
  const line = await getReleaseLine(
    { summary: 'Show the config.\n```yaml\nSee: literal value\n```', commit: 'abcdef0' },
    'minor',
    null,
    info({}),
  );
  assert.equal(line, '- Show the config.\n  ```yaml\n  See: literal value\n  ```');
});

test('a longer closing fence ends the block and keeps the following reference', async () => {
  const line = await getReleaseLine(
    { summary: `Show the config.\n\`\`\`yaml\nSee: literal value\n\`\`\`\`\nSee: ${pull}`, commit: 'abcdef0' },
    'minor',
    null,
    info({}),
  );
  assert.equal(line, `- Show the config. (See ${pull})\n  \`\`\`yaml\n  See: literal value\n  \`\`\`\``);
});

test('keeps trailing punctuation when the summary contains a fence', async () => {
  const line = await getReleaseLine(
    { summary: 'Explain the helper\n```\n  keep.', commit: 'abcdef0' },
    'minor',
    null,
    info({}),
  );
  assert.equal(line, '- Explain the helper\n  ```\n    keep.');
});

test('formats dependency updates with see references and no missing author', async () => {
  const line = await getDependencyReleaseLine(
    [{ summary: 'Update ast.', commit: 'abcdef0' }],
    [{ name: '@gqqql/ast', newVersion: '1.2.3' }, { name: '@gqqql/errors', newVersion: '1.2.4' }],
    null,
    info({ pull, commit, user: undefined }),
  );
  assert.equal(line, `- Updated dependencies (See ${pull} and ${commit})\n  - @gqqql/ast@1.2.3\n  - @gqqql/errors@1.2.4`);
  const seen = await getDependencyReleaseLine(
    [{ summary: `See: ${pull}` }],
    [{ name: '@gqqql/schema', newVersion: '0.1.0' }],
    null,
    async () => { throw new Error('network'); },
  );
  assert.equal(seen, `- Updated dependencies (See ${pull})\n  - @gqqql/schema@0.1.0`);
  assert.equal(await getDependencyReleaseLine([], [], null, async () => { throw new Error('network'); }), '');
  assert.doesNotMatch(`${line}\n${seen}`, /undefined/);
});
