/**
 * Read what is inside a UUID, ULID or MongoDB ObjectId: version, variant and,
 * where the format stores one, the creation time.
 *
 * Sources, opened 16 Dec 2026:
 * - UUID: RFC 9562 sections 4.1 (variant), 4.2 (version), 5.1 to 5.10, 6.10 (a
 *   random node id has the multicast bit set). https://www.rfc-editor.org/rfc/rfc9562
 * - ULID: https://github.com/ulid/spec (48-bit ms time, Crockford base32 without
 *   I, L, O, U, values above 7ZZZ... must be rejected).
 * - ObjectId: https://www.mongodb.com/docs/manual/reference/bson-types/ (4-byte
 *   seconds, 5-byte random, 3-byte counter, big-endian).
 */

export interface DecodedTime {
  /** Unix milliseconds, rounded down. */
  ms: number;
  /** UTC, with exactly the digits the format stores. */
  iso: string;
  precision: string;
}

export interface DecodedId {
  kind: 'uuid' | 'ulid' | 'objectid';
  canonical: string;
  title: string;
  /** Null when the value has no RFC 9562 version to read. */
  version: number | null;
  time: DecodedTime | null;
  note: string;
  fields: [label: string, value: string][];
}

export type DecodeResult = DecodedId | { error: string } | null;

// 100 ns intervals between 1582-10-15 and 1970-01-01, RFC 9562 Appendix A.
const GREGORIAN_OFFSET_TICKS = 0x01b21dd213814000n;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const UUID_SHAPE = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

const VERSIONS: Record<number, { name: string; note: string }> = {
  1: { name: 'time-based', note: 'The date is stored in 100-nanosecond steps since 15 October 1582.' },
  2: { name: 'DCE Security', note: 'Version 2 is defined outside RFC 9562, so no date is shown for it.' },
  3: { name: 'name-based, MD5', note: 'A hash of a name. It holds no date, and the name cannot be read back from it.' },
  4: { name: 'random', note: 'Random bits. There is no date or other information inside a version 4 UUID.' },
  5: { name: 'name-based, SHA-1', note: 'A hash of a name. It holds no date, and the name cannot be read back from it.' },
  6: { name: 'time-based, reordered', note: 'The same timestamp as version 1, with the bits reordered so that the values sort by time.' },
  7: { name: 'Unix time-based', note: 'The first 48 bits are Unix time in milliseconds.' },
  8: { name: 'custom', note: 'The layout is chosen by the application that made it, so a date cannot be read without knowing that layout.' },
};

