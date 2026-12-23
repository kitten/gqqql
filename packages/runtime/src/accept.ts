type MediaRange = {
  readonly media: string;
  readonly key: string | undefined;
  readonly value: string | undefined;
  readonly parameters: ReadonlyMap<string, string> | undefined;
  readonly quality: number;
};

const mediaRange = /^[!#$%&'*+.^_`|~0-9a-z-]+\/[!#$%&'*+.^_`|~0-9a-z-]+$/;
const weight = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

function separator(header: string, start: number): number {
  let quoted = false;
  for (let i = start; i < header.length; i++) {
    const char = header[i];
    if (quoted && char === '\\') i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && (char === ',' || char === ';')) return i;
  }
  return header.length;
}

function validRange(media: string) {
  return mediaRange.test(media) && (!media.startsWith('*/') || media === '*/*');
}

export function parseAccept(header: string | undefined): string | MediaRange[] {
  if (header === undefined || header === '*/*') return '*/*';
  if (header === modern || header === legacy) return header;
  if (!header.includes(',') && !header.includes(';')) {
    if (validRange(header)) return header;
    const media = header.trim().toLowerCase();
    return validRange(media) ? media : '';
  }
  const ranges: MediaRange[] = [];
  let end = -1;
  while (end < header.length) {
    const start = end + 1;
    end = separator(header, start);
    const media = header.slice(start, end).trim().toLowerCase();
    let quality = 1;
    let firstKey: string | undefined;
    let firstValue: string | undefined;
    let parameters: Map<string, string> | undefined;
    while (header[end] === ';') {
      const from = end + 1;
      end = separator(header, from);
      const parameter = header.slice(from, end);
      const equals = parameter.indexOf('=');
      if (equals === -1) continue;

      const key = parameter.slice(0, equals).trim().toLowerCase();
      let value = parameter.slice(equals + 1).trim();
      if (key === 'q') {
        quality = weight.test(value) ? Number(value) : 0;
        continue;
      }
      if (value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1).replace(/\\(.)/g, '$1');
      }
      if (key === 'charset') value = value.toLowerCase();
      if (firstKey === undefined || firstKey === key) {
        firstKey = key;
        firstValue = value;
      } else (parameters ??= new Map()).set(key, value);
    }

    if (!validRange(media)) continue;
    ranges.push({ media, key: firstKey, value: firstValue, parameters, quality });
  }

  return ranges;
}

export const modern = 'application/graphql-response+json';
export const legacy = 'application/json';
export const jsonOffers = [
  { mediaType: modern, parameters: { charset: 'utf-8' } },
  { mediaType: legacy, parameters: { charset: 'utf-8' } },
] as const;

/** A candidate response media type with optional parameters and matching constraints. */
export interface MediaOffer<T extends string> {
  readonly mediaType: T;
  readonly parameters?: Readonly<Record<string, string>>;
  readonly explicit?: boolean;
}

/** Matches an `Accept` header to the best available offer, or returns `null`. */
export function negotiateMediaType<T extends string>(
  accept: string | undefined,
  offers: readonly MediaOffer<T>[],
): T | null {
  return selectMediaType(parseAccept(accept), offers);
}

function specificity(type: string, offer: MediaOffer<string>): number {
  if (type === offer.mediaType) return 2;
  if (offer.explicit || !type.endsWith('/*')) return -1;
  if (type === '*/*') return 0;
  for (let i = 0; i < type.length - 1; i++) {
    if (type.charCodeAt(i) !== offer.mediaType.charCodeAt(i)) return -1;
  }
  return 1;
}

export function selectMediaType<T extends string>(
  ranges: string | readonly MediaRange[],
  offers: readonly MediaOffer<T>[],
): T | null {
  if (typeof ranges === 'string') {
    if (!ranges) return null;
    for (const offer of offers) if (specificity(ranges, offer) >= 0) return offer.mediaType;
    return null;
  }
  let winner: T | null = null;
  let winningQuality = 0;
  let winningOrder = Infinity;
  for (const offer of offers) {
    let selectedRank = -1;
    let parameterCount = -1;
    let selectedQuality = 0;
    let order = Infinity;
    rangesLoop: for (let i = 0; i < ranges.length; i++) {
      const { media: type, key, value, parameters: params, quality } = ranges[i];
      const rank = specificity(type, offer);
      if (rank < 0) continue;

      const size = key === undefined ? 0 : 1 + (params?.size ?? 0);
      if (rank < selectedRank || (rank === selectedRank && size <= parameterCount)) continue;
      if (
        key !== undefined &&
        (!offer.parameters ||
          !Object.hasOwn(offer.parameters, key) ||
          offer.parameters[key] !== value)
      ) {
        continue;
      }
      if (params) {
        for (const [key, value] of params) {
          if (
            !offer.parameters ||
            !Object.hasOwn(offer.parameters, key) ||
            offer.parameters[key] !== value
          ) {
            continue rangesLoop;
          }
        }
      }
      selectedRank = rank;
      parameterCount = size;
      selectedQuality = quality;
      order = i;
    }
    if (
      selectedQuality > winningQuality ||
      (selectedQuality > 0 && selectedQuality === winningQuality && order < winningOrder)
    ) {
      winner = offer.mediaType;
      winningQuality = selectedQuality;
      if (selectedQuality === 1 && order === 0) return winner;
      winningOrder = order;
    }
  }

  return winner;
}
