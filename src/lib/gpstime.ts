/**
 * GPS time, TAI and UTC.
 *
 * Three clocks that tick at the same rate and disagree by a whole number of
 * seconds. TAI is the atomic time scale and never jumps. UTC is TAI minus a
 * count that grows by one at every leap second. GPS time was set equal to UTC at
 * 0 h on 6 January 1980 and has ignored every leap second since, so it sits a
 * fixed 19 s behind TAI and a growing number of seconds ahead of UTC.
 *
 * Everything here is whole-second arithmetic on one internal value: TAI seconds
 * since 1970-01-01 00:00:00 TAI (what Linux returns for CLOCK_TAI). Fractions of
 * a second are carried as the digits the user typed, untouched, because no
 * conversion between these scales changes them.
 *
 * Sources, all opened on 30 Dec 2026:
 * - The leap second table below is the IERS file leap-seconds.list, as published
 *   by IANA (https://data.iana.org/time-zones/tzdb/leap-seconds.list) and by the
 *   IERS (https://hpiers.obspm.fr/iers/bul/bulc/ntp/leap-seconds.list). The two
 *   copies were byte for byte the same. Last update 6 July 2026, "File expires on
 *   28 June 2027". Its DTAI column is "the quantity to add to UTC to get the time
 *   in TAI".
 * - IERS Bulletin C 72 (Paris, 6 July 2026): "NO leap second will be introduced
 *   at the end of December 2026 ... from 2017 January 1, 0h UTC, until further
 *   notice : UTC-TAI = -37 s". https://datacenter.iers.org/data/latestVersion/bulletinC.txt
 * - GPS time, ESA Navipedia, "Time References in GNSS": "a continuous time scale
 *   (no leap seconds) ... It starts at 0 h UTC (midnight) of January 5th to 6th
 *   1980. At that epoch, the difference TAI-UTC was 19 seconds".
 *   https://gssc.esa.int/navipedia/index.php/Time_References_in_GNSS
 * - The ten-bit week number, US Department of Homeland Security memorandum on the
 *   April 2019 rollover: "The legacy GPS navigation message has a ten (10) bit
 *   parameter that represents WN ... rolls over to zero every 1024 weeks starting
 *   from 0000Z January 6, 1980", with rollovers on 21 August 1999 and 6 April 2019.
 *   https://www.cisa.gov/sites/default/files/documents/Memorandum_on_GPS_2019.pdf
 * - TAI seconds since 1958, C++ working draft [time.clock.tai]: "The clock
 *   tai_clock measures seconds since 1958-01-01 00:00:00 and is offset 10s ahead
 *   of UTC at this date." https://eel.is/c++draft/time.clock
 * - TAI seconds since 1970, Linux clock_gettime(2): CLOCK_TAI "counts seconds
 *   since 1970-01-01 00:00 TAI". https://man7.org/linux/man-pages/man2/clock_gettime.2.html
 * - Unix time has no leap seconds, POSIX base definitions 4.16: "each and every
 *   day shall be accounted for by exactly 86400 seconds".
 *   https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap04.html
 *
 * To update after a new Bulletin C: add the row, move TABLE_EXPIRES, and re-read
 * the file's own expiry line. The tests pin the current end of the table.
 */

/** [date the new offset starts at 0 h UTC, TAI minus UTC in seconds]. */
const LEAP_ROWS: [string, number][] = [
  ['1972-01-01', 10],
  ['1972-07-01', 11],
  ['1973-01-01', 12],
  ['1974-01-01', 13],
  ['1975-01-01', 14],
  ['1976-01-01', 15],
  ['1977-01-01', 16],
  ['1978-01-01', 17],
  ['1979-01-01', 18],
  ['1980-01-01', 19],
  ['1981-07-01', 20],
  ['1982-07-01', 21],
  ['1983-07-01', 22],
  ['1985-07-01', 23],
  ['1988-01-01', 24],
  ['1990-01-01', 25],
  ['1991-01-01', 26],
  ['1992-07-01', 27],
  ['1993-07-01', 28],
  ['1994-07-01', 29],
  ['1996-01-01', 30],
  ['1997-07-01', 31],
  ['1999-01-01', 32],
  ['2006-01-01', 33],
  ['2009-01-01', 34],
  ['2012-07-01', 35],
  ['2015-07-01', 36],
  ['2017-01-01', 37],
];

export interface LeapEntry {
  /** ISO date on which the offset takes effect, at 0 h UTC. */
  date: string;
  /** Unix seconds of that moment. */
  unix: number;
  /** TAI minus UTC from that moment on. */
  dtai: number;
}

