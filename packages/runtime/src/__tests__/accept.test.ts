import { expect, test } from 'vitest';
import { negotiateMediaType } from '../response';

const offers = [
  { mediaType: 'text/event-stream', explicit: true },
  { mediaType: 'text/plain', parameters: { charset: 'utf-8', title: 'a";,b' } },
  { mediaType: 'image/png' },
];

test.each([
  [undefined, 'text/plain'],
  ['', null],
  ['*/*', 'text/plain'],
  ['text/*', 'text/plain'],
  [' IMAGE/* ', 'image/png'],
  ['text/event-stream', 'text/event-stream'],
  ['*/png', null],
  ['image/png/extra', null],
  ['text/plain;q=0, */*', 'image/png'],
  ['text/plain;CHARSET="UTF-8";q=0, text/plain, image/*;q=0.1', 'image/png'],
  ['text/plain;title="a\\";,b";q=0, */*', 'image/png'],
  ['text/plain;charset=ascii;title="a\\";,b";CHARSET=utf-8', 'text/plain'],
  ['text/plain;charset=utf-8;title=bad, image/png', 'image/png'],
  ['text/plain, text/plain;charset=utf-8;q=0, image/png', 'image/png'],
  ['image/png;q=0.5, text/plain;q=0.5', 'image/png'],
  ['text/plain;q=0.0010, image/png;q=1.001', null],
] as const)('negotiates %s against explicit and ordinary offers', (accept, expected) => {
  expect(negotiateMediaType(accept, offers)).toBe(expected);
});

test.each(['*/*', 'text/*', 'tex/*', ' TEXT/EVENT-stream ', '*/png', 'text/', 'bad type/name', ''])(
  'applies the same rules to %s alone and in a list',
  range => {
    const candidates = [...offers, { mediaType: range }];
    expect(negotiateMediaType(range, candidates)).toBe(negotiateMediaType(range + ',', candidates));
  },
);
