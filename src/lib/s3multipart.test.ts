import { describe, it, expect } from 'vitest';
import {
  GIB,
  MAX_OBJECT_BYTES,
  MAX_PART_BYTES,
  MIB,
  MIN_PART_BYTES,
  TIB,
  boto3Config,
  cliConfig,
  cliPartBytes,
  cliSizeArg,
  commonPartSizesInRange,
  formatBytes,
  lastPartBytes,
  maxObjectBytesForPart,
  minPartBytes,
  minPartMiB,
  partCount,
  partSizeRangeForCount,
  plan,
  toBytes,
} from './s3multipart';

// Limits come from docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html.
// Expected numbers were worked out separately in Python on 23 Dec 2026, with
// the doubling rule written out from s3transfer's ChunksizeAdjuster.

describe('limits', () => {
  it('match the AWS limits page', () => {
    expect(MIN_PART_BYTES).toBe(5_242_880);
    expect(MAX_PART_BYTES).toBe(5_368_709_120);
    // 5 GiB x 10,000 = 50,000 GiB = 48.83 TiB, documented as 48.8 TiB.
    expect(MAX_OBJECT_BYTES).toBe(53_687_091_200_000);
    expect(MAX_OBJECT_BYTES / TIB).toBeCloseTo(48.828125, 6);
  });
});

describe('smallest part size', () => {
  it('is 5 MiB until the object passes 10,000 x 5 MiB', () => {
    expect(minPartBytes(100 * MIB)).toBe(5 * MIB);
    expect(minPartBytes(GIB)).toBe(5 * MIB);
    expect(minPartBytes(50_000 * MIB)).toBe(5 * MIB);
    expect(minPartBytes(50_000 * MIB + 1)).toBe(5 * MIB + 1);
  });

  it('is the object size over 10,000, rounded up', () => {
    expect(minPartBytes(100 * GIB)).toBe(10_737_419);
    expect(minPartBytes(TIB)).toBe(109_951_163);
    expect(minPartBytes(5 * TIB)).toBe(549_755_814);
    expect(minPartBytes(1e12)).toBe(100_000_000);
    expect(minPartBytes(MAX_OBJECT_BYTES)).toBe(MAX_PART_BYTES);
  });

  it('rounds up to whole MiB and still fits in 10,000 parts', () => {
    const cases: [number, number, number][] = [
      [100 * GIB, 11, 9310],
      [500 * GIB, 52, 9847],
      [TIB, 105, 9987],
      [5 * TIB, 525, 9987],
      [10 * TIB, 1049, 9996],
      [1e12, 96, 9935],
      [5e12, 477, 9997],
      [MAX_OBJECT_BYTES, 5120, 10000],
    ];
    for (const [size, mib, parts] of cases) {
      expect(minPartMiB(size), String(size)).toBe(mib);
      expect(partCount(size, mib * MIB), String(size)).toBe(parts);
    }
  });
});

describe('AWS CLI and boto3 part size', () => {
  it('keeps the 8 MiB default while 10,000 parts are enough', () => {
    expect(cliPartBytes(100 * MIB)).toBe(8 * MIB);
    expect(cliPartBytes(GIB)).toBe(8 * MIB);
    // 8 MiB x 10,000 = 78.125 GiB is the last size the default handles.
    expect(cliPartBytes(80_000 * MIB)).toBe(8 * MIB);
    expect(partCount(80_000 * MIB, 8 * MIB)).toBe(10_000);
  });

  it('doubles the chunk size until the part count fits', () => {
    expect(cliPartBytes(80_000 * MIB + 1)).toBe(16 * MIB);
    expect(cliPartBytes(100 * GIB)).toBe(16 * MIB);
    expect(cliPartBytes(500 * GIB)).toBe(64 * MIB);
    expect(cliPartBytes(TIB)).toBe(128 * MIB);
    expect(cliPartBytes(5 * TIB)).toBe(1024 * MIB);
    expect(cliPartBytes(10 * TIB)).toBe(2048 * MIB);
    expect(cliPartBytes(1e12)).toBe(128 * MIB);
    expect(cliPartBytes(5e12)).toBe(512 * MIB);
  });

  it('clamps to the 5 MiB to 5 GiB range', () => {
    // 8 MiB doubles to 8 GiB for 40 TiB, which is over the part limit.
    expect(cliPartBytes(40 * TIB)).toBe(MAX_PART_BYTES);
    expect(partCount(40 * TIB, MAX_PART_BYTES)).toBe(8192);
    expect(cliPartBytes(MAX_OBJECT_BYTES)).toBe(MAX_PART_BYTES);
    expect(cliPartBytes(GIB, 1 * MIB)).toBe(5 * MIB);
    expect(cliPartBytes(TIB, 6 * GIB)).toBe(MAX_PART_BYTES);
  });

  it('starts from a configured chunk size', () => {
    expect(cliPartBytes(TIB, 16 * MIB)).toBe(128 * MIB);
    expect(cliPartBytes(5 * TIB, 100 * MIB)).toBe(800 * MIB);
  });
});