export const LEAP_TABLE: LeapEntry[] = LEAP_ROWS.map(([date, dtai]) => ({
  date,
  unix: Date.parse(`${date}T00:00:00Z`) / 1000,
  dtai,
}));

/** The IERS file states no leap second before this date. Later offsets are an assumption. */
export const TABLE_EXPIRES = '2027-06-28';
const TABLE_EXPIRES_UNIX = Date.parse(`${TABLE_EXPIRES}T00:00:00Z`) / 1000;

export const SECONDS_PER_WEEK = 604_800;
export const WEEKS_PER_ERA = 1024;
/** TAI minus GPS time, fixed since the GPS epoch. */
export const TAI_MINUS_GPS = 19;
/** Unix seconds of the GPS epoch, 1980-01-06 00:00:00 UTC. */
export const GPS_EPOCH_UNIX = Date.UTC(1980, 0, 6) / 1000;
/** The GPS epoch on the internal scale: 1980-01-06 00:00:19 TAI. */
const GPS_EPOCH_TAI = GPS_EPOCH_UNIX + TAI_MINUS_GPS;
/** Seconds from 1958-01-01 to 1970-01-01 on any scale without leap seconds: 4,383 days. */
export const TAI_1958_TO_1970 = Date.UTC(1970, 0, 1) / 1000 - Date.UTC(1958, 0, 1) / 1000;

const FIRST = LEAP_TABLE[0];
/** Earliest instant the table covers, on the internal scale. */
const TAI_MIN = FIRST.unix + FIRST.dtai;
/** Year 9999 is as far as a four-digit year goes. */
const TAI_MAX = Date.UTC(9999, 11, 31, 23, 59, 59) / 1000;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A whole number of seconds plus the fraction digits as typed ("" for none). */
export interface Seconds {
  sec: number;
  frac: string;
}

export type InputKind =
  | 'utc'
  | 'gps-week'
  | 'gps-seconds'
  | 'tai-date'
  | 'tai-1970'
  | 'tai-1958'
  | 'unix';

export type Problem =
  | 'empty'
  | 'unreadable'
  | 'before-1972'
  | 'too-late'
  | 'sow-range'
  | 'not-a-leap-second';

export interface Reading {
  /** TAI seconds since 1970-01-01 00:00:00 TAI. */
  tai1970: number;
  /** TAI seconds since 1958-01-01 00:00:00 TAI. */
  tai1958: number;
  frac: string;
  /** 2026-12-30T01:02:03Z, or with :60 during a leap second. */
  utcIso: string;
  /** UTC weekday name. */
  utcWeekday: string;
  /** The instant is a leap second, 23:59:60 UTC. */
  leapSecond: boolean;
  /** Unix seconds. During a leap second, the value of 23:59:59. */
  unix: number;
  /** Calendar reading of the TAI clock, no zone suffix. */
  taiIso: string;
  /** TAI minus UTC at this instant. */
  taiMinusUtc: number;
  /** The offset rests on no leap second being announced after the table ends. */
  assumed: boolean;
  /** Null before the GPS epoch. */
  gps: {
    /** Seconds since 1980-01-06 00:00:00 GPS time. */
    seconds: number;
    /** Calendar reading of the GPS clock, no zone suffix. */
    iso: string;
    /** Week number counted from the epoch without rolling over. */
    week: number;
    /** What the ten-bit broadcast field carries. */
    week10: number;
    /** How many times the ten-bit field has rolled over: 0, 1, 2. */
    era: number;
    /** Seconds into the week, from Sunday 00:00:00 GPS time. */
    sow: number;
    /** 0 for Sunday to 6 for Saturday, on the GPS clock. */
    dow: number;
    dowName: string;
    /** GPS time minus UTC at this instant. */
    minusUtc: number;
  } | null;
}

export type Outcome = { ok: true; reading: Reading } | { ok: false; problem: Problem };

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const withFrac = (text: string, frac: string) => (frac ? `${text}.${frac}` : text);

/** Seconds since 1970 on a leap-free calendar to "YYYY-MM-DDTHH:MM:SS". */
function calendar(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 19);
}

/** "12", "12.500", " 1 167 264 018 " or "1,167,264,018" to whole seconds and fraction digits. */
export function parseSeconds(text: string): Seconds | null {
  const t = text.trim().replace(/[\s,_]/g, '');
  const m = /^(\d{1,15})(?:\.(\d{0,12}))?$/.exec(t);
  if (!m) return null;
  return { sec: Number(m[1]), frac: (m[2] ?? '').replace(/0+$/, '') };
}

