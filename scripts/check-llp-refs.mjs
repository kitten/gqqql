#!/usr/bin/env node
// @ref LLP 0001#documentation-checks
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commentIssues, markdownIssues } from './check-documentation.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LLP_DIR = join(ROOT, 'llp');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.tsx', '.js', '.mjs', '.cjs']);
const TEXT_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.tsx', '.js', '.mjs', '.cjs', '.tla', '.cfg', '.json', '.jsonc', '.yaml', '.yml', '.sh', '.md', '.txt']);
const REFERENCE_CHECKERS = new Set(['scripts/check-llp-refs.mjs', 'scripts/check-documentation.mjs']);
const NUMBERED_LLP = /^llp\/\d{4}-[^/]+\.md$/;
const MARKDOWN_METADATA = new Set(['AGENTS.md', 'LICENSE.md']);

const MEASUREMENT = /\d\s*(?:(?:[km]?ops?|req(?:uests?)?)\s*\/\s*s(?:ec(?:ond)?s?)?|(?:[µμunm]?s|bytes?)\s*\/\s*(?:op(?:eration)?|req(?:uest)?)|(?:[x×%]|percent)\s+(?:faster|slower|speedup|regression|improvement))\b/i;
const REF_RE = /@ref\s+LLP\s+(\d{4})(?:#([A-Za-z0-9._-]+))?/g;
const HEADING_RE = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/;
const INLINE_CODE_RE = /`([^`]*)`/g;
const HTML_TAG_RE = /<[^>]+>/g;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(\s*(?:<([^>\n]*)>|([^\s)]+))(?:\s+(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^)\\]|\\.)*\)))?\s*\)/g;
const EXTERNAL_URL_RE = /\b(?:https?|file):\/\//i;
const MAIN_BLOB_PREFIX = 'https://github.com/kitten/gqqql/blob/main/';
const MACHINE_LOCAL_RE = /(?:^|\s)(?:~\/git\/|\/Users\/|\/home\/)/;
const OBSOLETE_LLP_PATH_RE = /(?:^|[^\w-])llp[s][/\\]/i;
const OBSOLETE_LLP_LINK_RE = /(?:^|[/\\])llp[s](?:[/\\]|$)/i;
const ARCHIVE_HEADING_RE = /^(?:(?:rejected|abandoned|superseded)(?:-|$)|alternatives-considered(?:-|$))/;

const toPosix = (p) => p.split(sep).join('/');

function linkDestination([, , enclosed, bare]) {
  return enclosed ?? bare;
}

function slugify(heading) {
  return heading.replace(MARKDOWN_LINK_RE, '$1').replace(HTML_TAG_RE, '')
    .replace(INLINE_CODE_RE, '$1').trim().toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replaceAll(' ', '-');
}

function indexMarkdown(source) {
  const anchors = new Set();
  const headings = [];
  let fence;
  const lines = source.split(/\r?\n/).map(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      const [, run, suffix] = marker;
      if (!fence) fence = run;
      else if (run.startsWith(fence) && !suffix.trim()) fence = undefined;
      return '';
    }
    if (fence) return '';
    const heading = HEADING_RE.exec(line)?.[1];
    if (heading) {
      const base = slugify(heading);
      let id = base;
      for (let n = 1; anchors.has(id); n++) id = base + '-' + n;
      anchors.add(id);
      headings.push({ base, heading });
    }
    return line.replace(INLINE_CODE_RE, 'code');
  });
  return { anchors, headings, text: lines.join('\n') };
}

function validateLinks(path, text, documents, errors) {
  const rel = toPosix(relative(ROOT, path));
  for (const match of text.matchAll(MARKDOWN_LINK_RE)) {
    const raw = linkDestination(match);
    function report(message) {
      const line = text.slice(0, match.index).split('\n').length;
      errors.push(`${rel}:${line}: ${message}`);
    }
    const published = raw.startsWith(MAIN_BLOB_PREFIX);
    if (!published && /^(?:[a-z][\w+.-]*:|\/\/)/i.test(raw)) {
      if (NUMBERED_LLP.test(rel) && !EXTERNAL_URL_RE.test(raw)) report('LLP references an external URL');
      continue;
    }
    const destination = published ? raw.slice(MAIN_BLOB_PREFIX.length) : raw;
    const [file, fragment = ''] = destination.split(/#(.*)/);
    let target, anchor;
    try {
      const base = published ? ROOT : dirname(path);
      target = published || file ? resolve(base, decodeURIComponent(file)) : path;
      anchor = decodeURIComponent(fragment);
    } catch {
      report('invalid link encoding ' + raw);
      continue;
    }
    if (!target.startsWith(ROOT + sep) || !existsSync(target) || (published && !statSync(target).isFile())) {
      report('link target is not an existing in-repository artifact: ' + raw);
    } else if (anchor && extname(target) === '.md' && !documents.get(target)?.anchors.has(anchor)) {
      report('missing Markdown heading #' + anchor + ' in ' + toPosix(relative(ROOT, target)));
    }
  }
}

function loadLlpDocs(markdownFiles, errors) {
  if (!existsSync(LLP_DIR)) throw new Error('Missing llp/ directory');
  const documents = new Map();
  for (const name of readdirSync(LLP_DIR).sort()) {
    if (!/^\d{4}-.*\.md$/.test(name)) continue;
    const number = name.slice(0, 4);
    if (documents.has(number)) errors.push(`Duplicate LLP number ${number}`);
    const path = join(LLP_DIR, name);
    const source = readFileSync(path, 'utf8');
    const doc = indexMarkdown(source);
    markdownFiles.set(path, doc);
    const { anchors, headings } = doc;
    if (!/^\*\*Status:\*\* Active(?:\\)?$/m.test(source)) {
      errors.push(`llp/${name}: only active LLPs belong in the numbered directory`);
    }
    for (const { base, heading } of headings) {
      if (ARCHIVE_HEADING_RE.test(base)) errors.push(`llp/${name}: remove historical section "${heading}" from active LLPs`);
    }
    documents.set(number, { path, anchors });
  }
  if (documents.size === 0) throw new Error('No numbered LLP documents found');
  return documents;
}

function* scanFiles(dir, errors) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const { name } = entry;
    const path = join(dir, name);
    if (name.toLowerCase() === 'llps') errors.push(`${toPosix(relative(ROOT, path))}: use the llp directory name`);
    if (entry.isDirectory()) {
      if (dir === ROOT && /^\.oracle-gaps-\d+$/.test(name)) continue;
      if (!SKIP_DIRS.has(name)) yield* scanFiles(path, errors);
    } else if (entry.isFile() && (TEXT_EXTENSIONS.has(extname(name)) || name === '.gitignore')) {
      yield path;
    }
  }
}

function main() {
  const errors = [];
  const markdownFiles = new Map();
  const documents = loadLlpDocs(markdownFiles, errors);
  for (const path of scanFiles(ROOT, errors)) {
    const rel = toPosix(relative(ROOT, path));
    const source = readFileSync(path, 'utf8');
    const lines = source.split(/\r?\n/);
    const numbered = NUMBERED_LLP.test(rel);
    for (const [index, line] of lines.entries()) {
      if (numbered) {
        const at = `${rel}:${index + 1}`;
        if (EXTERNAL_URL_RE.test(line.replace(INLINE_CODE_RE, ''))) errors.push(`${at}: LLP references an external URL`);
        if (MACHINE_LOCAL_RE.test(line)) errors.push(`${at}: LLP references a machine-local document`);
      }
      if (extname(path) === '.md' && MEASUREMENT.test(line)) {
        errors.push(`${rel}:${index + 1}: keep benchmark results outside documentation`);
      }
      if (OBSOLETE_LLP_PATH_RE.test(line) || [...line.matchAll(MARKDOWN_LINK_RE)].some(match =>
        OBSOLETE_LLP_LINK_RE.test(linkDestination(match).split('#', 1)[0]))) {
        errors.push(`${rel}:${index + 1}: use the llp directory name`);
      }
    }
    if (numbered) continue;
    if (extname(path) === '.md') {
      if (!rel.startsWith('.scratch/')) markdownFiles.set(path, indexMarkdown(source));
      if (!MARKDOWN_METADATA.has(rel)) for (const line of markdownIssues(source, rel === 'llp/references.md')) {
        errors.push(`${rel}:${line}: record rules, justifications and exceptions in an LLP or TLA+ model`);
      }
      continue;
    }
    if (SOURCE_EXTENSIONS.has(extname(path)) && !/^packages\/[^/]+\/tla\/[^/]+\.ts$/.test(rel)) {
      for (const { line } of commentIssues(rel, source)) {
        errors.push(`${rel}:${line}: use an LLP reference or a NOTE(@kitten) about non-obvious local intent`);
      }
    }
    lines.forEach((line, index) => {
      if (!line.includes('@ref')) return;
      const matches = [...line.matchAll(REF_RE)];
      if (matches.length === 0 && !REFERENCE_CHECKERS.has(rel)) {
        errors.push(`${rel}:${index + 1}: unsupported @ref syntax`);
        return;
      }
      for (const [, number, anchor] of matches) {
        const document = documents.get(number);
        if (!document) errors.push(`${rel}:${index + 1}: references missing LLP ${number}`);
        else if (anchor && !document.anchors.has(anchor)) {
          errors.push(`${rel}:${index + 1}: anchor #${anchor} not found in LLP ${number} (${toPosix(relative(ROOT, document.path))})`);
        }
      }
    });
  }
  for (const [path, doc] of markdownFiles) validateLinks(path, doc.text, markdownFiles, errors);
  if (errors.length) {
    console.error('LLP reference check failed.');
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log('LLP reference check passed.');
}

main();
