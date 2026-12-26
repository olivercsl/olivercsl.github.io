import React, { useEffect, useMemo, useState } from 'react';
import { readCode, dateToCodes, ageText, type Candidate, type CodeFormat } from '../../lib/juliancode';
import { longDate, parseDateText, isoDate, daysInYear, type CalendarDate } from '../../lib/jde';

/** Holds a value's space until the browser knows today's date, so nothing moves (see EpochConverter). */
const Placeholder = ({ w }: { w: string }) => (
  <span aria-hidden="true" className={`inline-block h-4 ${w} max-w-full rounded bg-surface animate-pulse align-middle`} />
);

function CopyRow({
  label,
  value,
  mono = true,
  onCopy,
}: {
  label: string;
  value: string | null;
  mono?: boolean;
  onCopy: (text: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-gray-50 last:border-0">
      <span className="text-sm text-tx-secondary shrink-0">{label}</span>
      <span className="flex items-center gap-1.5 min-w-0">
        <span className={`text-sm font-semibold text-tx-primary text-right break-all ${mono ? 'font-mono' : ''}`}>
          {value ?? <Placeholder w="w-24" />}
        </span>
        <button
          type="button"
          onClick={() => value !== null && onCopy(value)}
          disabled={value === null}
          aria-label={`Copy ${label}`}
          className="shrink-0 p-1.5 rounded-lg text-tx-secondary hover:text-accent disabled:opacity-40"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
            />
          </svg>
        </button>
      </span>
    </div>
  );
}

const Note = ({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'warn' }) => (
  <p
    className={`text-sm leading-relaxed rounded-xl px-4 py-3 mt-3 ${
      tone === 'warn' ? 'bg-amber-50 text-amber-900 border border-amber-200' : 'bg-surface text-tx-secondary'
    }`}
  >
    {children}
  </p>
);

const Mono = ({ children }: { children: React.ReactNode }) => (
  <span className="font-mono text-tx-primary">{children}</span>
);

const FORMAT_TEXT: Record<CodeFormat, string> = {
  DDD: 'Three digits or fewer: the day of the year, with no year in the code.',
  YDDD: 'Four digits: the last digit of the year, then the day of the year (YDDD).',
  YYDDD: 'Five digits: a two-digit year, then the day of the year (YYDDD).',
  YYYYDDD: 'Seven digits: the year, then the day of the year (YYYYDDD).',
};

const WHY_SEVERAL: Record<CodeFormat, string | null> = {
  DDD: 'The code does not carry a year, so this year and last year are both shown.',
  YDDD: 'One year digit repeats every ten years, so the nearest three years ending in that digit are shown.',
  YYDDD: 'Two year digits do not say which century, so both are shown.',
  YYYYDDD: null,
};

function CandidateCard({
  c,
  first,
  several,
  onCopy,
}: {
  c: Candidate;
  first: boolean;
  several: boolean;
  onCopy: (text: string) => void;
}) {
  return (
    <div className={`rounded-xl border px-4 py-1 ${first ? 'border-accent/40' : 'border-glass-border'}`}>
      {several && (
        <div className="pt-2 text-[11px] font-semibold uppercase tracking-wide text-tx-secondary">
          {first && c.daysAgo >= 0 ? 'Most recent' : c.daysAgo < 0 ? 'Still to come' : 'Earlier'}: {c.year}
        </div>
      )}
      <CopyRow label="Calendar date" value={c.iso} onCopy={onCopy} />
      <CopyRow label="Day" value={longDate(c)} mono={false} onCopy={onCopy} />
      <CopyRow
        label="When"
        value={`${ageText(c.daysAgo)}, day ${c.dayOfYear} of ${c.daysInYear}`}
        mono={false}
        onCopy={onCopy}
      />
    </div>
  );
}

export const JulianDateCodeConverter = () => {
  // Today's date in the visitor's zone. Null until mounted so the server and
  // the browser render the same thing.
  const [today, setToday] = useState<CalendarDate | null>(null);
  const [input, setInput] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const n = new Date();
    const t = { year: n.getFullYear(), month: n.getMonth() + 1, day: n.getDate() };
    setToday(t);
    setDateInput(isoDate(t));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2000);
    return () => clearTimeout(t);
  }, [toast]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setToast('Copied to clipboard');
    } catch {
      setToast('Copy failed. Select the text and copy manually.');
    }
  };

  // Nothing is read until the browser knows today's date: the candidate years depend on it.
  const reading = useMemo(() => (today ? readCode(input, today) : null), [input, today]);
  const picked = parseDateText(dateInput);
  const pickedCodes = picked ? dateToCodes(picked) : null;
  const todayCodes = today ? dateToCodes(today) : null;

  return (
    <div className="bg-white rounded-3xl border border-glass-border shadow-xl overflow-hidden">
      <div className="p-5 md:p-6 border-b border-glass-border">
        <h2 className="text-base font-semibold text-tx-primary mb-1">
          <label htmlFor="jdc-in">Julian date code to calendar date</label>
        </h2>
        <p className="text-xs text-tx-secondary mb-3">
          Type the digits of the code: 3 (day only), 4 (YDDD), 5 (YYDDD) or 7 (YYYYDDD). Leave out any
          letters and plant or line numbers printed around it.
        </p>
        <input
          id="jdc-in"
          type="text"
          inputMode="numeric"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Type a code here, e.g. 6132"
          spellCheck={false}
          autoComplete="off"
          className="w-full px-4 py-3 rounded-xl border-2 border-glass-border bg-white font-mono text-base text-tx-primary placeholder:font-sans placeholder:text-sm placeholder:text-tx-secondary focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent transition-all"
        />

        {reading?.kind === 'code' && (
          <div className="mt-3">
            <p className="text-sm text-tx-secondary leading-relaxed mb-3">
              {FORMAT_TEXT[reading.format]}
              {WHY_SEVERAL[reading.format] ? ` ${WHY_SEVERAL[reading.format]}` : ''}
            </p>
            <div className="space-y-3">
              {reading.candidates.map((c, i) => (
                <CandidateCard
                  key={c.iso}
                  c={c}
                  first={i === 0}
                  several={reading.format !== 'YYYYDDD'}
                  onCopy={copy}
                />
              ))}
            </div>
            {reading.skippedYears.length > 0 && (
              <Note>
                Left out: {reading.skippedYears.slice().sort().join(' and ')}, which have no day{' '}
                {reading.dayOfYear}. Day 366 exists only in leap years.
              </Note>
            )}
          </div>
        )}

        {reading?.kind === 'date' && (
          <div className="mt-3 rounded-xl border border-glass-border px-4 py-1">
            <CopyRow label="Day of the year (DDD)" value={reading.codes.ddd} onCopy={copy} />
            <CopyRow label="Four digits (YDDD)" value={reading.codes.yddd} onCopy={copy} />
            <CopyRow label="Five digits (YYDDD)" value={reading.codes.yyddd} onCopy={copy} />
            <CopyRow label="Seven digits (YYYYDDD)" value={reading.codes.yyyyddd} onCopy={copy} />
            <CopyRow label="Day" value={longDate(reading.date)} mono={false} onCopy={copy} />
          </div>
        )}

        {reading?.kind === 'six-digits' && (
          <Note tone="warn">
            Six digits is not one of the day-of-year codes this page reads.{' '}
            {reading.jde ? (
              <>
                If it came from JD Edwards (CYYDDD) it means <Mono>{reading.jde}</Mono>: see the{' '}
              </>
            ) : (
              <>JD Edwards uses six digits (CYYDDD): see the </>
            )}
            <a href="/tools/jde-julian-date-converter/" className="underline hover:text-accent">
              JDE Julian date converter
            </a>
            . If the code has letters or extra digits around the date, type only the 3, 4, 5 or 7 digits of the
            date.
          </Note>
        )}

        {reading?.kind === 'julian-day-number' && (
          <Note tone="warn">
            This looks like an astronomical Julian Day Number, a count of days since 4713 BC, not a day-of-year
            code. The{' '}
            <a href="https://aa.usno.navy.mil/data/JulianDate" className="underline hover:text-accent" rel="noopener">
              US Naval Observatory converter
            </a>{' '}
            reads those.
          </Note>
        )}

        {reading?.kind === 'bad-day' && (
          <Note tone="warn">
            {reading.dayOfYear === 0
              ? 'There is no day 000. The last three digits are the day of the year, starting at 001.'
              : reading.dayOfYear > 366
                ? `The last three digits are the day of the year, which runs from 001 to 366. ${reading.dayOfYear} is not a day.`
                : `Day 366 exists only in leap years, and ${reading.years
                    .slice()
                    .sort()
                    .map((y) => `${y} (${daysInYear(y)} days)`)
                    .join(', ')} ${reading.years.length === 1 ? 'is' : 'are'} not.`}
          </Note>
        )}

        {reading?.kind === 'unreadable' && (
          <Note tone="warn">
            Not a code this page reads. Type only the digits, for example <Mono>132</Mono>, <Mono>6132</Mono>,{' '}
            <Mono>26132</Mono> or <Mono>2026132</Mono>, or a date such as <Mono>2026-05-12</Mono>.
          </Note>
        )}
      </div>

      <div className="p-5 md:p-6">
        <h2 className="text-sm font-semibold text-tx-primary mb-1">
          <label htmlFor="jdc-date">Date to Julian date code</label>
        </h2>
        <p className="text-xs text-tx-secondary mb-3">Opens on today's date in your time zone.</p>
        <input
          id="jdc-date"
          type="date"
          min="1000-01-01"
          max="9999-12-31"
          value={dateInput}
          onChange={(e) => setDateInput(e.target.value)}
          className="px-4 py-2.5 rounded-xl border border-glass-border bg-white font-mono text-sm text-tx-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
        />
        <div className="rounded-xl border border-glass-border px-4 py-1 mt-3">
          {today !== null && pickedCodes === null ? (
            <p className="py-2.5 text-sm text-tx-secondary">Pick a date.</p>
          ) : (
            <>
              <CopyRow label="Day of the year (DDD)" value={pickedCodes ? pickedCodes.ddd : null} onCopy={copy} />
              <CopyRow label="Four digits (YDDD)" value={pickedCodes ? pickedCodes.yddd : null} onCopy={copy} />
              <CopyRow label="Five digits (YYDDD)" value={pickedCodes ? pickedCodes.yyddd : null} onCopy={copy} />
              <CopyRow label="Seven digits (YYYYDDD)" value={pickedCodes ? pickedCodes.yyyyddd : null} onCopy={copy} />
            </>
          )}
          <CopyRow label="Today (YYDDD)" value={todayCodes ? todayCodes.yyddd : null} onCopy={copy} />
        </div>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="toast-pop fixed bottom-6 left-1/2 z-50 px-5 py-3 rounded-full shadow-xl text-sm font-medium text-white bg-emerald-600"
        >
          {toast}
        </div>
      )}
    </div>
  );
};