/** TAI minus UTC in force at a Unix time, or null before 1972. */
export function dtaiAtUnix(unix: number): number | null {
  for (let i = LEAP_TABLE.length - 1; i >= 0; i--) {
    if (unix >= LEAP_TABLE[i].unix) return LEAP_TABLE[i].dtai;
  }
  return null;
}

/**
 * Internal TAI seconds to UTC. A leap second is the one TAI second just before a
 * new offset starts: it has no Unix value of its own and reads 23:59:60.
 */
function utcFromTai(tai: number): { unix: number; leap: boolean; dtai: number } | null {
  for (let i = LEAP_TABLE.length - 1; i >= 0; i--) {
    const e = LEAP_TABLE[i];
    const start = e.unix + e.dtai;
    if (tai >= start) return { unix: tai - e.dtai, leap: false, dtai: e.dtai };
    if (i > 0 && tai === start - 1) return { unix: e.unix - 1, leap: true, dtai: LEAP_TABLE[i - 1].dtai };
  }
  return null;
}

/** Everything about one instant, from internal TAI seconds. */
export function readTai(tai1970: number, frac = ''): Outcome {
  if (!Number.isSafeInteger(tai1970)) return { ok: false, problem: 'unreadable' };
  if (tai1970 < TAI_MIN) return { ok: false, problem: 'before-1972' };
  if (tai1970 > TAI_MAX) return { ok: false, problem: 'too-late' };
  const utc = utcFromTai(tai1970)!;

  const utcCal = calendar(utc.unix);
  const utcIso = `${withFrac(utc.leap ? `${utcCal.slice(0, 17)}60` : utcCal, frac)}Z`;

  const gpsSeconds = tai1970 - GPS_EPOCH_TAI;
  let gps: Reading['gps'] = null;
  if (gpsSeconds >= 0) {
    const week = Math.floor(gpsSeconds / SECONDS_PER_WEEK);
    const sow = gpsSeconds - week * SECONDS_PER_WEEK;
    const dow = Math.floor(sow / 86_400);
    gps = {
      seconds: gpsSeconds,
      iso: withFrac(calendar(GPS_EPOCH_UNIX + gpsSeconds), frac),
      week,
      week10: week % WEEKS_PER_ERA,
      era: Math.floor(week / WEEKS_PER_ERA),
      sow,
      dow,
      dowName: WEEKDAYS[dow],
      minusUtc: utc.dtai - TAI_MINUS_GPS,
    };
  }

  return {
    ok: true,
    reading: {
      tai1970,
      tai1958: tai1970 + TAI_1958_TO_1970,
      frac,
      utcIso,
      utcWeekday: WEEKDAYS[new Date(utc.unix * 1000).getUTCDay()],
      leapSecond: utc.leap,
      unix: utc.unix,
      taiIso: withFrac(calendar(tai1970), frac),
      taiMinusUtc: utc.dtai,
      assumed: utc.unix >= TABLE_EXPIRES_UNIX,
      gps,
    },
  };
}

interface Clock {
  /** Seconds since 1970 by plain calendar arithmetic, with seconds capped at 59. */
  sec: number;
  /** The text said :60. */
  sixty: boolean;
  frac: string;
}

/**
 * "2026-12-30", "2026-12-30 01:02", "2026-12-30T01:02:03.25Z". A trailing Z, UTC,
 * TAI or GPS is accepted and ignored: the input mode says which clock it is.
 */
export function parseClock(text: string): Clock | null {
  const t = text.trim().replace(/\s*(Z|UTC|TAI|GPS)$/i, '');
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,12}))?)?)?$/.exec(t);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 60) return null;
  const sixty = s === 60;
  const ms = Date.UTC(y, mo - 1, d, h, mi, sixty ? 59 : s);
  const back = new Date(ms);
  // Date.UTC rolls 31 February into March; a date that does not survive the round trip is not a date.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return { sec: ms / 1000, sixty, frac: (m[7] ?? '').replace(/0+$/, '') };
}

