import { describe, it, expect } from 'vitest';
import { decodeId, type DecodedId } from './iddecode';
import { uuidV1, uuidV4, uuidV7, NIL_UUID } from './uuid';

const ok = (s: string): DecodedId => {
  const r = decodeId(s);
  if (!r || 'error' in r) throw new Error(`expected ${s} to decode, got ${JSON.stringify(r)}`);
  return r;
};

// RFC 9562 Appendix A: every time-based vector is 22 Feb 2022 14:22:22 GMT-05:00.
const RFC_MS = 1645557742000;

describe('UUID test vectors from RFC 9562 Appendix A', () => {
  it('reads v1', () => {
    const d = ok('C232AB00-9414-11EC-B3C8-9F6BDECED846');
    expect(d.version).toBe(1);
    expect(d.time?.ms).toBe(RFC_MS);
    expect(d.time?.iso).toBe('2022-02-22T19:22:22.0000000Z');
    expect(d.fields).toContainEqual(['Clock sequence', String(0x33c8)]);
    expect(d.fields.find(([k]) => k === 'Node')?.[1]).toContain('9f:6b:de:ce:d8:46');
  });

  it('reads v6 to the same instant as v1', () => {
    const d = ok('1EC9414C-232A-6B00-B3C8-9F6BDECED846');
    expect(d.version).toBe(6);
    expect(d.time?.ms).toBe(RFC_MS);
    expect(d.fields).toContainEqual(['Clock sequence', String(0x33c8)]);
  });

  it('reads v7', () => {
    const d = ok('017F22E2-79B0-7CC3-98C4-DC0C0C07398F');
    expect(d.version).toBe(7);
    expect(d.time?.ms).toBe(RFC_MS);
    expect(d.time?.iso).toBe('2022-02-22T19:22:22.000Z');
  });

  it.each([
    ['5df41881-3aed-3515-88a7-2f4a814cf09e', 3],
    ['919108f7-52d1-4320-9bac-f847db4148a8', 4],
    ['2ed6657d-e927-568b-95e1-2665a8aea6a2', 5],
  ])('gives %s version %i and no date', (id, version) => {
    const d = ok(id);
    expect(d.version).toBe(version);
    expect(d.time).toBeNull();
  });
});

describe('other published examples', () => {
  it('agrees with the PostgreSQL 18 uuid_extract_timestamp example', () => {
    // Documented result: 2025-02-23 21:46:24.503-05
    expect(ok('019535d9-3df7-79fb-b466-fa907fa17f9e').time?.iso).toBe('2025-02-24T02:46:24.503Z');
  });

  it('reads the largest ULID as 2^48 - 1 ms, as the ULID spec states', () => {
    expect(ok('7ZZZZZZZZZZZZZZZZZZZZZZZZZ').time?.ms).toBe(281474976710655);
  });
});

describe('round trips through our own generator', () => {
  it.each([0, 1, 1_000_000_000_000, 1_797_379_200_123])('recovers %i ms from v1 and v7', (ms) => {
    expect(ok(uuidV1(ms)).time?.ms).toBe(ms);
    expect(ok(uuidV7(ms)).time?.ms).toBe(ms);
  });
});

describe('v1 edge cases', () => {
  it('reads timestamp zero as the Gregorian epoch', () => {
    expect(ok('00000000-0000-1000-8000-000000000000').time?.iso).toBe('1582-10-15T00:00:00.0000000Z');
  });
  it('keeps 100 ns precision, including before 1970', () => {
    expect(ok('00000001-0000-1000-8000-000000000000').time?.iso).toBe('1582-10-15T00:00:00.0000001Z');
  });
  it('says whether the node can be a hardware address', () => {
    expect(ok('c232ab00-9414-11ec-b3c8-9f6bdeced846').fields.find(([k]) => k === 'Node')?.[1]).toContain('not a hardware');
    expect(ok('c232ab00-9414-11ec-b3c8-9e6bdeced846').fields.find(([k]) => k === 'Node')?.[1]).toContain('may be');
  });
});

describe('special values and variants', () => {
  it('names nil and max without giving them a version or date', () => {
    for (const [id, t] of [[NIL_UUID, 'Nil UUID'], ['ffffffff-ffff-ffff-ffff-ffffffffffff', 'Max UUID']]) {
      const d = ok(id!);
      expect(d.title).toBe(t);
      expect(d.version).toBeNull();
      expect(d.time).toBeNull();
    }
  });
  it('does not read a version or date from a non-RFC variant', () => {
    // Same digits as a v1, but variant nibble c: Microsoft backward compatibility.
    const d = ok('c232ab00-9414-11ec-c3c8-9f6bdeced846');
    expect(d.version).toBeNull();
    expect(d.time).toBeNull();
    expect(d.fields.find(([k]) => k === 'Variant')?.[1]).toContain('Microsoft');
  });
  it('gives versions 2 and 8 no date', () => {
    for (const v of ['2', '8']) expect(ok(`c232ab00-9414-${v}1ec-b3c8-9f6bdeced846`).time).toBeNull();
  });
});

describe('ULID', () => {
  it('reads the spec example, in either case', () => {
    const d = ok('01ARZ3NDEKTSV4RRFFQ69G5FAV');
    expect(d.kind).toBe('ulid');
    expect(d.time?.ms).toBe(1469922850259);
    expect(ok('01arz3ndektsv4rrffq69g5fav')).toEqual(d);
    expect(d.fields).toContainEqual(['As a UUID', '01563e3a-b5d3-d676-4c61-efb99302bd5b']);
  });
  it('rejects overflow and letters outside the alphabet', () => {
    expect(decodeId('8ZZZZZZZZZZZZZZZZZZZZZZZZZ')).toHaveProperty('error');
    expect(decodeId('01ARZ3NDEKTSV4RRFFQ69G5FAU')).toHaveProperty('error');
  });
});

describe('MongoDB ObjectId', () => {
  it('reads the first four bytes as seconds', () => {
    const d = ok('507f1f77bcf86cd799439011');
    expect(d.kind).toBe('objectid');
    expect(d.time?.iso).toBe('2012-10-17T21:13:27Z');
    expect(d.fields).toContainEqual(['Counter', String(0x439011)]);
  });
  it('accepts the ObjectId("...") wrapper and unsigned times', () => {
    expect(ok('ObjectId("507f1f77bcf86cd799439011")').time?.ms).toBe(1350508407000);
    expect(ok('ffffffff0000000000000000').time?.ms).toBe(4294967295000);
  });
});

describe('input handling', () => {
  const id = '017f22e2-79b0-7cc3-98c4-dc0c0c07398f';
  it.each([id.toUpperCase(), id.replace(/-/g, ''), `{${id}}`, `urn:uuid:${id}`, `  "${id}" `])('accepts %s', (s) => {
    expect(ok(s).canonical).toBe(id);
  });
  it('returns null for empty input and an error for anything else', () => {
    expect(decodeId('   ')).toBeNull();
    for (const s of ['hello', id.slice(1), `${id}0`, '017f22e2-79b07-cc3-98c4-dc0c0c07398f']) {
      expect(decodeId(s), s).toHaveProperty('error');
    }
  });
  it('reads a random v4 without inventing a date', () => {
    expect(ok(uuidV4()).time).toBeNull();
  });
});
