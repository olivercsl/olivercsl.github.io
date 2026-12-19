/**
 * SLO burn rate and error budget alerting arithmetic. Pure math, no
 * dependencies.
 *
 * Source for every definition and default here: Google SRE Workbook,
 * chapter 5 "Alerting on SLOs", https://sre.google/workbook/alerting-on-slos/
 * (opened 20 Dec 2026).
 *  - Burn rate 1 spends exactly the whole budget over the SLO window
 *    (Table 5-4: 99.9% over 30 days, 0.1% errors = burn rate 1, 30 days;
 *    burn rate 1,000 = 100% errors, 43 minutes).
 *  - "Five percent of a 30-day error budget spend over one hour requires a
 *    burn rate of 36", which gives
 *    burn rate = budget fraction x SLO window / alert window.
 *  - Table 5-8, recommended parameters: page at 14.4 (1h long, 5m short, 2%
 *    of budget), page at 6 (6h, 30m, 5%), ticket at 1 (3d, 6h, 10%).
 *  - The chapter's sample rule adds a second ticket condition at burn rate 3
 *    over 24h with a 2h short window, which is also 10% of a 30-day budget.
 *  - "A good guideline is to make the short window 1/12 the duration of the
 *    long window."
 */

export interface AlertWindow {
  id: string;
  severity: 'page' | 'ticket';
  /** Long window in hours. */
  longHours: number;
  /** Short window in hours. */
  shortHours: number;
  /** Prometheus-style labels for the two windows, as the workbook writes them. */
  longLabel: string;
  shortLabel: string;
  /** Share of the whole error budget spent over the long window when the alert fires. */
  budgetFraction: number;
}

/** The workbook's recommended windows (Table 5-8 plus the 24h rule from its sample). */
export const WORKBOOK_WINDOWS: AlertWindow[] = [
  { id: 'page-1h', severity: 'page', longHours: 1, shortHours: 5 / 60, longLabel: '1h', shortLabel: '5m', budgetFraction: 0.02 },
  { id: 'page-6h', severity: 'page', longHours: 6, shortHours: 0.5, longLabel: '6h', shortLabel: '30m', budgetFraction: 0.05 },
  { id: 'ticket-24h', severity: 'ticket', longHours: 24, shortHours: 2, longLabel: '24h', shortLabel: '2h', budgetFraction: 0.1 },
  { id: 'ticket-3d', severity: 'ticket', longHours: 72, shortHours: 6, longLabel: '3d', shortLabel: '6h', budgetFraction: 0.1 },
];

/** Removes binary floating point noise such as 0.0010000000000000009. */
function tidy(n: number): number {
  return Number(n.toPrecision(12));
}

export function isValidSlo(sloPercent: number): boolean {
  return Number.isFinite(sloPercent) && sloPercent > 0 && sloPercent < 100;
}

/** The error budget as a ratio: 99.9 gives 0.001. */
export function errorBudgetRatio(sloPercent: number): number {
  return tidy(1 - sloPercent / 100);
}

/** Burn rate = observed error ratio / error budget ratio. */
export function burnRate(errorRatePercent: number, sloPercent: number): number {
  return tidy(errorRatePercent / 100 / errorBudgetRatio(sloPercent));
}

/** The burn rate when every request fails. No alert threshold above this can fire. */
export function maxBurnRate(sloPercent: number): number {
  return tidy(1 / errorBudgetRatio(sloPercent));
}

/** The error rate, in percent, that a burn rate stands for at this SLO. */
export function errorRateForBurn(rate: number, sloPercent: number): number {
  return tidy(rate * errorBudgetRatio(sloPercent) * 100);
}

/**
 * Hours until the budget is gone at a constant burn rate.
 * remainingFraction is the share of the budget still unspent (1 = untouched).
 */
export function hoursToExhaustion(rate: number, sloWindowDays: number, remainingFraction = 1): number {
  if (!(rate > 0)) return Infinity;
  return tidy((sloWindowDays * 24 * Math.max(0, remainingFraction)) / rate);
}

/** Burn rate that spends budgetFraction of the budget in alertHours. */
export function burnRateThreshold(budgetFraction: number, alertHours: number, sloWindowDays: number): number {
  return tidy((budgetFraction * sloWindowDays * 24) / alertHours);
}

/** Share of the whole budget spent by burning at `rate` for `hours`. */
export function budgetSpent(rate: number, hours: number, sloWindowDays: number): number {
  return tidy((rate * hours) / (sloWindowDays * 24));
}

