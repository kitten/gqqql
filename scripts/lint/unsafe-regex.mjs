// @ref LLP 0001#tooling-rules
import { unwrap } from './ast.mjs';

const INF = Infinity;
const DIGIT = [[0x30, 0x39]];
const WORD = [[0x30, 0x39], [0x41, 0x5a], [0x5f, 0x5f], [0x61, 0x7a]];
const SPACE = [
  [0x09, 0x0d], [0x20, 0x20], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a],
  [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000], [0xfeff, 0xfeff],
];
const LINE = [[0x0a, 0x0a], [0x0d, 0x0d], [0x2028, 0x2029]];

function union(left, right) {
  const ranges = [...left, ...right].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const [lo, hi] of ranges) {
    const last = out.at(-1);
    if (!last || lo > last[1] + 1) out.push([lo, hi]);
    else if (hi > last[1]) last[1] = hi;
  }
  return out;
}

function intersect(left, right) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const lo = Math.max(left[i][0], right[j][0]);
    const hi = Math.min(left[i][1], right[j][1]);
    if (lo <= hi) out.push([lo, hi]);
    if (left[i][1] < right[j][1]) i++;
    else j++;
  }
  return out;
}

function intersects(left, right) {
  return intersect(left, right).length > 0;
}

function complement(set, max) {
  const out = [];
  let cursor = 0;
  for (const [lo, hi] of set) {
    if (lo > cursor) out.push([cursor, lo - 1]);
    cursor = hi + 1;
  }
  if (cursor <= max) out.push([cursor, max]);
  return out;
}

function caseFold(set) {
  const extra = [];
  for (const [lo, hi] of set) {
    const lowerLo = Math.max(lo, 0x61);
    const lowerHi = Math.min(hi, 0x7a);
    if (lowerLo <= lowerHi) extra.push([lowerLo - 32, lowerHi - 32]);
    const upperLo = Math.max(lo, 0x41);
    const upperHi = Math.min(hi, 0x5a);
    if (upperLo <= upperHi) extra.push([upperLo + 32, upperHi + 32]);
  }
  return extra.length ? union(set, extra) : set;
}

function point(code) {
  return [[code, code]];
}