/** A UTC date and time to a reading. 23:59:60 is accepted only where a leap second happened. */
export function fromUtc(text: string): Outcome {
  if (!text.trim()) return { ok: false, problem: 'empty' };
  const c = parseClock(text);
  if (!c) return { ok: false, problem: 'unreadable' };
  if (c.sixty) {
    const e = LEAP_TABLE.find((x, i) => i > 0 && x.unix === c.sec + 1);
    if (!e) return { ok: false, problem: 'not-a-leap-second' };
    return readTai(e.unix + e.dtai - 1, c.frac);
  }
  const dtai = dtaiAtUnix(c.sec);
  if (dtai === null) return { ok: false, problem: 'before-1972' };
  return readTai(c.sec + dtai, c.frac);
}

/** A Unix timestamp in seconds. The repeated second after a leap second reads as 00:00:00. */
export function fromUnix(text: string): Outcome {
  if (!text.trim()) return { ok: false, problem: 'empty' };
  const s = parseSeconds(text);
  if (!s) return { ok: false, problem: 'unreadable' };
  const dtai = dtaiAtUnix(s.sec);
  if (dtai === null) return { ok: false, problem: 'before-1972' };
  return readTai(s.sec + dtai, s.frac);
}

/** A date and time read off a TAI clock. */
export function fromTaiDate(text: string): Outcome {
  if (!text.trim()) return { ok: false, problem: 'empty' };
  const c = parseClock(text);
  if (!c || c.sixty) return { ok: false, problem: 'unreadable' };
  return readTai(c.sec, c.frac);
}

/** TAI seconds counted from 1970 (Linux CLOCK_TAI) or from 1958 (C++ tai_clock). */
export function fromTaiSeconds(text: string, epoch: 1958 | 1970): Outcome {
  if (!text.trim()) return { ok: false, problem: 'empty' };
  const s = parseSeconds(text);
  if (!s) return { ok: false, problem: 'unreadable' };
  return readTai(epoch === 1958 ? s.sec - TAI_1958_TO_1970 : s.sec, s.frac);
}

/** Seconds since the GPS epoch. */
export function fromGpsSeconds(text: string): Outcome {
  if (!text.trim()) return { ok: false, problem: 'empty' };
  const s = parseSeconds(text);
  if (!s) return { ok: false, problem: 'unreadable' };
  return readTai(GPS_EPOCH_TAI + s.sec, s.frac);
}

/** A full week number and seconds of week. */
export function fromGpsWeek(week: number, sow: Seconds): Outcome {
  if (!Number.isInteger(week) || week < 0 || week > 500_000) return { ok: false, problem: 'unreadable' };
  if (sow.sec >= SECONDS_PER_WEEK) return { ok: false, problem: 'sow-range' };
  return readTai(GPS_EPOCH_TAI + week * SECONDS_PER_WEEK + sow.sec, sow.frac);
}

export interface WeekCandidate {
  era: number;
  /** The full week number this reading assumes. */
  week: number;
  reading: Reading;
  /** The era that contains "now". */
  current: boolean;
}

/**
 * A week number below 1024 may be the ten-bit broadcast value, which repeats
 * every 1024 weeks. Returns one reading per era up to the one that contains
 * `nowUnix`, most recent first. A receiver cannot report a week that has not
 * happened yet, so later eras are left out.
 */
export function weekCandidates(week10: number, sow: Seconds, nowUnix: number): WeekCandidate[] {
  if (!Number.isInteger(week10) || week10 < 0 || week10 >= WEEKS_PER_ERA) return [];
  const nowTai = nowUnix + (dtaiAtUnix(nowUnix) ?? FIRST.dtai);
  const nowEra = Math.max(0, Math.floor((nowTai - GPS_EPOCH_TAI) / (SECONDS_PER_WEEK * WEEKS_PER_ERA)));
  const out: WeekCandidate[] = [];
  for (let era = nowEra; era >= 0; era--) {
    const week = week10 + era * WEEKS_PER_ERA;
    const r = fromGpsWeek(week, sow);
    if (r.ok) out.push({ era, week, reading: r.reading, current: era === nowEra });
  }
  return out;
}

/** The moments the ten-bit week number returned to zero, and the next one. */
export function rollovers(count = 3): { era: number; week: number; reading: Reading }[] {
  const out = [];
  for (let era = 1; era <= count; era++) {
    const r = fromGpsWeek(era * WEEKS_PER_ERA, { sec: 0, frac: '' });
    if (r.ok) out.push({ era, week: era * WEEKS_PER_ERA, reading: r.reading });
  }
  return out;
}

/** Group digits for reading: 1167264018 to "1,167,264,018". Not for copying. */
export function grouped(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Seconds of week as HH:MM:SS on its day, for the explanation line. */
export function sowClock(sow: number): string {
  const t = sow % 86_400;
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`;
}