export interface AlertRow extends AlertWindow {
  /** Burn rate threshold for this SLO window. */
  threshold: number;
  /** The same threshold as an error rate in percent. */
  errorRatePercent: number;
  /** False when the threshold is above the burn rate of a total outage. */
  canFire: boolean;
  /**
   * True when the threshold is clearly below 1 (under 0.9): the alert fires at
   * a pace the budget survives. The 28-day ticket threshold of 0.93 is close
   * enough to 1 that it is not flagged.
   */
  belowSustainable: boolean;
}

export function alertRows(sloPercent: number, sloWindowDays: number, windows = WORKBOOK_WINDOWS): AlertRow[] {
  const max = maxBurnRate(sloPercent);
  return windows.map((w) => {
    const threshold = burnRateThreshold(w.budgetFraction, w.longHours, sloWindowDays);
    return {
      ...w,
      threshold,
      errorRatePercent: errorRateForBurn(threshold, sloPercent),
      canFire: threshold < max,
      belowSustainable: threshold < 0.9,
    };
  });
}

/**
 * Hours from the start of a constant error rate until the long window average
 * crosses the threshold. The workbook's formula: (1 - SLO) / error ratio x
 * alerting window x burn rate. Returns null when the alert never fires.
 * Assumes no errors before the incident started.
 */
export function hoursToFire(currentBurn: number, row: Pick<AlertRow, 'threshold' | 'longHours'>): number | null {
  if (!(currentBurn > 0) || currentBurn <= row.threshold) return null;
  return tidy((row.threshold / currentBurn) * row.longHours);
}

function stripZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** A plain decimal with up to `sig` significant digits and no exponent. */
export function formatNumber(n: number, sig = 4): string {
  if (!Number.isFinite(n)) return n > 0 ? '∞' : '0';
  if (n === 0) return '0';
  const rounded = Number(n.toPrecision(sig));
  const abs = Math.abs(rounded);
  if (abs >= 1000) return rounded.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (abs >= 1e-6) {
    const decimals = Math.max(0, sig - 1 - Math.floor(Math.log10(abs)));
    return stripZeros(rounded.toFixed(Math.min(20, decimals)));
  }
  return stripZeros(rounded.toFixed(20));
}

/** 0.864 minutes reads better as "52 seconds"; 20.57 hours as "20.6 hours". */
export function formatHours(hours: number): string {
  if (!Number.isFinite(hours)) return 'never';
  const seconds = hours * 3600;
  const unit = (v: number, name: string) => `${formatNumber(v, 3)} ${name}${Number(formatNumber(v, 3)) === 1 ? '' : 's'}`;
  if (seconds < 60) return unit(seconds, 'second');
  if (seconds < 3600) return unit(seconds / 60, 'minute');
  if (hours < 48) return unit(hours, 'hour');
  return unit(hours / 24, 'day');
}

/** Keeps a job name safe inside a PromQL label matcher. */
export function sanitizeJob(job: string): string {
  const cleaned = job.trim().replace(/[^A-Za-z0-9_.:\-/]/g, '');
  return cleaned || 'myjob';
}

/**
 * Prometheus alerting rules in the shape of the workbook's sample: both the
 * long and the short window must be over the threshold. The recording rules
 * (job:slo_errors_per_request:ratio_rate1h and so on) are the workbook's
 * names and must already exist.
 */
export function prometheusRules(sloPercent: number, sloWindowDays: number, job = 'myjob'): string {
  const budget = formatNumber(errorBudgetRatio(sloPercent), 6);
  const j = sanitizeJob(job);
  const rows = alertRows(sloPercent, sloWindowDays).filter((r) => r.canFire);
  const metric = (label: string) => `job:slo_errors_per_request:ratio_rate${label}{job="${j}"}`;
  const cond = (r: AlertRow) => {
    const t = `(${formatNumber(r.threshold, 4)} * ${budget})`;
    return [`      (`, `        ${metric(r.longLabel)} > ${t}`, `        and`, `        ${metric(r.shortLabel)} > ${t}`, `      )`].join('\n');
  };
  const rule = (name: string, severity: 'page' | 'ticket') => {
    const mine = rows.filter((r) => r.severity === severity);
    if (mine.length === 0) return null;
    return [
      `  - alert: ${name}`,
      `    expr: |`,
      mine.map(cond).join('\n      or\n'),
      `    labels:`,
      `      severity: ${severity}`,
    ].join('\n');
  };
  const rules = [rule('ErrorBudgetBurnFast', 'page'), rule('ErrorBudgetBurnSlow', 'ticket')].filter(Boolean);
  if (rules.length === 0) return '';
  return [`groups:`, `- name: slo-burn-rate`, `  rules:`, ...rules].join('\n') + '\n';
}
