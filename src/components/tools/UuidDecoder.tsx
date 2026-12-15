import React, { useState, useMemo, useEffect } from 'react';
import { useLocalZone } from './useLocalZone';
import { decodeId } from '../../lib/iddecode';
import { readInZone, formatRelative } from '../../lib/epoch';

// Published examples: RFC 9562 Appendix A, the ULID spec and a common ObjectId.
const SAMPLES = [
  { label: 'UUID v7', value: '017f22e2-79b0-7cc3-98c4-dc0c0c07398f' },
  { label: 'UUID v1', value: 'c232ab00-9414-11ec-b3c8-9f6bdeced846' },
  { label: 'UUID v4', value: '919108f7-52d1-4320-9bac-f847db4148a8' },
  { label: 'ULID', value: '01ARZ3NDEKTSV4RRFFQ69G5FAV' },
  { label: 'ObjectId', value: '507f1f77bcf86cd799439011' },
];

export const UuidDecoder = () => {
  const zone = useLocalZone();
  const [input, setInput] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const result = useMemo(() => decodeId(input), [input]);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied('failed');
    }
  };

  const decoded = result && !('error' in result) ? result : null;
  const rows: [label: string, value: string, copyable: boolean][] = [];
  if (decoded) {
    if (decoded.time) {
      const { ms, iso, precision } = decoded.time;
      rows.push(['Created (UTC)', iso, true]);
      // Zone offsets before 1970 are often not whole minutes, so only UTC is shown there.
      if (ms >= 0 && zone !== 'Local time' && zone !== 'UTC') {
        rows.push([`Created (${zone})`, readInZone(ms, zone).formatted, true]);
      }
      rows.push(['Relative', formatRelative(ms, Date.now()), false]);
      rows.push(['Unix milliseconds', String(ms), true]);
      rows.push(['Precision stored', precision, false]);
    } else {
      rows.push(['Created', 'No date in this ID', false]);
    }
    for (const [label, value] of decoded.fields) rows.push([label, value, false]);
  }

  return (
    <div className="bg-white rounded-3xl border border-glass-border shadow-xl overflow-hidden">
      <div className="p-5 md:p-6">
        <label htmlFor="uuid-decode" className="block text-sm font-semibold text-tx-primary mb-2">
          UUID, ULID or MongoDB ObjectId
        </label>
        <input
          id="uuid-decode"
          type="text"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="017f22e2-79b0-7cc3-98c4-dc0c0c07398f"
          className="w-full px-4 py-2.5 rounded-xl border border-glass-border bg-surface focus:bg-white font-mono text-sm focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent transition-all"
        />
        <div className="flex flex-wrap gap-1.5 mt-2">
          {SAMPLES.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => setInput(s.value)}
              className="text-xs px-2.5 py-1 rounded-full bg-surface border border-glass-border text-tx-secondary hover:text-tx-primary hover:border-accent/40 font-medium"
            >
              {s.label}
            </button>
          ))}
          {input && (
            <button
              type="button"
              onClick={() => setInput('')}
              className="text-xs px-2.5 py-1 rounded-full text-tx-secondary hover:text-red-600 font-medium"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div aria-live="polite">
        {result && 'error' in result && (
          <p className="px-5 md:px-6 pb-6 text-sm text-red-600">{result.error}</p>
        )}
        {decoded && (
          <div className="p-5 md:p-6 border-t border-glass-border">
            <p className="font-semibold text-tx-primary">{decoded.title}</p>
            <p className="text-sm text-tx-secondary mt-1 mb-4">{decoded.note}</p>
            <dl className="rounded-xl border border-glass-border divide-y divide-gray-100">
              {rows.map(([label, value, copyable]) => (
                <div key={label} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                  <dt className="text-sm text-tx-secondary w-full sm:w-44 shrink-0">{label}</dt>
                  <dd className="flex-1 min-w-0 font-mono text-sm text-tx-primary break-all">{value}</dd>
                  {copyable && (
                    <button
                      type="button"
                      onClick={() => copy(label, value)}
                      aria-label={`Copy ${label}`}
                      className="shrink-0 text-xs font-medium text-tx-secondary hover:text-accent"
                    >
                      {copied === label ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>
              ))}
            </dl>
            {copied === 'failed' && (
              <p className="text-sm text-red-600 mt-3">Copy failed. Select the text and copy manually.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
