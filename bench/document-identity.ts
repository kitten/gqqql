import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { print } from '@gqqql/printer';
import { parse } from '@gqqql/query-parser';

type AstValue = string | number | boolean | null | readonly AstValue[] |
  { readonly [key: string]: AstValue };

// FNV-1a/64. Keep the two 32-bit words separate so each update uses exact
// integer arithmetic. UTF-16 code units contribute two little-endian bytes.
class Fnv64 {
  private low = 0x84222325;
  private high = 0xcbf29ce4;

  private byte(byte: number): void {
    const low = (this.low ^ byte) >>> 0;
    const product = low * 0x1b3;
    this.low = product >>> 0;
    this.high = (Math.imul(this.high, 0x1b3) + (low << 8) + Math.floor(product / 0x100000000)) >>> 0;
  }

  word(value: number): void {
    this.byte(value & 0xff);
    this.byte((value >>> 8) & 0xff);
    this.byte((value >>> 16) & 0xff);
    this.byte(value >>> 24);
  }

  text(value: string): void {
    for (let index = 0; index < value.length; index++) {
      const unit = value.charCodeAt(index);
      this.byte(unit & 0xff);
      this.byte(unit >>> 8);
    }
  }

  digest(): string {
    return this.high.toString(16).padStart(8, '0') + this.low.toString(16).padStart(8, '0');
  }
}

function walk(value: AstValue, hash: Fnv64): void {
  if (value === null) {
    hash.word(0);
  } else if (typeof value === 'string') {
    hash.word(1);
    hash.word(value.length);
    hash.text(value);
  } else if (typeof value === 'number') {
    hash.word(2);
    hash.word(value);
  } else if (typeof value === 'boolean') {
    hash.word(value ? 3 : 4);
  } else if (Array.isArray(value)) {
    hash.word(5);
    hash.word(value.length);
    for (const item of value) walk(item, hash);
  } else {
    // Parser-produced nodes have fixed property order for each numeric kind.
    const fields = Object.values(value) as AstValue[];
    hash.word(6);
    hash.word(fields.length);
    for (const field of fields) walk(field, hash);
  }
}

function astHash(document: ReturnType<typeof parse>): string {
  const state = new Fnv64();
  walk(document as unknown as AstValue, state);
  return state.digest();
}

function textHash(input: string): string {
  const state = new Fnv64();
  state.text(input);
  return state.digest();
}

assert.equal(textHash(''), 'cbf29ce484222325');
assert.equal(textHash('a'), '089be207b544f1e4');
assert.notEqual(astHash(parse('{ a b }')), astHash(parse('{ b a }')));

export function identityCases(workloads: readonly { name: string; source: string }[]) {
  return workloads.map(({ name, source }) => {
    const document = parse(source);
    assert.equal(astHash(document), astHash(parse(source)));
    assert.equal(textHash(print(document)), textHash(print(parse(source))));
    return {
      workload: name,
      cases: [
        { name: 'walk AST + FNV-1a/64', run: () => astHash(document) },
        { name: 'print + FNV-1a/64', run: () => textHash(print(document)) },
        { name: 'print + SHA-256', run: () => hash('sha256', print(document), 'hex') },
      ],
    };
  });
}
