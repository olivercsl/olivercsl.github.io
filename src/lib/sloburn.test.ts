import { describe, it, expect } from 'vitest';
import {
  WORKBOOK_WINDOWS,
  alertRows,
  budgetSpent,
  burnRate,
  burnRateThreshold,
  errorBudgetRatio,
  errorRateForBurn,
  formatHours,
  formatNumber,
  hoursToExhaustion,
  hoursToFire,
  isValidSlo,
  maxBurnRate,
  prometheusRules,
  sanitizeJob,
} from './sloburn';

// Expected values come from the Google SRE Workbook, chapter 5
// (https://sre.google/workbook/alerting-on-slos/), or were worked out
// separately in Python on 20 Dec 2026.

describe('burn rate', () => {
  it('matches the workbook table 5-4 for a 99.9% SLO over 30 days', () => {
    expect(errorBudgetRatio(99.9)).toBe(0.001);
    expect(burnRate(0.1, 99.9)).toBe(1);
    expect(burnRate(0.2, 99.9)).toBe(2);
    expect(burnRate(1, 99.9)).toBe(10);
    expect(burnRate(100, 99.9)).toBe(1000);
    expect(hoursToExhaustion(1, 30)).toBe(720); // 30 days
    expect(hoursToExhaustion(2, 30)).toBe(360); // 15 days
    expect(hoursToExhaustion(10, 30)).toBe(72); // 3 days
    expect(hoursToExhaustion(1000, 30) * 60).toBeCloseTo(43.2, 6); // "43 minutes"
  });

  it('matches the workbook: a 35x burn empties a 30-day budget in 20.5 hours', () => {
    expect(hoursToExhaustion(35, 30)).toBeCloseTo(20.571, 3);
  });

  it('shortens the time left when part of the budget is already spent', () => {
    expect(hoursToExhaustion(2, 30, 0.5)).toBe(180);
    expect(hoursToExhaustion(2, 30, 0)).toBe(0);
    expect(hoursToExhaustion(0, 30)).toBe(Infinity);
  });

  it('caps at the burn rate of a total outage', () => {
    expect(maxBurnRate(99.9)).toBe(1000);
    expect(maxBurnRate(99)).toBe(100);
    expect(maxBurnRate(90)).toBe(10);
  });

  it('turns a burn rate back into an error rate', () => {
    expect(errorRateForBurn(14.4, 99.9)).toBe(1.44);
    expect(errorRateForBurn(14.4, 99.95)).toBe(0.72);
    expect(errorRateForBurn(6, 99.95)).toBe(0.3);
    expect(errorRateForBurn(1, 99.99)).toBe(0.01);
  });

  it('rejects targets with no budget or no meaning', () => {
    expect(isValidSlo(99.9)).toBe(true);
    expect(isValidSlo(100)).toBe(false);
    expect(isValidSlo(0)).toBe(false);
    expect(isValidSlo(NaN)).toBe(false);
  });
});

