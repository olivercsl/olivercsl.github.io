/**
 * Amazon S3 multipart upload arithmetic: part sizes, part counts and the
 * limits they must fit. Pure math, no dependencies.
 *
 * Sources, all opened on 23 Dec 2026:
 *  - Limits: "Amazon S3 multipart upload limits",
 *    https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html
 *    (maximum object size 48.8 TiB; 10,000 parts; part size 5 MiB to 5 GiB;
 *    no minimum size for the last part).
 *  - AWS CLI defaults: "AWS CLI S3 Configuration",
 *    https://docs.aws.amazon.com/cli/latest/topic/s3-config.html
 *    (multipart_threshold 8MB, multipart_chunksize 8MB, minimum for uploads
 *    5MB, max_concurrent_requests 10; "If the specified chunk size does not
 *    fit within the established limits for S3 multipart uploads, the chunk
 *    size will be automatically adjusted to a valid value").
 *  - The CLI reads "MB" as 1024 x 1024 bytes: SIZE_SUFFIX in
 *    github.com/aws/aws-cli, awscli/customizations/s3/utils.py.
 *  - The adjustment itself: ChunksizeAdjuster in github.com/boto/s3transfer,
 *    s3transfer/utils.py (MAX_PARTS = 10000, MIN_UPLOAD_CHUNKSIZE = 5 MiB,
 *    MAX_SINGLE_UPLOAD_SIZE = 5 GiB; the chunk size is doubled until the part
 *    count is 10,000 or fewer, then clamped to the 5 MiB to 5 GiB range).
 *  - boto3 defaults: TransferConfig in github.com/boto/boto3,
 *    boto3/s3/transfer.py (multipart_threshold 8 MB, multipart_chunksize 8 MB,
 *    max_concurrency 10, with MB = 1024 x 1024).
 *  - ETag suffix: "Checking object integrity for data uploads in Amazon S3",
 *    https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity-upload.html
 *    ("Amazon S3 adds a dash with the total number of parts to the end").
 */

export const KIB = 1024;
export const MIB = 1024 ** 2;
export const GIB = 1024 ** 3;
export const TIB = 1024 ** 4;

export const MIN_PART_BYTES = 5 * MIB;
export const MAX_PART_BYTES = 5 * GIB;
export const MAX_PARTS = 10_000;
/** 5 GiB x 10,000 parts = 50,000 GiB, which AWS documents as 48.8 TiB. */
export const MAX_OBJECT_BYTES = MAX_PART_BYTES * MAX_PARTS;
/** multipart_chunksize and multipart_threshold default in the AWS CLI and boto3. */
export const CLI_DEFAULT_PART_BYTES = 8 * MIB;
export const CLI_DEFAULT_THRESHOLD_BYTES = 8 * MIB;
export const CLI_DEFAULT_CONCURRENCY = 10;

export const SIZE_UNITS = {
  MB: 1e6,
  GB: 1e9,
  TB: 1e12,
  MiB: MIB,
  GiB: GIB,
  TiB: TIB,
  bytes: 1,
} as const;

export type SizeUnit = keyof typeof SIZE_UNITS;

export function toBytes(value: number, unit: SizeUnit): number {
  return Math.round(value * SIZE_UNITS[unit]);
}

/** How many parts an object needs at a part size. The last part may be short. */
export function partCount(objectBytes: number, partBytes: number): number {
  if (!(objectBytes > 0) || !(partBytes > 0)) return 0;
  return Math.ceil(objectBytes / partBytes);
}

/** Size of the final part: whatever is left after the full-size parts. */
export function lastPartBytes(objectBytes: number, partBytes: number): number {
  const n = partCount(objectBytes, partBytes);
  if (n === 0) return 0;
  return objectBytes - (n - 1) * partBytes;
}

/**
 * The smallest part size, in bytes, that S3 accepts for this object: enough
 * to fit in 10,000 parts, and never under 5 MiB.
 */
export function minPartBytes(objectBytes: number): number {
  return Math.max(MIN_PART_BYTES, Math.ceil(objectBytes / MAX_PARTS));
}

/** minPartBytes rounded up to a whole MiB, which is what tools take as a setting. */
export function minPartMiB(objectBytes: number): number {
  return Math.ceil(minPartBytes(objectBytes) / MIB);
}

/**
 * The part size the AWS CLI and boto3 end up using for a file of known size,
 * given the configured chunk size. A port of s3transfer's ChunksizeAdjuster:
 * double until the part count fits, then clamp to S3's part size range.
 */
export function cliPartBytes(objectBytes: number, configuredBytes = CLI_DEFAULT_PART_BYTES): number {
  let chunk = configuredBytes;
  if (objectBytes > 0 && chunk > 0) {
    while (Math.ceil(objectBytes / chunk) > MAX_PARTS) chunk *= 2;
  }
  return Math.min(MAX_PART_BYTES, Math.max(MIN_PART_BYTES, chunk));
}

