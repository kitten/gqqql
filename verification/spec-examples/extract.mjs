import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const edition = 'https://spec.graphql.org/September2026/';
export const htmlSha256 = '9fb86ac1d89201668261ee9536cd3b487dff1c81317ad9ce5a12235fb27bf615';
export const inventorySha256 = 'd59a32023ffe05c91da695ed098a9cc197fcb4630539bc8e8b00f2a6e70ed1aa';

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function extract(html) {
  assert.equal(sha256(html), htmlSha256, 'Published HTML SHA-256');
  const sections = [];
  const cases = [];
  const blocks = /<section\b[^>]*>|<\/section>|<pre\b[^>]*\bclass="spec-(?:counter-)?example"[^>]*>[\s\S]*?<\/pre>/g;
  for (const [block] of html.toString('utf8').matchAll(blocks)) {
    if (block.startsWith('<section')) {
      sections.push({
        anchor: block.match(/\bid="([^"]+)"/)?.[1],
        number: block.match(/\bsecid="([^"]+)"/)?.[1],
      });
    } else if (block === '</section>') {
      assert.ok(sections.pop(), 'Unexpected section closing tag');
    } else {
      const [, attrs, number, markup] = block.match(/^<pre ([^>]+)><a [^>]+>(?:Counter )?Example № (\d+)<\/a><code>([\s\S]*)<\/code><\/pre>$/);
      const section = sections.findLast(item => item.number).number;
      const anchor = sections.at(-1).anchor;
      const id = attrs.match(/\bid="([^"]+)"/)[1];
      const kind = attrs.includes('class="spec-counter-example"') ? 'counterexample' : 'example';
      const source = decodeURIComponent(attrs.match(/\bdata-source="([^"]+)"/)[1]);
      const language = attrs.match(/\bdata-language="([^"]+)"/)?.[1] ?? 'text';
      const plain = markup.replace(/<span\b[^>]*>|<\/span>/g, '');
      assert.doesNotMatch(plain, /<\/?[a-z][^>]*>|&(?!(?:amp);)[\w#]+;/i);
      const code = plain.replaceAll('&amp;', '&');
      cases.push({ number: Number(number), id, section, anchor, kind, language, source, sha256: sha256(code), code });
    }
  }
  assert.equal(sections.length, 0);
  assert.equal(cases.filter(item => item.kind === 'example').length, 153);
  assert.equal(cases.filter(item => item.kind === 'counterexample').length, 65);
  assert.equal(new Set(cases.map(item => item.id)).size, cases.length);
  cases.forEach((item, index) => assert.equal(item.number, index + 1));
  return cases;
}

export function inventory(cases) {
  return {
    edition, htmlSha256,
    cases: cases.map(({ code, ...metadata }) => metadata),
  };
}

export function inventoryDigest(cases) {
  return sha256(JSON.stringify(inventory(cases), (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item));
}

export function verifyInventory(cases) {
  assert.equal(inventoryDigest(cases), inventorySha256, 'Local fixture inventory matches the published edition');
}
