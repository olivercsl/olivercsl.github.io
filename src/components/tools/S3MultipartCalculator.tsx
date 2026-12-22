import React, { useState } from 'react';
import {
  CLI_DEFAULT_CONCURRENCY,
  MAX_OBJECT_BYTES,
  MAX_PARTS,
  MIB,
  SIZE_UNITS,
  type SizeUnit,
  boto3Config,
  cliConfig,
  cliPartBytes,
  commonPartSizesInRange,
  formatBytes,
  formatCount,
  maxObjectBytesForPart,
  minPartMiB,
  partSizeRangeForCount,
  plan,
  toBytes,
} from '../../lib/s3multipart';

const UNITS = Object.keys(SIZE_UNITS) as SizeUnit[];
const PRESETS: [string, SizeUnit][] = [
  ['1', 'GiB'],
  ['100', 'GiB'],
  ['1', 'TiB'],
  ['5', 'TiB'],
];

/** A single PUT takes "up to 5 GB" (S3 User Guide, "Uploading objects"). */
const SINGLE_PUT_BYTES = 5e9;

export const S3MultipartCalculator = () => {
  const [size, setSize] = useState('1');
  const [unit, setUnit] = useState<SizeUnit>('TiB');
  const [custom, setCustom] = useState('');
  const [concurrency, setConcurrency] = useState(String(CLI_DEFAULT_CONCURRENCY));
  const [etagParts, setEtagParts] = useState('');
  const [toast, setToast] = useState('');

  const sizeNum = Number(size);
  const objectBytes = size.trim() !== '' && Number.isFinite(sizeNum) && sizeNum > 0 ? toBytes(sizeNum, unit) : 0;
  const valid = objectBytes > 0;
  const tooLarge = objectBytes > MAX_OBJECT_BYTES;

  const customNum = Number(custom);
  const hasCustom = custom.trim() !== '' && Number.isFinite(customNum) && customNum > 0;
  const customBytes = hasCustom ? Math.round(customNum * MIB) : 0;

  const concNum = Math.max(1, Math.min(1000, Math.floor(Number(concurrency)) || CLI_DEFAULT_CONCURRENCY));

  const smallestBytes = valid ? minPartMiB(objectBytes) * MIB : 0;
  const cliBytes = valid ? cliPartBytes(objectBytes) : 0;
  const smallest = plan(objectBytes, smallestBytes);
  const cli = plan(objectBytes, cliBytes);
  const own = hasCustom ? plan(objectBytes, customBytes) : null;
  const ownOk = own !== null && own.problems.length === 0;
  const chosen = ownOk ? own! : cli;
  const cliFromOwn = hasCustom ? cliPartBytes(objectBytes, customBytes) : 0;

  const etagNum = Number(etagParts);
  const hasEtag = etagParts.trim() !== '' && Number.isFinite(etagNum);
  const etagRange = valid && hasEtag ? partSizeRangeForCount(objectBytes, etagNum) : null;
  const etagCommon = etagRange ? commonPartSizesInRange(etagRange) : [];

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setToast('Copied to clipboard');
    } catch {
      setToast('Copy failed. Select the text and copy manually.');
    }
    window.setTimeout(() => setToast(''), 2000);
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-glass-border bg-white font-mono text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-accent/40';
  const chip = (active: boolean) =>
    `text-[11px] px-2.5 py-1 rounded-full border font-medium ${
      active
        ? 'bg-blue-50/60 border-blue-200 text-tx-primary'
        : 'bg-surface border-glass-border text-tx-secondary hover:text-tx-primary hover:border-accent/40'
    }`;
  const warn = 'text-sm leading-relaxed rounded-xl px-4 py-3 border bg-amber-50 text-amber-900 border-amber-100';
  const note = 'text-sm leading-relaxed rounded-xl px-4 py-3 border bg-emerald-50 text-emerald-900 border-emerald-100';

  const inFlight = (partBytes: number, parts: number) => formatBytes(partBytes * Math.min(concNum, parts));

  const rows: { label: string; hint: string; p: typeof cli; strong?: boolean }[] = valid && !tooLarge
    ? [
        { label: 'Smallest allowed', hint: 'whole MiB', p: smallest },
        { label: 'AWS CLI and boto3', hint: '8 MiB, doubled until it fits', p: cli },
        ...(own ? [{ label: 'Your part size', hint: ownOk ? 'within the limits' : 'outside the limits', p: own, strong: true }] : []),
      ]
    : [];

  const cliText = cliConfig(chosen.partBytes, concNum);
  const botoText = boto3Config(chosen.partBytes, concNum);

  return (
    <div className="bg-white rounded-3xl border border-glass-border shadow-xl overflow-hidden text-left">
      {/* Inputs */}
      <div className="p-5 md:p-6 border-b border-glass-border">
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="s3-size" className="block text-xs font-semibold text-tx-primary mb-1">
              Object size
            </label>
            <div className="flex gap-2">
              <input
                id="s3-size"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={size}
                onChange={(e) => setSize(e.target.value)}
                className={inputClass}
              />
              <select
                aria-label="Object size unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value as SizeUnit)}
                className="px-3 py-2 rounded-lg border border-glass-border bg-white text-sm focus:outline-none focus:ring-2 focus:ring-accent/40"
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {PRESETS.map(([v, u]) => (
                <button
                  key={`${v}${u}`}
                  type="button"
                  onClick={() => {
                    setSize(v);
                    setUnit(u);
                  }}
                  aria-pressed={size === v && unit === u}
                  className={chip(size === v && unit === u)}
                >
                  {v} {u}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="s3-part" className="block text-xs font-semibold text-tx-primary mb-1">
              Your part size (MiB), optional
            </label>
            <input
              id="s3-part"
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              placeholder="for example 64"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              className={inputClass}
            />
            <p className="text-[11px] text-tx-secondary mt-1">Leave empty to see what fits</p>
          </div>
          <div>
            <label htmlFor="s3-conc" className="block text-xs font-semibold text-tx-primary mb-1">
              Parts uploaded at once
            </label>
            <input
              id="s3-conc"
              type="number"
              inputMode="numeric"
              min={1}
              max={1000}
              step={1}
              value={concurrency}
              onChange={(e) => setConcurrency(e.target.value)}
              className={inputClass}
            />
            <p className="text-[11px] text-tx-secondary mt-1">The AWS CLI and boto3 default is 10</p>
          </div>
        </div>
      </div>

      {!valid ? (
        <p className="p-5 md:p-6 text-sm text-amber-900 bg-amber-50">Enter an object size above zero.</p>
      ) : tooLarge ? (
        <p className="p-5 md:p-6 text-sm text-amber-900 bg-amber-50">
          {formatBytes(objectBytes)} is over the largest object Amazon S3 stores, {formatBytes(MAX_OBJECT_BYTES)}{' '}
          (10,000 parts of 5 GiB). The data has to be split across more than one object.
        </p>
      ) : (
        <>
          {/* Headline numbers */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-gray-100 border-b border-glass-border">
            {(
              [
                ['Smallest part size', formatBytes(smallestBytes)],
                ['AWS CLI part size', formatBytes(cliBytes)],
                [ownOk ? 'Parts at your size' : 'Parts at CLI size', formatCount(chosen.parts)],
                ['In transit at once', inFlight(chosen.partBytes, chosen.parts)],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="p-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-tx-secondary mb-1">{label}</div>
                <div className="text-lg font-bold text-tx-primary tabular-nums">{value}</div>
              </div>
            ))}
          </div>

          <div className="p-5 md:p-6 border-b border-glass-border space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-tx-secondary border-b border-glass-border">
                    <th className="py-2 pr-3 font-semibold">Choice</th>
                    <th className="py-2 pr-3 font-semibold">Part size</th>
                    <th className="py-2 pr-3 font-semibold">Parts</th>
                    <th className="py-2 pr-3 font-semibold">Last part</th>
                    <th className="py-2 pr-3 font-semibold">Requests</th>
                    <th className="py-2 font-semibold">In transit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {rows.map((r) => (
                    <tr key={r.label}>
                      <td className="py-2 pr-3">
                        <span className="font-medium text-tx-primary whitespace-nowrap">{r.label}</span>
                        <span className="block text-[11px] text-tx-secondary">{r.hint}</span>
                      </td>
                      <td className="py-2 pr-3 tabular-nums whitespace-nowrap font-semibold text-tx-primary">
                        {formatBytes(r.p.partBytes)}
                      </td>
                      <td
                        className={`py-2 pr-3 tabular-nums ${r.p.parts > MAX_PARTS ? 'text-amber-700 font-semibold' : ''}`}
                      >
                        {formatCount(r.p.parts)}
                      </td>
                      <td className="py-2 pr-3 tabular-nums whitespace-nowrap">{formatBytes(r.p.lastPartBytes)}</td>
                      <td className="py-2 pr-3 tabular-nums">{formatCount(r.p.requests)}</td>
                      <td className="py-2 tabular-nums whitespace-nowrap">{inFlight(r.p.partBytes, r.p.parts)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-tx-secondary leading-relaxed">
              Requests counts one call to start the upload, one per part and one to complete it. "In
              transit" is the part size times the parts uploaded at once. A client that holds each
              part in memory while sending it needs about that much RAM.
            </p>

            {own && own.problems.includes('too-many-parts') && (
              <p className={warn}>
                {formatBytes(customBytes)} parts would make {formatCount(own.parts)} parts, over the limit of
                10,000. Use at least {formatBytes(smallestBytes)}. Given this setting, the AWS CLI and boto3
                raise it to {formatBytes(cliFromOwn)} on their own.
              </p>
            )}
            {own && own.problems.includes('part-too-small') && (
              <p className={warn}>
                {formatBytes(customBytes)} is under the 5 MiB minimum that applies to every part except the
                last. The AWS CLI and boto3 raise it to {formatBytes(cliFromOwn)}.
              </p>
            )}
            {own && own.problems.includes('part-too-large') && (
              <p className={warn}>{formatBytes(customBytes)} is over the 5 GiB maximum for a single part.</p>
            )}
            {ownOk && (
              <p className={note}>
                {formatBytes(customBytes)} parts work for this object: {formatCount(own!.parts)} parts, with room
                for an object up to {formatBytes(maxObjectBytesForPart(customBytes))} at this
                part size.
              </p>
            )}
            {objectBytes <= SINGLE_PUT_BYTES && (
              <p className="text-xs text-tx-secondary leading-relaxed">
                An object this size also fits in a single PUT, which takes up to 5 GB. The AWS CLI and
                boto3 switch to multipart at 8 MiB by default.
              </p>
            )}
          </div>

          {/* Settings */}
          <div className="p-5 md:p-6 border-b border-glass-border">
            <h2 className="text-sm font-semibold text-tx-primary mb-1">Settings to copy</h2>
            <p className="text-xs text-tx-secondary mb-3">
              For {formatBytes(chosen.partBytes)} parts, {concNum} at a time. The AWS CLI reads MB as
              1024 x 1024 bytes.
            </p>
            <div className="grid md:grid-cols-2 gap-3">
              {(
                [
                  ['AWS CLI', cliText],
                  ['boto3', botoText],
                ] as [string, string][]
              ).map(([label, text]) => (
                <div key={label} className="min-w-0">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-tx-secondary">{label}</span>
                    <button
                      type="button"
                      onClick={() => copy(text)}
                      aria-label={`Copy ${label} settings`}
                      className="px-2.5 py-1 rounded-lg bg-tx-primary text-white text-[11px] font-semibold hover:opacity-90"
                    >
                      Copy
                    </button>
                  </div>
                  <pre className="text-[12px] leading-relaxed font-mono bg-surface border border-glass-border rounded-xl p-3 overflow-x-auto text-tx-primary">
                    {text}
                  </pre>
                </div>
              ))}
            </div>
            <p role="status" aria-live="polite" className="text-xs text-tx-secondary mt-2 h-4">
              {toast}
            </p>
          </div>

          {/* ETag */}
          <div className="p-5 md:p-6">
            <h2 className="text-sm font-semibold text-tx-primary mb-1">Find the part size from an ETag</h2>
            <p className="text-xs text-tx-secondary mb-3">
              A multipart ETag ends in a dash and the number of parts, for example
              d41d8cd98f00b204e9800998ecf8427e-128. Enter that number, with the exact object size above.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="s3-etag" className="block text-xs font-semibold text-tx-primary mb-1">
                  Number after the dash
                </label>
                <input
                  id="s3-etag"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_PARTS}
                  step={1}
                  placeholder="128"
                  value={etagParts}
                  onChange={(e) => setEtagParts(e.target.value)}
                  className={`${inputClass} !w-36`}
                />
              </div>
              {hasEtag && (
                <p className="text-sm text-tx-primary leading-relaxed flex-1 min-w-[14rem]" role="status">
                  {etagRange ? (
                    <>
                      {etagRange.min === etagRange.max
                        ? `Each full part was ${formatCount(etagRange.min)} bytes.`
                        : `Each full part was between ${formatCount(etagRange.min)} and ${formatCount(etagRange.max)} bytes (${formatBytes(etagRange.min)} to ${formatBytes(etagRange.max)}).`}{' '}
                      {etagCommon.length > 0
                        ? `Usual settings in that range: ${etagCommon.map((m) => `${m} MiB`).join(', ')}.`
                        : 'No round MiB setting falls in that range.'}
                    </>
                  ) : (
                    `No part size within the S3 limits splits ${formatBytes(objectBytes)} into that many parts. Check that the object size is exact.`
                  )}
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
