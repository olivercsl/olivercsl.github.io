import React, { useMemo, useState } from 'react';
import {
  alertRows,
  budgetSpent,
  burnRate,
  errorBudgetRatio,
  formatHours,
  formatNumber,
  hoursToExhaustion,
  hoursToFire,
  isValidSlo,
  maxBurnRate,
  prometheusRules,
} from '../../lib/sloburn';

const TARGETS = ['99', '99.5', '99.9', '99.95', '99.99'];
const WINDOWS = [7, 14, 28, 30, 90];

const windowName = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : h >= 48 ? `${h / 24} days` : `${h} h`);

export const SloBurnRateCalculator = () => {
  const [slo, setSlo] = useState('99.9');
  const [days, setDays] = useState(30);
  const [errorRate, setErrorRate] = useState('1');
  const [spent, setSpent] = useState('0');
  const [job, setJob] = useState('myjob');
  const [toast, setToast] = useState('');

  const sloNum = Number(slo);
  const valid = slo.trim() !== '' && isValidSlo(sloNum);
  const errNum = Number(errorRate);
  const hasError = errorRate.trim() !== '' && Number.isFinite(errNum) && errNum >= 0 && errNum <= 100;
  const spentNum = Math.min(100, Math.max(0, Number(spent) || 0));

  const rows = useMemo(() => (valid ? alertRows(sloNum, days) : []), [valid, sloNum, days]);
  const rules = useMemo(() => (valid ? prometheusRules(sloNum, days, job) : ''), [valid, sloNum, days, job]);

  const current = valid && hasError ? burnRate(errNum, sloNum) : null;
  const left = current !== null ? hoursToExhaustion(current, days, 1 - spentNum / 100) : null;
  const perHour = current !== null ? budgetSpent(current, 1, days) * 100 : null;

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

  const neverFire = rows.filter((r) => !r.canFire);
  const tooLow = rows.filter((r) => r.canFire && r.belowSustainable);

  return (
    <div className="bg-white rounded-3xl border border-glass-border shadow-xl overflow-hidden text-left">
      {/* Inputs */}
      <div className="p-5 md:p-6 border-b border-glass-border">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="slo-target" className="block text-xs font-semibold text-tx-primary mb-1">
              SLO target (%)
            </label>
            <input
              id="slo-target"
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step="any"
              value={slo}
              onChange={(e) => setSlo(e.target.value)}
              className={inputClass}
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {TARGETS.map((t) => (
                <button key={t} type="button" onClick={() => setSlo(t)} aria-pressed={slo === t} className={chip(slo === t)}>
                  {t}%
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="block text-xs font-semibold text-tx-primary mb-1">SLO window</span>
            <div className="flex flex-wrap gap-1.5">
              {WINDOWS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  aria-pressed={days === d}
                  className={`${chip(days === d)} !text-sm !px-3 !py-2 !rounded-lg`}
                >
                  {d} days
                </button>
              ))}
            </div>
            <p className="text-[11px] text-tx-secondary mt-2">
              The period the SLO is measured over. Thresholds scale with it.
            </p>
          </div>
          <div>
            <label htmlFor="slo-error-rate" className="block text-xs font-semibold text-tx-primary mb-1">
              Current error rate (%)
            </label>
            <input
              id="slo-error-rate"
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step="any"
              value={errorRate}
              onChange={(e) => setErrorRate(e.target.value)}
              className={inputClass}
            />
            <p className="text-[11px] text-tx-secondary mt-1">Failed requests as a share of all requests</p>
          </div>
          <div>
            <label htmlFor="slo-spent" className="block text-xs font-semibold text-tx-primary mb-1">
              Budget already spent (%)
            </label>
            <input
              id="slo-spent"
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step="any"
              value={spent}
              onChange={(e) => setSpent(e.target.value)}
              className={inputClass}
            />
            <p className="text-[11px] text-tx-secondary mt-1">Leave at 0 for a fresh window</p>
          </div>
        </div>
      </div>

      {!valid ? (
        <p className="p-5 md:p-6 text-sm text-amber-900 bg-amber-50">
          Enter a target above 0 and below 100. A 100% target has no error budget, so every error
          is an infinite burn rate.
        </p>
      ) : (
        <>
          {/* Headline numbers */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-gray-100 border-b border-glass-border">
            {(
              [
                ['Error budget', `${formatNumber(errorBudgetRatio(sloNum) * 100, 6)}%`],
                ['Burn rate', current === null ? 'n/a' : `${formatNumber(current)}x`],
                ['Budget used per hour', perHour === null ? 'n/a' : `${formatNumber(perHour, 3)}%`],
                ['Budget gone in', left === null ? 'n/a' : formatHours(left)],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="p-4 text-center">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-tx-secondary mb-1">{label}</div>
                <div className="text-lg font-bold text-tx-primary tabular-nums">{value}</div>
              </div>
            ))}
          </div>

          {current !== null && (
            <p
              className={`mx-5 md:mx-6 mt-5 text-sm leading-relaxed rounded-xl px-4 py-3 border ${
                current > 1
                  ? 'bg-amber-50 text-amber-900 border-amber-100'
                  : 'bg-emerald-50 text-emerald-900 border-emerald-100'
              }`}
            >
              {current > 1
                ? `At ${formatNumber(errNum)}% errors the budget is being spent ${formatNumber(current)} times faster than a ${formatNumber(sloNum, 7)}% target over ${days} days allows. Held constant, ${spentNum > 0 ? 'what is left' : 'the whole budget'} lasts ${formatHours(left!)}.`
                : current === 0
                  ? 'No errors, so no budget is being spent.'
                  : `A burn rate of ${formatNumber(current)} is at or under 1, so the budget outlasts the ${days}-day window at this error rate.`}
            </p>
          )}

          {/* Alert thresholds */}
          <div className="p-5 md:p-6 border-b border-glass-border">
            <h2 className="text-sm font-semibold text-tx-primary mb-1">Multiwindow, multi-burn-rate alert thresholds</h2>
            <p className="text-xs text-tx-secondary mb-3">
              The windows and budget shares recommended in Google's SRE Workbook, recalculated for a{' '}
              {formatNumber(sloNum, 7)}% target over {days} days. An alert fires when both windows
              are over the threshold.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-tx-secondary border-b border-glass-border">
                    <th className="py-2 pr-3 font-semibold">Severity</th>
                    <th className="py-2 pr-3 font-semibold">Long</th>
                    <th className="py-2 pr-3 font-semibold">Short</th>
                    <th className="py-2 pr-3 font-semibold">Burn rate</th>
                    <th className="py-2 pr-3 font-semibold">Error rate</th>
                    <th className="py-2 pr-3 font-semibold">Budget spent</th>
                    <th className="py-2 font-semibold">Fires after</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {rows.map((r) => {
                    const fire = current !== null && r.canFire ? hoursToFire(current, r) : null;
                    return (
                      <tr key={r.id} className={r.canFire ? '' : 'text-tx-secondary'}>
                        <td className="py-2 pr-3 capitalize font-medium text-tx-primary">{r.severity}</td>
                        <td className="py-2 pr-3 tabular-nums whitespace-nowrap">{windowName(r.longHours)}</td>
                        <td className="py-2 pr-3 tabular-nums whitespace-nowrap">{windowName(r.shortHours)}</td>
                        <td className="py-2 pr-3 tabular-nums font-semibold text-tx-primary">{formatNumber(r.threshold)}</td>
                        <td className="py-2 pr-3 tabular-nums whitespace-nowrap">
                          {r.canFire ? `${formatNumber(r.errorRatePercent)}%` : 'over 100%'}
                        </td>
                        <td className="py-2 pr-3 tabular-nums">{formatNumber(r.budgetFraction * 100)}%</td>
                        <td className="py-2 tabular-nums whitespace-nowrap">
                          {!r.canFire ? 'cannot fire' : current === null ? 'n/a' : fire === null ? 'not at this rate' : formatHours(fire)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-tx-secondary mt-3 leading-relaxed">
              "Fires after" is how long the current error rate must last, starting from no errors,
              before the long window crosses the threshold.
            </p>
            {neverFire.length > 0 && (
              <p className="text-xs leading-relaxed rounded-xl px-4 py-3 mt-3 bg-amber-50 text-amber-900 border border-amber-100">
                With a {formatNumber(sloNum, 7)}% target the highest possible burn rate is{' '}
                {formatNumber(maxBurnRate(sloNum))}, reached when every request fails. A threshold of{' '}
                {neverFire.map((r) => formatNumber(r.threshold)).join(' or ')} can never be crossed,
                so that alert is left out of the rules below. Use a smaller budget share or a longer
                window for it.
              </p>
            )}
            {tooLow.length > 0 && (
              <p className="text-xs leading-relaxed rounded-xl px-4 py-3 mt-3 bg-amber-50 text-amber-900 border border-amber-100">
                Over a {days}-day window, the {tooLow.map((r) => windowName(r.longHours)).join(' and ')}{' '}
                {tooLow.length > 1 ? 'thresholds are' : 'threshold is'} well below a burn rate of 1,
                so {tooLow.length > 1 ? 'those alerts' : 'that alert'} would fire at an error rate the budget survives. Raise the
                budget share, or drop {tooLow.length > 1 ? 'them' : 'it'} for a window this short.
              </p>
            )}
          </div>

          {/* Prometheus rules */}
          <div className="p-5 md:p-6">
            <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
              <div>
                <h2 className="text-sm font-semibold text-tx-primary mb-1">Prometheus alerting rules</h2>
                <p className="text-xs text-tx-secondary">
                  In the form the SRE Workbook uses. The recording rules it names must already exist.
                </p>
              </div>
              <div className="flex items-end gap-2">
                <div>
                  <label htmlFor="slo-job" className="block text-[11px] font-semibold text-tx-primary mb-1">
                    job label
                  </label>
                  <input
                    id="slo-job"
                    type="text"
                    value={job}
                    onChange={(e) => setJob(e.target.value)}
                    spellCheck={false}
                    autoCapitalize="off"
                    className="w-32 px-3 py-1.5 rounded-lg border border-glass-border bg-white font-mono text-xs focus:outline-none focus:ring-2 focus:ring-accent/40"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => copy(rules)}
                  disabled={!rules}
                  className="px-3 py-1.5 rounded-lg bg-tx-primary text-white text-xs font-semibold hover:opacity-90 disabled:opacity-40"
                >
                  Copy rules
                </button>
              </div>
            </div>
            <pre className="text-[12px] leading-relaxed font-mono bg-surface border border-glass-border rounded-xl p-4 overflow-x-auto text-tx-primary">
              {rules || 'No alert can fire at this target.'}
            </pre>
            <p role="status" aria-live="polite" className="text-xs text-tx-secondary mt-2 h-4">
              {toast}
            </p>
          </div>
        </>
      )}
    </div>
  );
};
