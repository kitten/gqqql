type MediaRange = {
  readonly media: string;
  readonly parameters: ReadonlyMap<string, string> | undefined;
  readonly quality: number;
};

const mediaRange = /^[!#$%&'*+.^_`|~0-9a-z-]+\/[!#$%&'*+.^_`|~0-9a-z-]+$/i;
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

function parseRanges(header: string): MediaRange[] {
  const ranges: MediaRange[] = [];
  let end = -1;
  while (end < header.length) {
    const start = end + 1;
    end = separator(header, start);
    const media = header.slice(start, end).trim().toLowerCase();
    let quality = 1;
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
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).replace(/\\(.)/g, '$1');
      (parameters ??= new Map()).set(key, key === 'charset' ? value.toLowerCase() : value);
    }
    if (!mediaRange.test(media) || (media.startsWith('*/') && media !== '*/*')) continue;
    ranges.push({ media, parameters, quality });
  }
  return ranges;
}

export const modern = 'application/graphql-response+json';
export const legacy = 'application/json';
export const jsonOffers = [
  { mediaType: modern, parameters: { charset: 'utf-8' } },
  { mediaType: legacy, parameters: { charset: 'utf-8' } },
] as const;

export interface MediaOffer<T extends string> {
  readonly mediaType: T;
  readonly parameters?: Readonly<Record<string, string>>;
  readonly explicit?: boolean;
}

export function negotiateMediaType<T extends string>(
  accept: string | undefined, offers: readonly MediaOffer<T>[],
): T | null {
  const ranges = parseRanges(accept ?? '*/*');
  let winner: T | null = null;
  let winningQuality = 0;
  let winningOrder = Infinity;
  for (const offer of offers) {
    let specificity = -1;
    let parameterCount = -1;
    let selectedQuality = 0;
    let order = Infinity;
    rangesLoop: for (let i = 0; i < ranges.length; i++) {
      const { media: type, parameters: params, quality } = ranges[i];
      let rank = 2;
      if (type !== offer.mediaType) {
        if (offer.explicit || !type.endsWith('/*')) continue;
        if (type === '*/*') rank = 0;
        else {
          if (!offer.mediaType.startsWith(type.slice(0, -1))) continue;
          rank = 1;
        }
      }
      const size = params?.size ?? 0;
      if (rank < specificity || (rank === specificity && size <= parameterCount)) continue;
      if (params) for (const [key, value] of params) {
        if (!offer.parameters || !Object.hasOwn(offer.parameters, key) || offer.parameters[key] !== value) {
          continue rangesLoop;
        }
      }
      specificity = rank;
      parameterCount = size;
      selectedQuality = quality;
      order = i;
    }
    if (selectedQuality > winningQuality || (selectedQuality > 0 && selectedQuality === winningQuality && order < winningOrder)) {
      winner = offer.mediaType;
      winningQuality = selectedQuality;
      winningOrder = order;
    }
  }
  return winner;
}