function parsePattern(pattern, flags) {
  const unicode = flags.includes('u') || flags.includes('v');
  const ignoreCase = flags.includes('i');
  const dotAll = flags.includes('s');
  const maxCode = unicode ? 0x10ffff : 0xffff;
  const dot = dotAll ? [[0, maxCode]] : complement(LINE, maxCode);
  let index = 0;

  function fail() {
    throw new Error('unparsed');
  }

  function finalize(set, negate = false) {
    const folded = ignoreCase ? caseFold(set) : set;
    return negate ? complement(folded, maxCode) : folded;
  }

  function chars(set, negate = false) {
    return { type: 'chars', set: finalize(set, negate) };
  }

  function raw(set, code) {
    return code === undefined ? { set } : { set, cp: code };
  }

  function readHex(count) {
    let value = 0;
    for (let step = 0; step < count; step++) {
      const digit = pattern.charCodeAt(index++);
      const add = digit >= 48 && digit <= 57 ? digit - 48
        : digit >= 97 && digit <= 102 ? digit - 87
          : digit >= 65 && digit <= 70 ? digit - 55 : fail();
      value = value * 16 + add;
    }
    return value;
  }

  function escape(inClass) {
    if (pattern[index++] !== '\\' || index > pattern.length) fail();
    const mark = pattern[index];
    if (mark === undefined) fail();
    index++;
    if (mark === 'd') return inClass ? raw(DIGIT) : chars(DIGIT);
    if (mark === 'D') return inClass ? raw(complement(DIGIT, maxCode)) : chars(DIGIT, true);
    if (mark === 'w') return inClass ? raw(WORD) : chars(WORD);
    if (mark === 'W') return inClass ? raw(complement(WORD, maxCode)) : chars(WORD, true);
    if (mark === 's') return inClass ? raw(SPACE) : chars(SPACE);
    if (mark === 'S') return inClass ? raw(complement(SPACE, maxCode)) : chars(SPACE, true);
    const single = code => inClass ? raw(point(code), code) : chars(point(code));
    if (mark === 'n') return single(10);
    if (mark === 'r') return single(13);
    if (mark === 't') return single(9);
    if (mark === 'v') return single(11);
    if (mark === 'f') return single(12);
    if (mark === '0') return single(0);
    if (mark === 'x') return single(readHex(2));
    if (mark === 'u') {
      if (pattern[index] === '{') {
        index++;
        const start = index;
        while (/^[0-9a-fA-F]$/.test(pattern[index] ?? '')) index++;
        if (pattern[index] !== '}' || index === start) fail();
        const code = Number.parseInt(pattern.slice(start, index), 16);
        index++;
        if (code > maxCode) fail();
        return single(code);
      }
      return single(readHex(4));
    }
    if (mark === 'b') return inClass ? single(8) : { type: 'empty' };
    if (mark === 'B') return inClass ? fail() : { type: 'empty' };
    if (mark === 'c') {
      const code = pattern.charCodeAt(index++);
      if (!code) fail();
      return single(code & 31);
    }
    if (mark >= '1' && mark <= '9') fail();
    if (mark === 'p' || mark === 'P' || mark === 'k') fail();
    const code = pattern.codePointAt(index - 1);
    if (code > 0xffff) index++;
    return single(code);
  }

  function classAtom() {
    if (pattern[index] === '\\') return escape(true);
    const code = pattern.codePointAt(index);
    if (code === undefined) fail();
    index += code > 0xffff ? 2 : 1;
    return raw(point(code), code);
  }

  function characterClass() {
    index++;
    const negate = pattern[index] === '^' ? (index++, true) : false;
    let set = [];
    let content = false;
    while (index < pattern.length) {
      if (pattern[index] === ']' && content) break;
      content = true;
      const atom = classAtom();
      if (pattern[index] === '-' && index + 1 < pattern.length && pattern[index + 1] !== ']') {
        index++;
        const end = classAtom();
        if (atom.cp === undefined || end.cp === undefined || atom.cp > end.cp) fail();
        set = union(set, [[atom.cp, end.cp]]);
      } else set = union(set, atom.set);
    }
    if (pattern[index] !== ']') fail();
    index++;
    return chars(set, negate);
  }

  function readInt() {
    const start = index;
    while (pattern.charCodeAt(index) >= 48 && pattern.charCodeAt(index) <= 57) index++;
    return index === start ? null : Number(pattern.slice(start, index));
  }

  function quantify(atom) {
    const mark = pattern[index];
    let min = 0;
    let max = 0;
    if (mark === '*') { index++; min = 0; max = INF; }
    else if (mark === '+') { index++; min = 1; max = INF; }
    else if (mark === '?') { index++; min = 0; max = 1; }
    else if (mark === '{') {
      const saved = index;
      index++;
      const lower = readInt();
      if (lower === null) { index = saved; return atom; }
      min = lower;
      if (pattern[index] === ',') {
        index++;
        if (pattern[index] === '}') max = INF;
        else {
          const upper = readInt();
          if (upper === null || upper < lower) { index = saved; return atom; }
          max = upper;
        }
      } else max = lower;
      if (pattern[index] !== '}') { index = saved; return atom; }
      index++;
    } else return atom;
    if (pattern[index] === '?') index++;
    return { type: 'repeat', min, max, body: atom };
  }

  function atom() {
    const mark = pattern[index];
    if (mark === undefined || mark === '|' || mark === ')' || mark === '*' || mark === '+' || mark === '?') fail();
    if (mark === '(') return group();
    if (mark === '[') return characterClass();
    if (mark === '\\') return escape(false);
    if (mark === '.') { index++; return chars(dot); }
    if (mark === '^' || mark === '$') { index++; return { type: 'empty' }; }
    const code = pattern.codePointAt(index);
    index += code > 0xffff ? 2 : 1;
    return chars(point(code));
  }

  function group() {
    index++;
    let assertion = false;
    if (pattern[index] === '?') {
      index++;
      const kind = pattern[index++];
      if (kind === ':') assertion = false;
      else if (kind === '=' || kind === '!') assertion = true;
      else if (kind === '<') {
        const next = pattern[index++];
        if (next === '=' || next === '!') assertion = true;
        else {
          while (index < pattern.length && pattern[index] !== '>') index++;
          if (pattern[index] !== '>') fail();
          index++;
        }
      } else fail();
    }
    const body = alternative();
    if (pattern[index] !== ')') fail();
    index++;
    return assertion ? { type: 'assert', body } : { type: 'group', body };
  }

  function concat() {
    const parts = [];
    while (index < pattern.length && pattern[index] !== '|' && pattern[index] !== ')') parts.push(quantify(atom()));
    if (parts.length === 0) return { type: 'empty' };
    if (parts.length === 1) return parts[0];
    return { type: 'concat', parts };
  }

  function alternative() {
    const arms = [concat()];
    while (pattern[index] === '|') {
      index++;
      arms.push(concat());
    }
    return arms.length === 1 ? arms[0] : { type: 'alt', arms };
  }

  try {
    const tree = alternative();
    if (index !== pattern.length) return null;
    return tree;
  } catch {
    return null;
  }
}