describe('alert thresholds', () => {
  it('derives 36 for 5% of a 30-day budget in one hour (workbook)', () => {
    expect(burnRateThreshold(0.05, 1, 30)).toBe(36);
    expect(budgetSpent(36, 1, 30)).toBe(0.05);
  });

  it('reproduces the workbook thresholds for a 30-day window', () => {
    expect(alertRows(99.9, 30).map((r) => r.threshold)).toEqual([14.4, 6, 3, 1]);
    expect(alertRows(99.9, 30).map((r) => r.errorRatePercent)).toEqual([1.44, 0.6, 0.3, 0.1]);
  });

  it('scales the thresholds with the SLO window', () => {
    expect(alertRows(99.9, 28).map((r) => r.threshold)).toEqual([13.44, 5.6, 2.8, 0.933333333333]);
    expect(alertRows(99.9, 7).map((r) => r.threshold)).toEqual([3.36, 1.4, 0.7, 0.233333333333]);
    expect(alertRows(99.9, 90).map((r) => r.threshold)).toEqual([43.2, 18, 9, 3]);
  });

  it('keeps the short window at one twelfth of the long window', () => {
    for (const w of WORKBOOK_WINDOWS) expect(w.longHours / w.shortHours).toBeCloseTo(12, 9);
  });

  it('flags thresholds that can never fire: 14.4 needs more than 100% errors at 90%', () => {
    const rows = alertRows(90, 30);
    expect(rows[0].canFire).toBe(false); // 14.4 > max burn rate 10
    expect(rows[0].errorRatePercent).toBe(144);
    expect(rows[1].canFire).toBe(true); // 6 x 10% = 60% errors
    expect(alertRows(99.9, 30).every((r) => r.canFire)).toBe(true);
  });

  it('flags thresholds well below a burn rate of 1 on short SLO windows', () => {
    expect(alertRows(99.9, 7).map((r) => r.belowSustainable)).toEqual([false, false, true, true]);
    expect(alertRows(99.9, 14).map((r) => r.belowSustainable)).toEqual([false, false, false, true]);
    // 0.9333 over 28 days is close enough to 1 to leave alone.
    expect(alertRows(99.9, 28).some((r) => r.belowSustainable)).toBe(false);
    expect(alertRows(99.9, 30).some((r) => r.belowSustainable)).toBe(false);
  });

  it('times how long an alert takes to fire', () => {
    const rows = alertRows(99.9, 30);
    // Total outage, burn rate 1000: 14.4/1000 of an hour = 51.84 seconds.
    expect(hoursToFire(1000, rows[0])! * 3600).toBeCloseTo(51.84, 6);
    // 1% errors, burn rate 10: the 6h alert after 3.6 hours, the 3d ticket after 7.2 hours.
    expect(hoursToFire(10, rows[1])).toBeCloseTo(3.6, 9);
    expect(hoursToFire(10, rows[3])).toBeCloseTo(7.2, 9);
    // Burn rate 10 is under 14.4, so the 1h page never fires.
    expect(hoursToFire(10, rows[0])).toBeNull();
    expect(hoursToFire(0, rows[3])).toBeNull();
  });
});

describe('formatting', () => {
  it('prints plain decimals', () => {
    expect(formatNumber(14.4)).toBe('14.4');
    expect(formatNumber(13.44)).toBe('13.44');
    expect(formatNumber(0.933333333333)).toBe('0.9333');
    expect(formatNumber(6)).toBe('6');
    expect(formatNumber(100)).toBe('100');
    expect(formatNumber(1000)).toBe('1,000');
    expect(formatNumber(0.001, 6)).toBe('0.001');
    expect(formatNumber(0.00001, 6)).toBe('0.00001');
    expect(formatNumber(0)).toBe('0');
  });

  it('picks a readable unit for durations', () => {
    expect(formatHours(51.84 / 3600)).toBe('51.8 seconds');
    expect(formatHours(0.72)).toBe('43.2 minutes');
    expect(formatHours(1)).toBe('1 hour');
    expect(formatHours(20.5714)).toBe('20.6 hours');
    expect(formatHours(72)).toBe('3 days');
    expect(formatHours(720)).toBe('30 days');
    expect(formatHours(Infinity)).toBe('never');
  });
});

describe('prometheusRules', () => {
  it('writes the workbook thresholds for 99.9% over 30 days', () => {
    const y = prometheusRules(99.9, 30, 'checkout');
    expect(y).toContain('job:slo_errors_per_request:ratio_rate1h{job="checkout"} > (14.4 * 0.001)');
    expect(y).toContain('job:slo_errors_per_request:ratio_rate5m{job="checkout"} > (14.4 * 0.001)');
    expect(y).toContain('job:slo_errors_per_request:ratio_rate6h{job="checkout"} > (6 * 0.001)');
    expect(y).toContain('job:slo_errors_per_request:ratio_rate30m{job="checkout"} > (6 * 0.001)');
    expect(y).toContain('job:slo_errors_per_request:ratio_rate24h{job="checkout"} > (3 * 0.001)');
    expect(y).toContain('job:slo_errors_per_request:ratio_rate3d{job="checkout"} > (1 * 0.001)');
    expect(y).toContain('severity: page');
    expect(y).toContain('severity: ticket');
  });

  it('leaves out conditions that could never fire', () => {
    const y = prometheusRules(90, 30);
    expect(y).not.toContain('ratio_rate1h');
    expect(y).toContain('ratio_rate6h{job="myjob"} > (6 * 0.1)');
  });

  it('keeps hostile job names out of the expression', () => {
    expect(sanitizeJob('api"} or vector(1) #')).toBe('apiorvector1');
    expect(sanitizeJob('  ')).toBe('myjob');
    expect(sanitizeJob('prod/api-gateway:8080')).toBe('prod/api-gateway:8080');
  });
});
