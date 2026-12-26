/**
 * Julian date codes: the day-of-year codes stamped on cartons, cans and
 * paperwork. 132 is the 132nd day of the year, 6132 is that day in a year
 * ending in 6, 26132 is that day in 2026.
 *
 * Sources opened on 27 Dec 2026:
 * - Microsoft: "A Julian date is sometimes used to refer to a date format that
 *   is a combination of the current year and the number of days since the
 *   beginning of the year. For example, January 1, 2007 is represented as
 *   2007001 and December 31, 2007 is represented as 2007365. Note that this
 *   format is not based on the Julian calendar."
 *   https://support.microsoft.com/en-us/office/insert-julian-dates-functions-0c7fa6aa-daff-402e-9990-93a5b76ba018
 * - Three digits, day only. 7 CFR 56.37, USDA graded shell eggs: "The lot
 *   number shall be the consecutive day of the year on which the eggs were
 *   packed (e.g., 132)".
 *   https://www.ecfr.gov/current/title-7/section-56.37
 * - Four digits, YDDD. 32 CFR 273.7, US Department of Defense document
 *   numbers: "6-digit DoDAAC + 1-digit last number of year, 3-digit Julian
 *   Date + 4-digit generator-assigned serial number".
 *   https://www.ecfr.gov/current/title-32/section-273.7
 *
 * A code with fewer than four year digits does not say which decade or
 * century it means, so decoding returns every year worth considering, the
 * most recent past one first, instead of one guess.
 */
import {
  type CalendarDate,
  dayOfYear,
  daysInYear,
  fromYearDay,
  isLeapYear,
  isoDate,
  jdeToDate,
  parseDateText,
} from './jde';

export type CodeFormat = 'DDD' | 'YDDD' | 'YYDDD' | 'YYYYDDD';

export interface Candidate extends CalendarDate {
  iso: string;
  dayOfYear: number;
  daysInYear: number;
  /** Whole days from this date to today: positive in the past, negative in the future. */
  daysAgo: number;
}

export interface Codes {
  ddd: string;
  yddd: string;
  yyddd: string;
  yyyyddd: string;
}

export type CodeReading =
  | { kind: 'empty' }
  /** A day-of-year code. `candidates` is never empty: past dates newest first, then future dates nearest first. */
  | { kind: 'code'; format: CodeFormat; dayOfYear: number; candidates: Candidate[]; skippedYears: number[] }
  /** A calendar date typed in. */
  | { kind: 'date'; date: CalendarDate; codes: Codes }
  /** Six digits: not a day-of-year code this page reads. `jde` is the JD Edwards CYYDDD reading, if it is one. */
  | { kind: 'six-digits'; jde: string | null }
  /** Seven digits in the range of astronomical Julian Day Numbers. */
  | { kind: 'julian-day-number'; value: number }
  /** The day part is 000, above 366, or 366 in years that all have 365 days. */
  | { kind: 'bad-day'; dayOfYear: number; years: number[] }
  | { kind: 'unreadable' };

const pad = (n: number, width: number) => String(n).padStart(width, '0');

const utc = (d: CalendarDate) => Date.UTC(d.year, d.month - 1, d.day);

/** Whole days from `d` to `today`; negative when `d` is in the future. */
export function daysBetween(d: CalendarDate, today: CalendarDate): number {
  return Math.round((utc(today) - utc(d)) / 86_400_000);
}

/** The four common ways to write a date as a Julian date code. */
export function dateToCodes(d: CalendarDate): Codes {
  const ddd = pad(dayOfYear(d), 3);
  return {
    ddd,
    yddd: `${d.year % 10}${ddd}`,
    yyddd: `${pad(d.year % 100, 2)}${ddd}`,
    yyyyddd: `${pad(d.year, 4)}${ddd}`,
  };
}

function candidate(year: number, doy: number, today: CalendarDate): Candidate | null {
  const date = fromYearDay(year, doy);
  if (!date) return null;
  return { ...date, iso: isoDate(date), dayOfYear: doy, daysInYear: daysInYear(year), daysAgo: daysBetween(date, today) };
}

