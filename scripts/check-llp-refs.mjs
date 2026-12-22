#!/usr/bin/env node
// @ref LLP 0002#documentation-authority
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commentIssues, markdownIssues } from './check-documentation.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LLP_DIR = join(ROOT, 'llp');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.tsx', '.js', '.mjs', '.cjs']);
const TEXT_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.tsx', '.js', '.mjs', '.cjs', '.tla', '.cfg', '.json', '.jsonc', '.yaml', '.yml', '.sh', '.md', '.txt']);
const REFERENCE_CHECKERS = new Set(['scripts/check-llp-refs.mjs', 'scripts/check-documentation.mjs']);
const MARKDOWN_METADATA = new Set(['AGENTS.md', 'LICENSE.md']);

const MEASUREMENT = /\d\s*(?:(?:[km]?ops?|req(?:uests?)?)\s*\/\s*s(?:ec(?:ond)?s?)?|(?:[µμunm]?s|bytes?)\s*\/\s*(?:op(?:eration)?|req(?:uest)?)|(?:[x×%]|percent)\s+(?:faster|slower|speedup|regression|improvement))\b/i;
const REF_RE = /@ref\s+LLP\s+(\d{4})(?:#([A-Za-z0-9._-]+))?/g;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*$/;
const INLINE_CODE_RE = /`([^`]*)`/g;
const HTML_TAG_RE = /<[^>]+>/g;
const MARKDOWN_LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;
const EXTERNAL_URL_RE = /\b(?:https?|file):\/\//i;
const MACHINE_LOCAL_RE = /(?:^|\s)(?:~\/git\/|\/Users\/|\/home\/)/;
const OBSOLETE_LLP_PATH_RE = /(?:^|[^\w-])llp[s][/\\]/i;
const OBSOLETE_LLP_LINK_RE = /(?:^|[/\\])llp[s](?:[/\\]|$)/i;
const ARCHIVE_HEADING_RE = /^(?:(?:rejected|abandoned|superseded)(?:-|$)|alternatives-considered(?:-|$))/;

const toPosix = (p) => p.split(sep).join('/');

function slugify(heading) {
  const text = heading.replace(INLINE_CODE_RE, '$1').replace(HTML_TAG_RE, '').trim().toLowerCase();
  let out = '';
  let previousDash = false;
  for (const char of text) {
    if (/[\p{L}\p{N}]/u.test(char)) {
      out += char;
      previousDash = false;
    } else if ((char === ' ' || char === '-') && !previousDash) {
      out += '-';
      previousDash = true;
    }
  }
  return out.replace(/^-+|-+$/g, '');
}

function loadLlpDocs(errors) {
  if (!existsSync(LLP_DIR)) throw new Error('Missing llp/ directory');
  const documents = new Map();
  for (const name of readdirSync(LLP_DIR).sort()) {
    if (!/^\d{4}-.*\.md$/.test(name)) continue;
    const number = name.slice(0, 4);
    if (documents.has(number)) errors.push(`Duplicate LLP number ${number}`);
    const path = join(LLP_DIR, name);
    const anchors = new Set();
    const seen = new Map();
    let inFence = false;
    const lines = readFileSync(path, 'utf8').split(/\r?\n/);
    if (!lines.some(line => /^\*\*Status:\*\* Active(?:\\)?$/.test(line))) {
      errors.push(`llp/${name}: only active LLPs belong in the numbered directory`);
    }
    for (const line of lines) {
      if (/^\s*```/.test(line)) inFence = !inFence;
      if (inFence) continue;
      const match = HEADING_RE.exec(line);
      if (!match) continue;
      const base = slugify(match[2]);
      if (!base) continue;
      if (ARCHIVE_HEADING_RE.test(base)) errors.push(`llp/${name}: remove historical section "${match[2]}" from active LLPs`);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      anchors.add(count === 0 ? base : `${base}-${count}`);
    }
    documents.set(number, { path, anchors });
  }
  if (documents.size === 0) throw new Error('No numbered LLP documents found');
  return documents;
}

function validateBoundary(documents, errors) {
  for (const { path } of documents.values()) {
    const rel = toPosix(relative(ROOT, path));
    readFileSync(path, 'utf8').split(/\r?\n/).forEach((line, index) => {
      const at = `${rel}:${index + 1}`;
      const prose = line.replace(INLINE_CODE_RE, '');
      if (EXTERNAL_URL_RE.test(prose)) errors.push(`${at}: LLP references an external URL`);
      if (MACHINE_LOCAL_RE.test(line)) errors.push(`${at}: LLP references a machine-local document`);
      for (const [, rawTarget] of line.matchAll(MARKDOWN_LINK_RE)) {
        const target = rawTarget.split('#', 1)[0];
        if (!target) continue;
        const resolved = resolve(dirname(path), target);
        if (!resolved.startsWith(ROOT + sep) || !existsSync(resolved)) {
          errors.push(`${at}: LLP link target is not an existing in-repository artifact`);
        }
      }
    });
  }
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
  const documents = loadLlpDocs(errors);
  validateBoundary(documents, errors);
  for (const path of scanFiles(ROOT, errors)) {
    const rel = toPosix(relative(ROOT, path));
    const source = readFileSync(path, 'utf8');
    const lines = source.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      if (extname(path) === '.md' && MEASUREMENT.test(line)) {
        errors.push(`${rel}:${index + 1}: keep benchmark results outside documentation`);
      }
      if (OBSOLETE_LLP_PATH_RE.test(line) || [...line.matchAll(MARKDOWN_LINK_RE)].some(([, target]) =>
        OBSOLETE_LLP_LINK_RE.test(target.split('#', 1)[0]))) {
        errors.push(`${rel}:${index + 1}: use the llp directory name`);
      }
    }
    if (/^llp\/\d{4}-[^/]+\.md$/.test(rel)) continue;
    if (extname(path) === '.md') {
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
    if (REFERENCE_CHECKERS.has(rel)) continue;
    lines.forEach((line, index) => {
      if (!line.includes('@ref')) return;
      const matches = [...line.matchAll(REF_RE)];
      if (matches.length === 0) {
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
  if (errors.length) {
    console.error('LLP reference check failed.');
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log('LLP reference check passed.');
}

main();