function summary(node) {
  if (node.summary) return node.summary;
  let result;
  if (node.type === 'empty' || node.type === 'assert') result = { nullable: true, start: [], end: [] };
  else if (node.type === 'chars') result = { nullable: false, start: node.set, end: node.set };
  else if (node.type === 'group') result = summary(node.body);
  else if (node.type === 'repeat') {
    const body = summary(node.body);
    result = { nullable: node.min === 0 || body.nullable, start: body.start, end: body.end };
  } else if (node.type === 'alt') {
    result = { nullable: false, start: [], end: [] };
    for (const arm of node.arms) {
      const armSummary = summary(arm);
      result = {
        nullable: result.nullable || armSummary.nullable,
        start: union(result.start, armSummary.start),
        end: union(result.end, armSummary.end),
      };
    }
  } else {
    let nullable = true;
    let start = [];
    for (const part of node.parts) {
      const partSummary = summary(part);
      if (nullable) start = union(start, partSummary.start);
      if (!partSummary.nullable) nullable = false;
    }
    let end = [];
    let open = true;
    for (let cursor = node.parts.length - 1; cursor >= 0; cursor--) {
      const partSummary = summary(node.parts[cursor]);
      if (open) end = union(end, partSummary.end);
      if (!partSummary.nullable) open = false;
    }
    result = { nullable, start, end };
  }
  node.summary = result;
  return result;
}

function sequence(nodes) {
  const parts = [];
  for (const node of nodes) {
    if (!node || node.type === 'empty') continue;
    if (node.type === 'concat') parts.push(...node.parts);
    else parts.push(node);
  }
  if (parts.length === 0) return { type: 'empty' };
  if (parts.length === 1) return parts[0];
  return { type: 'concat', parts };
}

function splitAround(node, target) {
  if (node === target) return { prefix: { type: 'empty' }, suffix: { type: 'empty' }, crossed: false };
  if (!node || node.type === 'chars' || node.type === 'empty') return null;
  if (node.type === 'group' || node.type === 'repeat') return splitAround(node.body, target);
  if (node.type === 'assert') {
    const inner = splitAround(node.body, target);
    return inner && { prefix: inner.prefix, suffix: inner.suffix, crossed: true };
  }
  if (node.type === 'alt') {
    for (const arm of node.arms) {
      const inner = splitAround(arm, target);
      if (inner) return inner;
    }
    return null;
  }
  for (let cursor = 0; cursor < node.parts.length; cursor++) {
    const inner = splitAround(node.parts[cursor], target);
    if (!inner) continue;
    return {
      prefix: sequence([sequence(node.parts.slice(0, cursor)), inner.prefix]),
      suffix: sequence([inner.suffix, sequence(node.parts.slice(cursor + 1))]),
      crossed: inner.crossed,
    };
  }
  return null;
}

