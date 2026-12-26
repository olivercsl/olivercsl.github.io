import { describe, it, expect } from 'vitest';
import { readCode, dateToCodes, yearsFor, ageText, monthTable, daysBetween } from './juliancode';

// Expected dates and day counts were worked out separately with Python's
// datetime (date(y, 1, 1) + timedelta(d - 1)), with "today" fixed at 27 Dec 2026.
const TODAY = { year: 2026, month: 12, day: 27 };

const isos = (input: string) => {
  const r = readCode(input, TODAY);
  if (r.kind !== 'code') throw new Error(`not a code: ${r.kind}`);
  return r.candidates.map((c) => c.iso);
};

describe('the documented examples', () => {
  it("reads the egg carton example in 7 CFR 56.37, 132, as day 132 of this year and last", () => {
    const r = readCode('132', TODAY);
    expect(r.kind).toBe('code');
    if (r.kind !== 'code') return;
    expect(r.format).toBe('DDD');
    expect(r.candidates.map((c) => [c.iso, c.daysAgo])).toEqual([
      ['2026-05-12', 229],
      ['2025-05-12', 594],
    ]);
  });

  it("writes Microsoft's examples: 1 Jan 2007 is 2007001 and 31 Dec 2007 is 2007365", () => {
    expect(dateToCodes({ year: 2007, month: 1, day: 1 }).yyyyddd).toBe('2007001');
    expect(dateToCodes({ year: 2007, month: 12, day: 31 }).yyyyddd).toBe('2007365');
    expect(isos('2007365')).toEqual(['2007-12-31']);
    // Same page: 6/23/2007 is 07174 with a two-digit year and 2007174 with four.
    expect(dateToCodes({ year: 2007, month: 6, day: 23 })).toMatchObject({ yyddd: '07174', yyyyddd: '2007174' });
  });
});

describe('four digits, YDDD', () => {
  it('gives the latest year ending in that digit first, then ten years back, then the one to come', () => {
    const r = readCode('6132', TODAY);
    if (r.kind !== 'code') throw new Error(r.kind);
    expect(r.format).toBe('YDDD');
    expect(r.candidates.map((c) => [c.iso, c.daysAgo])).toEqual([
      ['2026-05-12', 229],
      ['2016-05-11', 3882],
      ['2036-05-11', -3423],
    ]);
  });

  it('picks years by their last digit', () => {
    expect(yearsFor('YDDD', 6, 2026)).toEqual([2026, 2016, 2036]);
    expect(yearsFor('YDDD', 7, 2026)).toEqual([2017, 2007, 2027]);
    expect(yearsFor('YDDD', 9, 2026)).toEqual([2019, 2009, 2029]);
    expect(yearsFor('YDDD', 0, 2026)).toEqual([2020, 2010, 2030]);
    expect(yearsFor('YDDD', 0, 2030)).toEqual([2030, 2020, 2040]);
  });

  it('reads 9045 as 14 February 2019 and 0105 as 14 April 2020 first', () => {
    expect(isos('9045')[0]).toBe('2019-02-14');
    expect(isos('0105')[0]).toBe('2020-04-14');
  });

  it('shifts by a day after February between leap and common years', () => {
    // Day 60 is 29 February in 2020 and 1 March in 2019 and 2029.
    expect(isos('0060')[0]).toBe('2020-02-29');
    expect(isos('9060')).toEqual(['2019-03-01', '2009-03-01', '2029-03-01']);
  });

  it('puts a date later this year after the past ones', () => {
    // Day 362 of 2026 is tomorrow.
    const r = readCode('6362', TODAY);
    if (r.kind !== 'code') throw new Error(r.kind);
    expect(r.candidates.map((c) => c.iso)).toEqual(['2016-12-27', '2026-12-28', '2036-12-27']);
    expect(r.candidates[1].daysAgo).toBe(-1);
  });

  it('keeps day 366 only for leap years', () => {
    const r = readCode('4366', TODAY);
    if (r.kind !== 'code') throw new Error(r.kind);
    // The years are 2024, 2014 and 2034; only 2024 has a day 366.
    expect(r.candidates.map((c) => c.iso)).toEqual(['2024-12-31']);
    expect(r.candidates[0].daysAgo).toBe(726);
    expect(r.skippedYears).toEqual([2014, 2034]);
  });

  it('rejects day 366 when no candidate year is a leap year', () => {
    expect(readCode('5366', TODAY)).toEqual({ kind: 'bad-day', dayOfYear: 366, years: [2025, 2015, 2035] });
  });
});