/** The largest object a part size can carry: 10,000 full parts. */
export function maxObjectBytesForPart(partBytes: number): number {
  return Math.min(partBytes, MAX_PART_BYTES) * MAX_PARTS;
}

export type PlanProblem = 'object-too-large' | 'part-too-small' | 'part-too-large' | 'too-many-parts';

export interface Plan {
  partBytes: number;
  parts: number;
  lastPartBytes: number;
  /** CreateMultipartUpload + one UploadPart per part + CompleteMultipartUpload. */
  requests: number;
  problems: PlanProblem[];
}

/**
 * Checks a part size against the limits. A single-part upload may be smaller
 * than 5 MiB, because the last part has no minimum and the only part is the
 * last one.
 */
export function plan(objectBytes: number, partBytes: number): Plan {
  const parts = partCount(objectBytes, partBytes);
  const problems: PlanProblem[] = [];
  if (objectBytes > MAX_OBJECT_BYTES) problems.push('object-too-large');
  if (partBytes > MAX_PART_BYTES) problems.push('part-too-large');
  if (partBytes < MIN_PART_BYTES && parts > 1) problems.push('part-too-small');
  if (parts > MAX_PARTS) problems.push('too-many-parts');
  return {
    partBytes,
    parts,
    lastPartBytes: lastPartBytes(objectBytes, partBytes),
    requests: parts + 2,
    problems,
  };
}

/**
 * The part sizes that split an object into exactly this many parts, as an
 * inclusive byte range. Used to work back from an ETag such as "...-128".
 * Returns null when no part size within S3's limits gives that count.
 */
export function partSizeRangeForCount(
  objectBytes: number,
  parts: number,
): { min: number; max: number } | null {
  if (!(objectBytes > 0) || !Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) return null;
  // ceil(S / p) = N  <=>  S / N <= p < S / (N - 1)
  let min = Math.ceil(objectBytes / parts);
  let max = parts === 1 ? MAX_PART_BYTES : Math.ceil(objectBytes / (parts - 1)) - 1;
  if (parts > 1) min = Math.max(min, MIN_PART_BYTES);
  max = Math.min(max, MAX_PART_BYTES);
  return min <= max ? { min, max } : null;
}

/** Part sizes people commonly configure, in MiB, for matching against a range. */
export const COMMON_PART_MIB = [5, 8, 10, 15, 16, 20, 25, 32, 50, 64, 100, 128, 200, 250, 256, 500, 512, 1024, 2048, 4096, 5120];

export function commonPartSizesInRange(range: { min: number; max: number }): number[] {
  return COMMON_PART_MIB.filter((m) => m * MIB >= range.min && m * MIB <= range.max);
}

function stripZeros(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

function group(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

/** 8388608 -> "8 MiB", 83886080000 -> "78.13 GiB". Binary units, up to two decimals. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return 'n/a';
  const abs = Math.abs(bytes);
  const units: [number, string][] = [
    [TIB, 'TiB'],
    [GIB, 'GiB'],
    [MIB, 'MiB'],
    [KIB, 'KiB'],
  ];
  for (const [factor, name] of units) {
    if (abs >= factor) {
      const v = bytes / factor;
      return `${v >= 1000 ? group(Math.round(v)) : stripZeros(v.toFixed(2))} ${name}`;
    }
  }
  return `${group(bytes)} ${bytes === 1 ? 'byte' : 'bytes'}`;
}

export function formatCount(n: number): string {
  return group(n);
}

/**
 * A size as the AWS CLI accepts it: whole MiB as "64MB" (the CLI's MB is
 * binary), anything else as a plain byte count.
 */
export function cliSizeArg(bytes: number): string {
  return bytes % MIB === 0 ? `${bytes / MIB}MB` : String(bytes);
}

/** The same size as a Python expression for boto3's TransferConfig. */
export function pythonSizeExpr(bytes: number): string {
  return bytes % MIB === 0 ? `${bytes / MIB} * 1024 * 1024` : String(bytes);
}

export function cliConfig(partBytes: number, concurrency: number): string {
  return [
    `aws configure set default.s3.multipart_chunksize ${cliSizeArg(partBytes)}`,
    `aws configure set default.s3.max_concurrent_requests ${concurrency}`,
  ].join('\n');
}

export function boto3Config(partBytes: number, concurrency: number): string {
  return [
    'from boto3.s3.transfer import TransferConfig',
    '',
    'config = TransferConfig(',
    `    multipart_chunksize=${pythonSizeExpr(partBytes)},`,
    `    max_concurrency=${concurrency},`,
    ')',
    's3.upload_file("big.bin", "amzn-s3-demo-bucket", "big.bin", Config=config)',
  ].join('\n');
}