function walk(node, visit) {
  if (!node) return;
  visit(node);
  if (node.type === 'concat') for (const part of node.parts) walk(part, visit);
  else if (node.type === 'alt') for (const arm of node.arms) walk(arm, visit);
  else if (node.body) walk(node.body, visit);
}

function compile(node) {
  let next = 0;
  const edges = [];
  const start = next++;
  const accept = next++;
  function link(from, to, set) { edges.push({ from, to, set }); }
  function build(current, from, to) {
    if (current.type === 'empty' || current.type === 'assert') link(from, to, null);
    else if (current.type === 'chars') link(from, to, current.set);
    else if (current.type === 'group') build(current.body, from, to);
    else if (current.type === 'alt') for (const arm of current.arms) build(arm, from, to);
    else if (current.type === 'concat') {
      let cursor = from;
      current.parts.forEach((part, partIndex) => {
        const destination = partIndex === current.parts.length - 1 ? to : next++;
        build(part, cursor, destination);
        cursor = destination;
      });
    } else if (current.max === INF) {
      let cursor = from;
      for (let copy = 0; copy < current.min; copy++) {
        const destination = next++;
        build(current.body, cursor, destination);
        cursor = destination;
      }
      const loop = next++;
      link(cursor, loop, null);
      link(loop, to, null);
      build(current.body, loop, loop);
    } else if (current.max === 0) link(from, to, null);
    else {
      let cursor = from;
      for (let copy = 0; copy < current.max; copy++) {
        if (copy >= current.min) link(cursor, to, null);
        const destination = copy === current.max - 1 ? to : next++;
        build(current.body, cursor, destination);
        cursor = destination;
      }
    }
  }
  build(node, start, accept);
  const adjacent = Array.from({ length: next }, () => []);
  for (const edge of edges) adjacent[edge.from].push(edge);
  return { start, accept, adjacent, count: next };
}

function closure(adjacent, seeds) {
  const seen = new Uint8Array(adjacent.length);
  const out = [];
  const stack = [];
  for (const seed of seeds) {
    if (seen[seed]) continue;
    seen[seed] = 1;
    stack.push(seed);
    out.push(seed);
  }
  while (stack.length) {
    const state = stack.pop();
    for (const edge of adjacent[state]) {
      if (edge.set !== null || seen[edge.to]) continue;
      seen[edge.to] = 1;
      stack.push(edge.to);
      out.push(edge.to);
    }
  }
  return out;
}

function canFinish(machine) {
  const reverse = Array.from({ length: machine.count }, () => []);
  for (let state = 0; state < machine.count; state++) {
    for (const edge of machine.adjacent[state]) reverse[edge.to].push(state);
  }
  const can = new Uint8Array(machine.count);
  const stack = [machine.accept];
  can[machine.accept] = 1;
  while (stack.length) {
    const state = stack.pop();
    for (const from of reverse[state]) {
      if (can[from]) continue;
      can[from] = 1;
      stack.push(from);
    }
  }
  return can;
}

