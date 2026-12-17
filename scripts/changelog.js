// @ref LLP 0001#release-workflows
import { getCommitInfo } from '@changesets/get-github-info';

const repo = 'kitten/gqqql';
const paragraph = /(?:[!?.;]|```)\s*$/;
const listFormat = new Intl.ListFormat('en', { type: 'conjunction', style: 'long' });

function parseSummary(summary) {
  const rawLines = String(summary ?? '').trim().split(/\r?\n/);
  const lines = [];
  let see;
  let hasSee = false;
  let fence = '';
  for (const raw of rawLines) {
    const marker = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(raw);
    if (marker && !fence) {
      fence = marker[2];
      lines.push(raw);
      continue;
    }
    if (marker && fence && marker[2][0] === fence[0] && marker[2].length >= fence.length && marker[3].trim() === '') {
      fence = '';
      lines.push(raw);
      continue;
    }
    if (fence) {
      lines.push(raw);
      continue;
    }
    const trimmed = raw.trim();
    const match = /^See:\s*(.*)$/.exec(trimmed);
    if (match) {
      hasSee = true;
      if (see === undefined) see = match[1].trim();
      continue;
    }
    lines.push(trimmed);
  }
  if (!fence && !rawLines.some(line => line.includes('```'))) {
    while (lines[0] === '') lines.shift();
    while (lines.at(-1) === '') lines.pop();
    if (lines.length) lines[lines.length - 1] = lines[lines.length - 1].replace(/[.;:]+$/g, '');
  }
  return { lines, hasSee, see };
}

function seeSuffix(pull, commit) {
  const items = [pull, commit].filter(Boolean);
  if (!items.length) return '';
  return ` (See ${listFormat.format(items)})`;
}

function attribute(line, user) {
  if (!user) return line;
  if (paragraph.test(line)) return `${line}\nSubmitted by ${user}`;
  return `${line}, by ${user}`;
}

function render(lines) {
  return lines.flatMap(line => line.split('\n')).map((line, index) => index === 0 ? `- ${line}` : `  ${line}`).join('\n');
}

async function githubInfo({ commit }) {
  const data = await getCommitInfo({ repo, commit });
  if (!data) return {};
  return {
    pull: data.pull?.markdownLink,
    commit: data.commit?.markdownLink,
    user: data.author?.markdownLink,
  };
}

async function linksFor(changeset, info) {
  const { lines, hasSee, see } = parseSummary(changeset.summary);
  if (hasSee || !changeset.commit) return { lines, pull: see || undefined, commit: undefined, user: undefined };
  const data = await info({ repo, commit: changeset.commit });
  return {
    lines,
    pull: data?.pull || undefined,
    commit: data?.commit || undefined,
    user: data?.user || undefined,
  };
}

export async function getReleaseLine(changeset, type, _options, info = githubInfo) {
  const { lines, pull, commit, user } = await linksFor(changeset, info);
  const body = lines.length ? lines : [''];
  let first = body[0];
  if (type === 'patch' && /^\s*fix/i.test(first)) first = `⚠️ ${first}`;
  first = attribute(first, user) + seeSuffix(pull, commit);
  return render([first, ...body.slice(1)]);
}

export async function getDependencyReleaseLine(changesets, dependenciesUpdated, _options, info = githubInfo) {
  if (!dependenciesUpdated?.length) return '';
  const items = [];
  for (const changeset of changesets) {
    const { pull, commit } = await linksFor(changeset, info);
    if (pull) items.push(pull);
    if (commit) items.push(commit);
  }
  const see = items.length ? ` (See ${listFormat.format(items)})` : '';
  const dependencies = dependenciesUpdated.map(dependency => `  - ${dependency.name}@${dependency.newVersion}`);
  return [`- Updated dependencies${see}`, ...dependencies].join('\n');
}