/** Past and present dates newest first, then future dates nearest first. */
function order(list: Candidate[]): Candidate[] {
  const past = list.filter((c) => c.daysAgo >= 0).sort((a, b) => a.daysAgo - b.daysAgo);
  const future = list.filter((c) => c.daysAgo < 0).sort((a, b) => b.daysAgo - a.daysAgo);
  return [...past, ...future];
}

/**
 * The years a code could mean, before checking that the day exists in each.
 * - DDD: this year and last year.
 * - YDDD: the three years ending in that digit nearest to now: the latest one
 *   up to this year, the one ten years before it, and the next one to come.
 * - YYDDD: 19YY and 20YY.
 */
export function yearsFor(format: CodeFormat, yearDigits: number, currentYear: number): number[] {
  if (format === 'DDD') return [currentYear, currentYear - 1];
  if (format === 'YDDD') {
    const latest = currentYear - ((((currentYear - yearDigits) % 10) + 10) % 10);
    return [latest, latest - 10, latest + 10];
  }
  if (format === 'YYDDD') return [2000 + yearDigits, 1900 + yearDigits];
  return [yearDigits];
}

/** Astronomical Julian Day Numbers in this range cover 1858 to 2132. */
const JDN_MIN = 2_400_000;
const JDN_MAX = 2_500_000;

/**
 * Reads a pasted code or date. `today` is the visitor's date, which decides
 * the order of the candidate years and how long ago each one was.
 */
export function readCode(input: string, today: CalendarDate): CodeReading {
  const text = input.trim().replace(/[\s,]/g, '');
  if (text === '') return { kind: 'empty' };

  if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(text) || /^\d{8}$/.test(text)) {
    const date = parseDateText(text);
    return date ? { kind: 'date', date, codes: dateToCodes(date) } : { kind: 'unreadable' };
  }
  if (!/^\d{1,7}$/.test(text)) return { kind: 'unreadable' };

  if (text.length === 6) {
    const jde = jdeToDate(Number(text));
    return { kind: 'six-digits', jde: jde ? jde.iso : null };
  }
  if (text.length === 7) {
    const value = Number(text);
    if (value >= JDN_MIN && value < JDN_MAX) return { kind: 'julian-day-number', value };
  }

  const format: CodeFormat = text.length <= 3 ? 'DDD' : text.length === 4 ? 'YDDD' : text.length === 5 ? 'YYDDD' : 'YYYYDDD';
  const doy = Number(text.slice(-3));
  const yearDigits = format === 'DDD' ? 0 : Number(text.slice(0, -3));
  const years = yearsFor(format, yearDigits, today.year);
  // A year of 0000 to 0999 is a typo, not a date.
  if (format === 'YYYYDDD' && yearDigits < 1000) return { kind: 'unreadable' };

  const found: Candidate[] = [];
  const skippedYears: number[] = [];
  for (const y of years) {
    const c = candidate(y, doy, today);
    if (c) found.push(c);
    else skippedYears.push(y);
  }
  if (found.length === 0) return { kind: 'bad-day', dayOfYear: doy, years };
  return { kind: 'code', format, dayOfYear: doy, candidates: order(found), skippedYears };
}

/** "today", "1 day ago", "3,882 days ago", "in 3 days". */
export function ageText(daysAgo: number): string {
  if (daysAgo === 0) return 'today';
  const n = Math.abs(daysAgo);
  const days = `${n.toLocaleString('en-US')} ${n === 1 ? 'day' : 'days'}`;
  return daysAgo > 0 ? `${days} ago` : `in ${days}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The day-of-year number of the first and last day of each month, for a common or a leap year. */
export function monthTable(leap: boolean): { month: string; first: number; last: number }[] {
  // 2023 is a common year and 2024 a leap year; only the year's length matters.
  const year = leap ? 2024 : 2023;
  return MONTHS.map((month, i) => ({
    month,
    first: dayOfYear({ year, month: i + 1, day: 1 }),
    last: dayOfYear({ year, month: i + 1, day: new Date(Date.UTC(year, i + 1, 0)).getUTCDate() }),
  }));
}

export { isLeapYear };