function coversPrefix(left, right) {
  const pattern = compile(left);
  const other = compile(right);
  const finish = canFinish(other);
  const queue = [];
  const seen = new Set();
  function enqueue(leftState, rightState, progressed) {
    const key = (leftState + rightState * pattern.count) * 2 + (progressed ? 1 : 0);
    if (seen.has(key)) return;
    seen.add(key);
    queue.push([leftState, rightState, progressed]);
  }
  const leftStart = closure(pattern.adjacent, [pattern.start]);
  const rightStart = closure(other.adjacent, [other.start]);
  for (const leftState of leftStart) {
    for (const rightState of rightStart) enqueue(leftState, rightState, false);
  }
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const [leftState, rightState, progressed] = queue[cursor];
    if (progressed && leftState === pattern.accept && finish[rightState]) return true;
    for (const leftEdge of pattern.adjacent[leftState]) {
      if (leftEdge.set === null) continue;
      for (const rightEdge of other.adjacent[rightState]) {
        if (rightEdge.set === null || !intersects(leftEdge.set, rightEdge.set)) continue;
        const leftNext = closure(pattern.adjacent, [leftEdge.to]);
        const rightNext = closure(other.adjacent, [rightEdge.to]);
        for (const nextLeft of leftNext) {
          for (const nextRight of rightNext) enqueue(nextLeft, nextRight, true);
        }
      }
    }
  }
  return false;
}

function alternationOverlaps(body) {
  let found = false;
  walk(body, node => {
    if (found || node.type !== 'alt') return;
    const overlaps = node.arms.some((arm, index) => node.arms.some((other, otherIndex) =>
      index !== otherIndex && coversPrefix(arm, other)));
    if (!overlaps) return;
    const split = splitAround(body, node);
    const set = alphabet(node);
    if (!split || split.crossed
      || suffixSettles(split.suffix, set) === 'fixed' && suffixSettles(split.prefix, set) !== 'ambiguous') return;
    if (node.arms.some(arm => coversPrefix(arm, body))) found = true;
  });
  return found;
}

function alphabet(node) {
  if (!node || node.type === 'empty' || node.type === 'assert') return [];
  if (node.type === 'chars') return node.set;
  if (node.type === 'group' || node.type === 'repeat') return alphabet(node.body);
  if (node.type === 'alt') return node.arms.reduce((set, arm) => union(set, alphabet(arm)), []);
  if (node.type === 'concat') return node.parts.reduce((set, part) => union(set, alphabet(part)), []);
  return [];
}

function scanSuffix(node, set) {
  if (!node || node.type === 'empty' || node.type === 'assert') return 'open';
  if (node.type === 'chars') return intersects(node.set, set) ? 'overlap' : 'fixed';
  if (node.type === 'group') return scanSuffix(node.body, set);
  if (node.type === 'repeat') {
    if (node.max !== node.min && intersects(alphabet(node.body), set)) return 'ambiguous';
    if (node.min === 0) return 'open';
    return scanSuffix(node.body, set);
  }
  if (node.type === 'alt') {
    const arms = node.arms.map(arm => scanSuffix(arm, set));
    if (arms.every(arm => arm === 'fixed')) return 'fixed';
    if (arms.some(arm => arm === 'ambiguous')) return 'ambiguous';
    return 'open';
  }
  if (node.type === 'concat') {
    for (const part of node.parts) {
      const scanned = scanSuffix(part, set);
      if (scanned === 'fixed') return 'fixed';
      if (scanned === 'ambiguous') return 'ambiguous';
    }
    return 'open';
  }
  return 'open';
}

function suffixSettles(node, set) {
  if (!node || node.type === 'empty' || node.type === 'assert') return 'open';
  if (node.type === 'chars') return intersects(node.set, set) ? 'overlap' : 'fixed';
  if (node.type === 'group') return suffixSettles(node.body, set);
  if (node.type === 'repeat') {
    if (node.max !== node.min && intersects(alphabet(node.body), set)) return 'ambiguous';
    if (node.min === 0) return 'open';
    return suffixSettles(node.body, set);
  }
  if (node.type === 'alt') {
    const overlaps = node.arms.some((arm, index) => node.arms.some((other, otherIndex) =>
      index !== otherIndex && coversPrefix(arm, other)));
    if (overlaps && intersects(alphabet(node), set)) return 'ambiguous';
    const arms = node.arms.map(arm => suffixSettles(arm, set));
    if (arms.every(arm => arm === 'fixed')) return 'fixed';
    if (arms.some(arm => arm === 'ambiguous')) return 'ambiguous';
    return 'open';
  }
  if (node.type === 'concat') {
    for (const part of node.parts) {
      const scanned = suffixSettles(part, set);
      if (scanned === 'fixed') return 'fixed';
      if (scanned === 'ambiguous') return 'ambiguous';
    }
    return 'open';
  }
  return 'open';
}

