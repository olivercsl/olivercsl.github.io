import React, { useEffect, useMemo, useState } from 'react';
import {
  fromUtc,
  fromUnix,
  fromGpsSeconds,
  fromGpsWeek,
  fromTaiDate,
  fromTaiSeconds,
  weekCandidates,
  parseSeconds,
  sowClock,
  TABLE_EXPIRES,
  WEEKS_PER_ERA,
  type InputKind,
  type Outcome,
  type Problem,
  type Reading,
  type WeekCandidate,
} from '../../lib/gpstime';

/** Holds a value's space until the browser knows the time, so nothing moves (see EpochConverter). */
const Placeholder = ({ w }: { w: string }) => (
  <span aria-hidden="true" className={`inline-block h-4 ${w} max-w-full rounded bg-surface animate-pulse align-middle`} />
);

function CopyRow({
  label,
  value,
  hint,
  mono = true,
  onCopy,
}: {
  label: string;
  value: string | null;
  hint?: string;
  mono?: boolean;
  onCopy: (text: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-gray-50 last:border-0">
      <span className="text-sm text-tx-secondary shrink-0 max-w-[45%]">{label}</span>
      <span className="flex items-center gap-1.5 min-w-0">
        <span className="text-right min-w-0">
          <span className={`block text-sm font-semibold text-tx-primary break-all ${mono ? 'font-mono' : ''}`}>
            {value ?? <Placeholder w="w-32" />}
          </span>
          {hint && value !== null && <span className="block text-xs text-tx-secondary">{hint}</span>}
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

const KINDS: { kind: InputKind; label: string; placeholder: string; help: string }[] = [
  {
    kind: 'utc',
    label: 'UTC date and time',
    placeholder: '2026-12-30 01:02:03',
    help: 'Year-month-day, then the time if you have one. Fractions of a second are kept.',
  },
  {
    kind: 'gps-week',
    label: 'GPS week and seconds of week',
    placeholder: '',
    help: 'The week number and the seconds into that week, also called time of week. Weeks start on Sunday.',
  },
  {
    kind: 'gps-seconds',
    label: 'GPS seconds',
    placeholder: '1126259462',
    help: 'Seconds since 1980-01-06 00:00:00, counted without a break.',
  },
  {
    kind: 'tai-date',
    label: 'TAI date and time',
    placeholder: '2026-12-30 01:02:40',
    help: 'A date and time read from a TAI clock.',
  },
  {
    kind: 'tai-1970',
    label: 'TAI seconds since 1970',
    placeholder: '1798588837',
    help: 'What Linux returns for CLOCK_TAI: seconds since 1970-01-01 00:00:00 TAI.',
  },
  {
    kind: 'tai-1958',
    label: 'TAI seconds since 1958',
    placeholder: '2177280037',
    help: 'Seconds since 1958-01-01 00:00:00 TAI, the epoch of the C++ tai_clock.',
  },
  {
    kind: 'unix',
    label: 'Unix time (seconds)',
    placeholder: '1798588800',
    help: 'Seconds since 1970-01-01 00:00:00 UTC, not counting leap seconds.',
  },
];

const PROBLEM_TEXT: Record<Exclude<Problem, 'empty'>, string> = {
  unreadable: 'That does not read as a value of the kind selected. Check the format shown under the box.',
  'before-1972':
    'The present system of leap seconds began on 1 January 1972, and this page does not convert earlier times.',
  'too-late': 'That is past the year 9999. Check the number of digits: this page takes seconds, not milliseconds.',
  'sow-range': 'Seconds of week run from 0 to 604799.999: a week has 604,800 seconds.',
  'not-a-leap-second':
    'A time of 23:59:60 exists only at the end of a day on which a leap second was added, and that was not one of them. The table below lists them.',
};

const withFrac = (n: number, frac: string) => (frac ? `${n}.${frac}` : String(n));

const inputClass =
  'w-full px-4 py-3 rounded-xl border-2 border-glass-border bg-white font-mono text-base text-tx-primary placeholder:text-tx-secondary/60 focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent transition-all';

/** The current moment as text for each input kind. */
function nowText(kind: InputKind): { text: string; week: string; sow: string } {
  const iso = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const o = fromUtc(iso);
  const blank = { text: '', week: '', sow: '' };
  if (!o.ok) return blank;
  const r = o.reading;
  switch (kind) {
    case 'utc':
      return { ...blank, text: iso };
    case 'gps-week':
      return r.gps ? { text: '', week: String(r.gps.week), sow: String(r.gps.sow) } : blank;
    case 'gps-seconds':
      return { ...blank, text: r.gps ? String(r.gps.seconds) : '' };
    case 'tai-date':
      return { ...blank, text: r.taiIso.replace('T', ' ') };
    case 'tai-1970':
      return { ...blank, text: String(r.tai1970) };
    case 'tai-1958':
      return { ...blank, text: String(r.tai1958) };
    case 'unix':
      return { ...blank, text: String(r.unix) };
  }
}

export const GpsTimeConverter = () => {
  const [kind, setKind] = useState<InputKind>('utc');
  const [text, setText] = useState('');
  const [week, setWeek] = useState('');
  const [sow, setSow] = useState('');
  // Which rollover era a week number below 1024 is read in. Null means the current one.
  const [era, setEra] = useState<number | null>(null);
  // Unix seconds when the page loaded. Null until mounted, so server and browser render the same.
  const [now, setNow] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    setText(nowText('utc').text);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2000);
    return () => clearTimeout(t);
  }, [toast]);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setToast('Copied to clipboard');
    } catch {
      setToast('Copy failed. Select the text and copy manually.');
    }
  };

  const fillNow = (k: InputKind) => {
    const n = nowText(k);
    setText(n.text);
    setWeek(n.week);
    setSow(n.sow);
    setEra(null);
  };

  const changeKind = (k: InputKind) => {
    setKind(k);
    fillNow(k);
  };

  const meta = KINDS.find((k) => k.kind === kind)!;

  const { outcome, candidates } = useMemo((): { outcome: Outcome | null; candidates: WeekCandidate[] } => {
    if (now === null) return { outcome: null, candidates: [] };
    switch (kind) {
      case 'utc':
        return { outcome: fromUtc(text), candidates: [] };
      case 'unix':
        return { outcome: fromUnix(text), candidates: [] };
      case 'gps-seconds':
        return { outcome: fromGpsSeconds(text), candidates: [] };
      case 'tai-date':
        return { outcome: fromTaiDate(text), candidates: [] };
      case 'tai-1970':
        return { outcome: fromTaiSeconds(text, 1970), candidates: [] };
      case 'tai-1958':
        return { outcome: fromTaiSeconds(text, 1958), candidates: [] };
      case 'gps-week': {
        if (!week.trim()) return { outcome: { ok: false, problem: 'empty' }, candidates: [] };
        const s = parseSeconds(sow.trim() === '' ? '0' : sow);
        if (!/^\d{1,6}$/.test(week.trim()) || !s) return { outcome: { ok: false, problem: 'unreadable' }, candidates: [] };
        const w = Number(week.trim());
        const full = fromGpsWeek(w, s);
        if (!full.ok || w >= WEEKS_PER_ERA) return { outcome: full, candidates: [] };
        const c = weekCandidates(w, s, now);
        const chosen = c.find((x) => x.era === era) ?? c[0];
        return { outcome: chosen ? { ok: true, reading: chosen.reading } : full, candidates: c };
      }
    }
  }, [kind, text, week, sow, era, now]);

  const r: Reading | null = outcome?.ok ? outcome.reading : null;
  const problem = outcome && !outcome.ok && outcome.problem !== 'empty' ? outcome.problem : null;
  // Rows hold their place while the page loads, so nothing shifts when the time arrives.
  const empty = outcome !== null && !outcome.ok && outcome.problem === 'empty';
  const showRows = problem === null && !empty;
  const local =
    r === null
      ? null
      : new Date(r.unix * 1000).toLocaleString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          timeZoneName: 'short',
        });
  const g = r?.gps ?? null;
  const noGps = r !== null && g === null;

  return (
    <div className="bg-white rounded-3xl border border-glass-border shadow-xl overflow-hidden text-left">
      <div className="p-5 md:p-6 border-b border-glass-border">
        <h2 className="text-base font-semibold text-tx-primary mb-3">
          <label htmlFor="gps-kind">Convert from</label>
        </h2>
        <div className="flex gap-2 mb-3">
          <select
            id="gps-kind"
            value={kind}
            onChange={(e) => changeKind(e.target.value as InputKind)}
            className="min-w-0 flex-1 px-3 py-2.5 rounded-xl border border-glass-border bg-white text-sm text-tx-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
          >
            {KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => fillNow(kind)}
            className="shrink-0 px-4 py-2.5 rounded-xl border border-glass-border text-sm font-medium text-tx-primary hover:border-accent hover:text-accent transition-colors"
          >
            Now
          </button>
        </div>

        {kind === 'gps-week' ? (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="gps-week" className="block text-xs text-tx-secondary mb-1">
                Week number
              </label>
              <input
                id="gps-week"
                type="text"
                inputMode="numeric"
                value={week}
                onChange={(e) => {
                  setWeek(e.target.value);
                  setEra(null);
                }}
                placeholder="2451"
                spellCheck={false}
                autoComplete="off"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="gps-sow" className="block text-xs text-tx-secondary mb-1">
                Seconds of week
              </label>
              <input
                id="gps-sow"
                type="text"
                inputMode="decimal"
                value={sow}
                onChange={(e) => setSow(e.target.value)}
                placeholder="259218"
                spellCheck={false}
                autoComplete="off"
                className={inputClass}
              />
            </div>
          </div>
        ) : (
          <input
            id="gps-in"
            type="text"
            inputMode={kind === 'utc' || kind === 'tai-date' ? 'text' : 'decimal'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={meta.placeholder}
            aria-label={meta.label}
            spellCheck={false}
            autoComplete="off"
            className={inputClass}
          />
        )}
        <p className="text-xs text-tx-secondary mt-2">{meta.help}</p>

        {candidates.length > 1 && r && (
          <div className="mt-4">
            <p className="text-sm text-tx-secondary leading-relaxed mb-2">
              A week number below 1024 may be the ten-bit value a receiver broadcasts, which starts again from
              zero every 1024 weeks. Week {week.trim()} has come round {candidates.length} times. Pick the one
              that fits your data:
            </p>
            <div className="space-y-2">
              {candidates.map((c) => {
                const on = c.reading === r;
                return (
                  <button
                    key={c.era}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setEra(c.era)}
                    className={`w-full flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 py-2.5 rounded-xl border text-left transition-colors ${
                      on ? 'border-accent bg-accent/5' : 'border-glass-border hover:border-accent/50'
                    }`}
                  >
                    <span className="text-sm text-tx-secondary">
                      {c.current ? 'Current cycle' : c.era === 0 ? 'First cycle' : 'Earlier cycle'}: full week{' '}
                      <span className="font-mono text-tx-primary">{c.week}</span>
                    </span>
                    <span className="font-mono text-sm font-semibold text-tx-primary">
                      {c.reading.utcIso.replace('T', ' ').replace('Z', ' UTC')}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {problem && <Note tone="warn">{PROBLEM_TEXT[problem]}</Note>}
        {empty && <Note>Type a value above, or press Now for the current time.</Note>}
      </div>

      {showRows && (
        <div className="p-5 md:p-6">
          <div className="rounded-xl border border-glass-border px-4 py-1">
            <CopyRow label="UTC" value={r ? r.utcIso : null} hint={r?.utcWeekday} onCopy={copy} />
            <CopyRow label="Your local time" value={local} mono={false} onCopy={copy} />
            {!noGps && (
              <>
                <CopyRow
                  label="GPS week, seconds of week"
                  value={g ? `${g.week} ${withFrac(g.sow, r!.frac)}` : null}
                  hint={g ? `${g.dowName} (day ${g.dow}) ${sowClock(g.sow)} GPS time` : undefined}
                  onCopy={copy}
                />
                <CopyRow
                  label="Week number, ten-bit"
                  value={g ? String(g.week10) : null}
                  hint={g ? `Week ${g.week} less ${g.era} x 1024` : undefined}
                  onCopy={copy}
                />
                <CopyRow label="GPS seconds" value={g ? withFrac(g.seconds, r!.frac) : null} onCopy={copy} />
                <CopyRow label="GPS time" value={g ? g.iso : null} hint="The GPS clock read as a date" onCopy={copy} />
              </>
            )}
            <CopyRow label="TAI" value={r ? r.taiIso : null} onCopy={copy} />
            <CopyRow label="TAI seconds since 1970" value={r ? withFrac(r.tai1970, r.frac) : null} onCopy={copy} />
            <CopyRow label="TAI seconds since 1958" value={r ? withFrac(r.tai1958, r.frac) : null} onCopy={copy} />
            <CopyRow label="Unix time" value={r ? withFrac(r.unix, r.frac) : null} onCopy={copy} />
            <CopyRow
              label="Offsets at this moment"
              value={r ? (g ? `GPS - UTC = ${g.minusUtc} s, TAI - UTC = ${r.taiMinusUtc} s` : `TAI - UTC = ${r.taiMinusUtc} s`) : null}
              mono={false}
              onCopy={copy}
            />
          </div>

          {r?.leapSecond && (
            <Note>
              This moment is a leap second, written 23:59:60 UTC. Unix time gives every day exactly 86,400
              seconds and has no value of its own for it, so the Unix time and local time shown are those of
              23:59:59.
            </Note>
          )}
          {noGps && <Note>GPS time starts on 6 January 1980, so there are no GPS values for this moment.</Note>}
          {r?.assumed && (
            <Note>
              The published leap second table runs to {TABLE_EXPIRES}. For later dates this page keeps the
              current offset of {r.taiMinusUtc} seconds. If a leap second is announced before this date, UTC here will
              be out by one second.
            </Note>
          )}
        </div>
      )}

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
