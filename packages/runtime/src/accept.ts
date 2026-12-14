type MediaRange = {
  readonly type: string;
  readonly subtype: string;
  readonly parameters: ReadonlyMap<string, string>;
  readonly quality: number;
};

const name = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;
const weight = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

function split(header: string, separator: string): string[] {
  const parts: string[] = [];
  let quoted = false;
  let start = 0;
  for (let i = 0; i < header.length; i++) {
    const char = header[i];
    if (quoted && char === '\\') i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === separator) {
      parts.push(header.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(header.slice(start));
  return parts;
}

function parseRanges(accept: string): MediaRange[] {
  const ranges: MediaRange[] = [];
  for (const item of split(accept, ',')) {
    const [media, ...params] = split(item, ';');
    const [type, subtype, extra] = media.trim().toLowerCase().split('/');
    if (extra !== undefined || !type || !subtype || !name.test(type) || !name.test(subtype) ||
        (type === '*' && subtype !== '*')) continue;

    let quality = 1;
    const parameters = new Map<string, string>();
    for (const parameter of params) {
      const equals = parameter.indexOf('=');
      if (equals === -1) continue;
      const key = parameter.slice(0, equals).trim().toLowerCase();
      let value = parameter.slice(equals + 1).trim();
      if (key === 'q') {
        quality = weight.test(value) ? Number(value) : 0;
        continue;
      }
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).replace(/\\(.)/g, '$1');
      parameters.set(key, key === 'charset' ? value.toLowerCase() : value);
    }
    ranges.push({ type, subtype, parameters, quality });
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
  const ranges = accept === undefined ? [{ type: '*', subtype: '*', parameters: new Map(), quality: 1 }] :
    parseRanges(accept);
  let winner: T | null = null;
  let winningQuality = 0;
  let winningOrder = Infinity;
  for (const offer of offers) {
    const [type, subtype] = offer.mediaType.split('/');
    let specificity = -1;
    let quality = 0;
    let order = Infinity;
    for (let i = 0; i < ranges.length; i++) {
      const range = ranges[i];
      const typeMatch = range.type === type;
      const subtypeMatch = range.subtype === subtype;
      if ((!typeMatch && range.type !== '*') || (!subtypeMatch && range.subtype !== '*') ||
          (offer.explicit && (!typeMatch || !subtypeMatch))) continue;
      let parametersMatch = true;
      for (const [key, value] of range.parameters) {
        if (!offer.parameters || !Object.hasOwn(offer.parameters, key) || offer.parameters[key] !== value) {
          parametersMatch = false;
          break;
        }
      }
      if (!parametersMatch) continue;
      const rank = (typeMatch ? 1 : 0) + (subtypeMatch ? 1 : 0);
      const previousParameters = order === Infinity ? -1 : ranges[order].parameters.size;
      if (rank > specificity || (rank === specificity && range.parameters.size > previousParameters)) {
        specificity = rank;
        quality = range.quality;
        order = i;
      }
    }
    if (quality > winningQuality || (quality > 0 && quality === winningQuality && order < winningOrder)) {
      winner = offer.mediaType;
      winningQuality = quality;
      winningOrder = order;
    }
  }
  return winner;
}