describe('three, five and seven digits', () => {
  it('reads today as day 361', () => {
    const r = readCode('361', TODAY);
    if (r.kind !== 'code') throw new Error(r.kind);
    expect(r.candidates[0]).toMatchObject({ iso: '2026-12-27', daysAgo: 0, daysInYear: 365 });
  });

  it('puts last year first when the day has not come yet this year', () => {
    const r = readCode('362', TODAY);
    if (r.kind !== 'code') throw new Error(r.kind);
    expect(r.candidates.map((c) => [c.iso, c.daysAgo])).toEqual([
      ['2025-12-28', 364],
      ['2026-12-28', -1],
    ]);
  });

  it('accepts a day without leading zeros', () => {
    expect(isos('45')).toEqual(['2026-02-14', '2025-02-14']);
  });

  it('reads YYDDD as both centuries, the past one first', () => {
    const r = readCode('26361', TODAY);
    if (r.kind !== 'code') throw new Error(r.kind);
    expect(r.format).toBe('YYDDD');
    expect(r.candidates.map((c) => [c.iso, c.daysAgo])).toEqual([
      ['2026-12-27', 0],
      ['1926-12-27', 36525],
    ]);
    expect(readCode('99001', TODAY)).toMatchObject({
      candidates: [
        { iso: '1999-01-01', daysAgo: 10222 },
        { iso: '2099-01-01', daysAgo: -26303 },
      ],
    });
  });

  it('reads seven digits as one date', () => {
    expect(isos('2026132')).toEqual(['2026-05-12']);
    expect(isos('2024366')).toEqual(['2024-12-31']);
  });
});

describe('things that are not day-of-year codes', () => {
  it('names astronomical Julian Day Numbers', () => {
    expect(readCode('2461402', TODAY)).toEqual({ kind: 'julian-day-number', value: 2461402 });
  });

  it('points six digits at JD Edwards, with the date when it is one', () => {
    expect(readCode('126001', TODAY)).toEqual({ kind: 'six-digits', jde: '2026-01-01' });
    expect(readCode('261232', TODAY)).toEqual({ kind: 'six-digits', jde: '2161-08-20' });
    expect(readCode('126400', TODAY)).toEqual({ kind: 'six-digits', jde: null });
  });

  it('rejects day 000 and days above 366', () => {
    expect(readCode('6000', TODAY).kind).toBe('bad-day');
    expect(readCode('367', TODAY).kind).toBe('bad-day');
    expect(readCode('26400', TODAY).kind).toBe('bad-day');
    expect(readCode('2025366', TODAY)).toEqual({ kind: 'bad-day', dayOfYear: 366, years: [2025] });
  });

  it('rejects text and impossible years', () => {
    expect(readCode('L6132', TODAY).kind).toBe('unreadable');
    expect(readCode('0026132', TODAY).kind).toBe('unreadable');
    expect(readCode('', TODAY).kind).toBe('empty');
  });
});

describe('date to code', () => {
  it('writes a date all four ways', () => {
    expect(dateToCodes(TODAY)).toEqual({ ddd: '361', yddd: '6361', yyddd: '26361', yyyyddd: '2026361' });
    expect(dateToCodes({ year: 2020, month: 2, day: 29 })).toEqual({ ddd: '060', yddd: '0060', yyddd: '20060', yyyyddd: '2020060' });
    expect(dateToCodes({ year: 2005, month: 1, day: 9 })).toEqual({ ddd: '009', yddd: '5009', yyddd: '05009', yyyyddd: '2005009' });
  });

  it('reads a typed date', () => {
    expect(readCode('2026-05-12', TODAY)).toMatchObject({ kind: 'date', codes: { yddd: '6132' } });
    expect(readCode('2026-02-30', TODAY).kind).toBe('unreadable');
  });

  it('round-trips every day of a leap year and a common year through YYYYDDD', () => {
    for (const year of [2024, 2026]) {
      for (let d = 1; d <= (year === 2024 ? 366 : 365); d++) {
        const r = readCode(`${year}${String(d).padStart(3, '0')}`, TODAY);
        if (r.kind !== 'code') throw new Error(`${year} ${d}`);
        expect(dateToCodes(r.candidates[0]).yyyyddd).toBe(`${year}${String(d).padStart(3, '0')}`);
      }
    }
  });
});

describe('helpers', () => {
  it('counts days between dates', () => {
    expect(daysBetween({ year: 2024, month: 12, day: 31 }, TODAY)).toBe(726);
    expect(daysBetween({ year: 2026, month: 12, day: 28 }, TODAY)).toBe(-1);
  });

  it('words an age', () => {
    expect(ageText(0)).toBe('today');
    expect(ageText(1)).toBe('1 day ago');
    expect(ageText(3882)).toBe('3,882 days ago');
    expect(ageText(-1)).toBe('in 1 day');
    expect(ageText(-3423)).toBe('in 3,423 days');
  });

  it('gives the first and last day number of each month', () => {
    expect(monthTable(false).map((m) => [m.first, m.last])).toEqual([
      [1, 31], [32, 59], [60, 90], [91, 120], [121, 151], [152, 181],
      [182, 212], [213, 243], [244, 273], [274, 304], [305, 334], [335, 365],
    ]);
    expect(monthTable(true).map((m) => [m.first, m.last])).toEqual([
      [1, 31], [32, 60], [61, 91], [92, 121], [122, 152], [153, 182],
      [183, 213], [214, 244], [245, 274], [275, 305], [306, 335], [336, 366],
    ]);
  });
});