const withHyphens = (h: string) =>
  `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

const msTime = (ms: number): DecodedTime => ({ ms, iso: new Date(ms).toISOString(), precision: '1 millisecond' });

function gregorianTime(ticks: bigint): DecodedTime {
  const unix = ticks - GREGORIAN_OFFSET_TICKS;
  // BigInt remainder keeps the sign, so fold it back for dates before 1970.
  const fraction = ((unix % 10_000_000n) + 10_000_000n) % 10_000_000n;
  const seconds = Number((unix - fraction) / 10_000_000n);
  return {
    ms: seconds * 1000 + Number(fraction / 10_000n),
    iso: new Date(seconds * 1000).toISOString().replace('.000Z', `.${String(fraction).padStart(7, '0')}Z`),
    precision: '100 nanoseconds',
  };
}

function variantOf(nibble: number): string {
  if (nibble < 8) return 'Reserved, NCS backward compatibility';
  if (nibble < 12) return 'RFC 9562';
  if (nibble < 14) return 'Reserved, Microsoft backward compatibility';
  return 'Reserved for future definition';
}

function decodeUuid(hex: string): DecodedId {
  const base = { kind: 'uuid' as const, canonical: withHyphens(hex), version: null, time: null };
  if (/^0+$/.test(hex)) {
    return { ...base, title: 'Nil UUID', note: 'All zeros. Used to mean "no UUID". It holds no date.', fields: [] };
  }
  if (/^f+$/.test(hex)) {
    return { ...base, title: 'Max UUID', note: 'All ones, the opposite of the nil UUID. It holds no date.', fields: [] };
  }

  const nibble = parseInt(hex[16]!, 16);
  const fields: DecodedId['fields'] = [['Variant', variantOf(nibble)]];
  if (nibble < 8 || nibble > 11) {
    return {
      ...base,
      title: 'UUID, not an RFC 9562 variant',
      note: 'The version digit only has a meaning in the RFC 9562 variant, so no version or date is read from this value.',
      fields,
    };
  }

  const version = parseInt(hex[12]!, 16);
  const known = VERSIONS[version];
  let time: DecodedTime | null = null;
  if (version === 7) time = msTime(parseInt(hex.slice(0, 12), 16));
  if (version === 1 || version === 6) {
    const ticks =
      version === 1
        ? hex.slice(13, 16) + hex.slice(8, 12) + hex.slice(0, 8)
        : hex.slice(0, 12) + hex.slice(13, 16);
    time = gregorianTime(BigInt(`0x${ticks}`));
    fields.push(['Clock sequence', String(parseInt(hex.slice(16, 20), 16) & 0x3fff)]);
    const multicast = (parseInt(hex.slice(20, 22), 16) & 1) === 1;
    const node = hex.slice(20).match(/../g)!.join(':');
    fields.push(['Node', `${node} (${multicast ? 'not a hardware address' : 'may be a MAC address'})`]);
  }
  return {
    ...base,
    title: known ? `UUID version ${version}, ${known.name}` : `UUID version ${version}, not defined`,
    version,
    time,
    note: known?.note ?? 'RFC 9562 does not define this version, so no date is read from it.',
    fields,
  };
}

function decodeUlid(text: string): DecodedId | { error: string } {
  const upper = text.toUpperCase();
  let value = 0n;
  for (const c of upper) {
    const digit = CROCKFORD.indexOf(c);
    if (digit < 0) return { error: `This has the length of a ULID, but ULIDs never contain "${c}".` };
    value = value * 32n + BigInt(digit);
  }
  if (value >> 128n) return { error: 'This has the length of a ULID, but the value is too large. The first character must be 0 to 7.' };
  return {
    kind: 'ulid',
    canonical: upper,
    title: 'ULID',
    version: null,
    time: msTime(Number(value >> 80n)),
    note: 'The first 10 characters are Unix time in milliseconds. The other 16 are random.',
    fields: [['As a UUID', withHyphens(value.toString(16).padStart(32, '0'))]],
  };
}

function decodeObjectId(hex: string): DecodedId {
  const ms = parseInt(hex.slice(0, 8), 16) * 1000;
  return {
    kind: 'objectid',
    canonical: hex,
    title: 'MongoDB ObjectId',
    version: null,
    time: { ms, iso: new Date(ms).toISOString().replace('.000Z', 'Z'), precision: '1 second' },
    note: 'The first 4 bytes are Unix time in seconds, followed by a 5-byte random value and a 3-byte counter.',
    fields: [
      ['Random value', hex.slice(8, 18)],
      ['Counter', String(parseInt(hex.slice(18), 16))],
    ],
  };
}

export function decodeId(input: string): DecodeResult {
  const text = input
    .trim()
    .replace(/^ObjectId\((.*)\)$/i, '$1')
    .replace(/^["'](.*)["']$/, '$1')
    .replace(/^urn:uuid:/i, '')
    .replace(/^\{(.*)\}$/, '$1')
    .trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  if (UUID_SHAPE.test(lower)) return decodeUuid(lower.replace(/-/g, ''));
  if (/^[0-9a-f]{24}$/.test(lower)) return decodeObjectId(lower);
  if (/^[0-9a-z]{26}$/.test(lower)) return decodeUlid(text);
  return {
    error: 'Not recognised. A UUID has 32 hex digits, a ULID has 26 letters and digits, and an ObjectId has 24 hex digits.',
  };
}