describe('plan', () => {
  it('counts parts, the last part and the requests', () => {
    const p = plan(100 * MIB, 8 * MIB);
    expect(p.parts).toBe(13);
    expect(p.lastPartBytes).toBe(4 * MIB);
    expect(p.requests).toBe(15);
    expect(p.problems).toEqual([]);
  });

  it('gives a full last part when the size divides evenly', () => {
    expect(lastPartBytes(GIB, 8 * MIB)).toBe(8 * MIB);
    expect(partCount(GIB, 8 * MIB)).toBe(128);
    expect(lastPartBytes(80_000 * MIB + 1, 16 * MIB)).toBe(1);
  });

  it('flags too many parts', () => {
    expect(plan(100 * GIB, 8 * MIB).problems).toEqual(['too-many-parts']);
    expect(plan(100 * GIB, 8 * MIB).parts).toBe(12_800);
  });

  it('flags part sizes outside 5 MiB to 5 GiB', () => {
    expect(plan(GIB, 4 * MIB).problems).toEqual(['part-too-small']);
    expect(plan(TIB, 6 * GIB).problems).toEqual(['part-too-large']);
  });

  it('allows a single part under 5 MiB, since the last part has no minimum', () => {
    expect(plan(3 * MIB, 4 * MIB).problems).toEqual([]);
    expect(plan(3 * MIB, 4 * MIB).parts).toBe(1);
  });

  it('flags an object over the maximum', () => {
    expect(plan(MAX_OBJECT_BYTES, MAX_PART_BYTES).problems).toEqual([]);
    expect(plan(MAX_OBJECT_BYTES + 1, MAX_PART_BYTES).problems).toEqual(['object-too-large', 'too-many-parts']);
  });

  it('returns nothing useful for empty input', () => {
    expect(partCount(0, 8 * MIB)).toBe(0);
    expect(partCount(GIB, 0)).toBe(0);
    expect(lastPartBytes(0, 8 * MIB)).toBe(0);
  });
});

describe('largest object for a part size', () => {
  it('is 10,000 full parts', () => {
    expect(maxObjectBytesForPart(5 * MIB)).toBe(52_428_800_000);
    expect(maxObjectBytesForPart(8 * MIB)).toBe(83_886_080_000);
    expect(maxObjectBytesForPart(8 * MIB) / GIB).toBe(78.125);
    expect(maxObjectBytesForPart(MAX_PART_BYTES)).toBe(MAX_OBJECT_BYTES);
    expect(maxObjectBytesForPart(6 * GIB)).toBe(MAX_OBJECT_BYTES);
  });
});

describe('part size from a part count', () => {
  it('finds the range that gives exactly that many parts', () => {
    // 1 GiB with an ETag ending -128.
    const r = partSizeRangeForCount(GIB, 128)!;
    expect(r).toEqual({ min: 8_388_608, max: 8_454_660 });
    expect(partCount(GIB, r.min)).toBe(128);
    expect(partCount(GIB, r.max)).toBe(128);
    expect(partCount(GIB, r.min - 1)).toBe(129);
    expect(partCount(GIB, r.max + 1)).toBe(127);
    expect(commonPartSizesInRange(r)).toEqual([8]);
  });

  it('respects the 5 MiB minimum for more than one part', () => {
    expect(partSizeRangeForCount(GIB, 205)).toEqual({ min: 5_242_880, max: 5_263_440 });
    // 206 parts of 1 GiB would need parts under 5 MiB.
    expect(partSizeRangeForCount(GIB, 206)).toBeNull();
  });

  it('handles one and two parts', () => {
    expect(partSizeRangeForCount(GIB, 1)).toEqual({ min: GIB, max: MAX_PART_BYTES });
    expect(partSizeRangeForCount(GIB, 2)).toEqual({ min: 536_870_912, max: 1_073_741_823 });
  });

  it('rejects impossible counts', () => {
    expect(partSizeRangeForCount(GIB, 0)).toBeNull();
    expect(partSizeRangeForCount(GIB, 10_001)).toBeNull();
    expect(partSizeRangeForCount(GIB, 1.5)).toBeNull();
    expect(partSizeRangeForCount(0, 5)).toBeNull();
    // One part cannot hold more than 5 GiB.
    expect(partSizeRangeForCount(6 * GIB, 1)).toBeNull();
  });
});

describe('formatting', () => {
  it('uses binary units', () => {
    expect(formatBytes(8 * MIB)).toBe('8 MiB');
    expect(formatBytes(80_000 * MIB)).toBe('78.13 GiB');
    expect(formatBytes(MAX_OBJECT_BYTES)).toBe('48.83 TiB');
    expect(formatBytes(109_951_163)).toBe('104.86 MiB');
    expect(formatBytes(1)).toBe('1 byte');
    expect(formatBytes(1023)).toBe('1,023 bytes');
    expect(formatBytes(1536)).toBe('1.5 KiB');
  });

  it('converts sizes to bytes', () => {
    expect(toBytes(1, 'TB')).toBe(1e12);
    expect(toBytes(1, 'TiB')).toBe(1_099_511_627_776);
    expect(toBytes(1.5, 'GiB')).toBe(1_610_612_736);
  });

  it('writes sizes the way the AWS CLI reads them', () => {
    expect(cliSizeArg(64 * MIB)).toBe('64MB');
    expect(cliSizeArg(109_951_163)).toBe('109951163');
    expect(cliConfig(128 * MIB, 10)).toBe(
      'aws configure set default.s3.multipart_chunksize 128MB\naws configure set default.s3.max_concurrent_requests 10',
    );
    expect(boto3Config(128 * MIB, 4)).toContain('multipart_chunksize=128 * 1024 * 1024,');
    expect(boto3Config(128 * MIB, 4)).toContain('max_concurrency=4,');
  });
});