function nestedOverlap(body, inner, split) {
  if (scanSuffix(split.suffix, alphabet(inner.body)) === 'fixed') return false;
  const prefix = summary(split.prefix);
  const suffix = summary(split.suffix);
  const innerSummary = summary(inner);
  let outer = body;
  while (outer.type === 'group') outer = outer.body;
  const outerSummary = summary(outer);
  if (prefix.nullable && suffix.nullable) return innerSummary.end.length > 0;
  if (suffix.nullable) {
    if (intersects(innerSummary.end, outerSummary.start)) return true;
  } else if (intersects(innerSummary.end, suffix.start)) return true;
  if (prefix.nullable) {
    if (intersects(innerSummary.start, outerSummary.end)) return true;
  } else if (intersects(innerSummary.start, prefix.end)) return true;
  return false;
}

function catastrophic(tree) {
  const variable = [];
  const unbounded = [];
  walk(tree, node => {
    if (node.type !== 'repeat' || node.max === node.min) return;
    variable.push(node);
    if (node.max === INF) unbounded.push(node);
  });
  for (const outer of unbounded) {
    if (alternationOverlaps(outer.body)) return true;
    for (const inner of variable) {
      if (inner === outer) continue;
      const split = splitAround(outer.body, inner);
      if (!split || split.crossed) continue;
      if (nestedOverlap(outer.body, inner, split)) return true;
    }
  }
  return false;
}

export function classifyPattern(pattern, flags = '') {
  const tree = parsePattern(pattern, flags);
  if (!tree) return 'unparsed';
  return catastrophic(tree) ? 'unsafe' : 'safe';
}

function staticString(expression) {
  const node = unwrap(expression);
  if (!node) return;
  if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : undefined;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis.map(quasi => quasi.value.cooked ?? quasi.value.raw).join('');
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = staticString(node.left);
    const right = staticString(node.right);
    if (typeof left === 'string' && typeof right === 'string') return left + right;
  }
}

function isRegExp(context, callee) {
  const node = unwrap(callee);
  if (node?.type === 'Identifier' && node.name === 'RegExp') {
    const reference = context.sourceCode.getScope(node).references.find(item => item.identifier === node);
    return !reference?.resolved?.defs.length;
  }
  return node?.type === 'MemberExpression' && !node.computed
    && node.object.type === 'Identifier' && node.object.name === 'globalThis'
    && node.property.type === 'Identifier' && node.property.name === 'RegExp';
}

const noUnsafeRegex = {
  create(context) {
    function report(node) {
      context.report({ node, message: 'This regular expression can catastrophically backtrack.' });
    }
    function check(node, pattern, flags) {
      if (classifyPattern(pattern, flags) === 'unsafe') report(node);
    }
    function constructed(node) {
      if (!isRegExp(context, node.callee)) return;
      const [pattern, flags] = node.arguments;
      if (!pattern) return;
      const expression = unwrap(pattern);
      if (expression?.type === 'Literal' && expression.regex) return;
      const text = staticString(pattern);
      if (typeof text !== 'string') {
        report(node);
        return;
      }
      const flagText = flags ? staticString(flags) : '';
      check(node, text, typeof flagText === 'string' ? flagText : 'is');
    }
    return {
      Literal(node) {
        if (node.regex) check(node, node.regex.pattern, node.regex.flags);
      },
      CallExpression: constructed,
      NewExpression: constructed,
    };
  },
};

export default noUnsafeRegex;
