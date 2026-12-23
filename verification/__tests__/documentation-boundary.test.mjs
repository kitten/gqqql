// @ref LLP 0001#documentation-checks
import { expect, test } from 'vitest';
import { commentIssues, markdownIssues } from '../../scripts/check-documentation.mjs';

test('rejects explicit repository rules and decision headings in support Markdown', () => {
  const markdown = [
    '## Project policy', '',
    'The repository', 'must adopt this approach.', '',
    '- **Never** reuse another package.', '',
    'Decision: make it the default.',
  ].join('\n');
  expect(markdownIssues(markdown)).toEqual([1, 4, 6, 8]);
});

test('accepts attributed source material, fenced examples and benchmark measurements', () => {
  const markdown = [
    '## Benchmark results',
    '> The upstream spec uses MUST for this check.', '',
    '~~~md', '## Rules', 'Never call the helper.', '~~~', '',
    'The warmed candidate ran at 100 operations per second.',
  ].join('\n');
  expect(markdownIssues(markdown)).toEqual([]);
});

test('accepts plain algorithm lines directly under a leading LLP reference', () => {
  const code = [
    '// @ref LLP 0008#field-merge-scope-visitation',
    '// Spec §5.3.2 unfolds every spread path and compares every field pair.',
    '// This walk groups one response name by signature.',
    'export const merge = 1;',
    '// A later note is an exception.',
  ].join('\n');
  expect(commentIssues('fixture.ts', code).map(issue => issue.line)).toEqual([5]);
});

test('ends plain algorithm lines at a blank line or a policy statement', () => {
  for (const gap of [
    '', '// This must apply.', '// Keep legacy admission rules in this file.',
    '// Run the project release script on every change.', '// Use the operator account to publish.',
    '// One walk collects names. Run the formatter.', '// Reject the current design.', '// A value is interned. Retain existing checks.',
  ]) {
    const code = ['// @ref LLP 0008', gap, '// A separate paragraph.', 'export const merge = 1;'];
    expect(commentIssues('fixture.ts', code.join('\n')).map(issue => issue.line)).toEqual(
      gap ? [2, 3] : [3],
    );
  }
});

test('rejects inline comment rationale without confusing it with literal text', () => {
  const code = [
    'const path = "https://example.test/rules";',
    'const sample = `/* this is part of the fixture */`;',
    'const pattern = /\\/\\//;',
    'const key = 1; // This is an exception.',
    '/* NOTE(@kitten): Test this first because it is faster. */',
    '// NOTE(@kitten): The zero slot is the sentinel.',
    '/** @internal */',
    '// @ref LLP 0002#documentation-authority',
  ].join('\n');
  expect(commentIssues('fixture.ts', code).map(issue => issue.line)).toEqual([4, 5]);
});

test('distinguishes export descriptions and line references from policy and block references', () => {
  const code = [
    '// @ref LLP 0009#field-plans',
    '/** Collects fields for a selection. */',
    'export function collect() {}',
    '/** Callers must validate the document. */',
    'export type Request = string;',
    '/** Reuses the plan because it saves work. */',
    'export const plan = {};',
    '/** @ref LLP 0009#field-plans */',
    'export interface Field {}',
    '/** A private binding. */',
    'const local = 1;',
    '/** Collects fields. Do not call this directly. */',
    'export function fields() {}',
    '/** A list of fields. */',
    '/** @internal */',
    'export type Fields = string[];',
  ].join('\n');
  expect(commentIssues('fixture.ts', code).map(issue => issue.line)).toEqual([4, 6, 8, 10, 12]);
});

test('reports an imperative design disposition in a support document', () => {
  const evidence = 'The candidate ran at 100 ops/s.\nKeep the current shape.';
  expect(markdownIssues(evidence, true)).toEqual([2]);
});
