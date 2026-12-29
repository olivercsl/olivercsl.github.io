import { describe, it, expect } from 'vitest';
import {
  LEAP_TABLE,
  TABLE_EXPIRES,
  GPS_EPOCH_UNIX,
  TAI_1958_TO_1970,
  fromUtc,
  fromUnix,
  fromGpsSeconds,
  fromGpsWeek,
  fromTaiDate,
  fromTaiSeconds,
  weekCandidates,
  rollovers,
  parseSeconds,
  parseClock,
  dtaiAtUnix,
  grouped,
  sowClock,
  type Outcome,
  type Reading,
} from './gpstime';

// Expected values were worked out separately on 30 Dec 2026 with Python's
// datetime and a leap second table parsed straight from the downloaded IERS file
// (NTP seconds minus 2,208,988,800), not from this library. Two of them are also
// public reference points: GPS second 1,000,000,000 fell at 2011-09-14 01:46:25
// UTC, and the first gravitational wave detection, GW150914, is catalogued at
// GPS 1126259462, 2015-09-14 09:50:45 UTC.

const ok = (o: Outcome): Reading => {
  if (!o.ok) throw new Error(`expected a reading, got ${o.problem}`);
  return o.reading;
};
const problem = (o: Outcome) => (o.ok ? 'ok' : o.problem);

describe('the leap second table', () => {
  it('matches the IERS file: 28 rows, from 10 s in 1972 to 37 s in 2017', () => {
    expect(LEAP_TABLE).toHaveLength(28);
    expect(LEAP_TABLE[0]).toEqual({ date: '1972-01-01', unix: 63072000, dtai: 10 });
    expect(LEAP_TABLE[27]).toEqual({ date: '2017-01-01', unix: 1483228800, dtai: 37 });
    expect(TABLE_EXPIRES).toBe('2027-06-28');
  });

  it('rises by exactly one second per row, on 1 January or 1 July', () => {
    for (let i = 1; i < LEAP_TABLE.length; i++) {
      expect(LEAP_TABLE[i].dtai - LEAP_TABLE[i - 1].dtai).toBe(1);
      expect(LEAP_TABLE[i].date.slice(5)).toMatch(/^(01|07)-01$/);
    }
  });

  it('gives the offset in force at a Unix time', () => {
    expect(dtaiAtUnix(63071999)).toBeNull();
    expect(dtaiAtUnix(63072000)).toBe(10);
    expect(dtaiAtUnix(315964800)).toBe(19);
    expect(dtaiAtUnix(1483228799)).toBe(36);
    expect(dtaiAtUnix(1483228800)).toBe(37);
    expect(dtaiAtUnix(1798588800)).toBe(37);
  });

  it('has the constants right', () => {
    expect(GPS_EPOCH_UNIX).toBe(315964800);
    expect(TAI_1958_TO_1970).toBe(378691200);
  });
});

describe('UTC to everything', () => {
  it('reads the GPS epoch as zero', () => {
    const r = ok(fromUtc('1980-01-06T00:00:00Z'));
    expect(r.gps).toMatchObject({ seconds: 0, week: 0, sow: 0, dow: 0, minusUtc: 0, iso: '1980-01-06T00:00:00' });
    expect(r.taiIso).toBe('1980-01-06T00:00:19');
    expect(r.taiMinusUtc).toBe(19);
    expect(r.tai1970).toBe(315964819);
    expect(r.tai1958).toBe(694656019);
  });

  it('reads 30 December 2026', () => {
    const r = ok(fromUtc('2026-12-30'));
    expect(r.unix).toBe(1798588800);
    expect(r.utcIso).toBe('2026-12-30T00:00:00Z');
    expect(r.utcWeekday).toBe('Wednesday');
    expect(r.taiIso).toBe('2026-12-30T00:00:37');
    expect(r.tai1970).toBe(1798588837);
    expect(r.tai1958).toBe(2177280037);
    expect(r.taiMinusUtc).toBe(37);
    expect(r.assumed).toBe(false);
    expect(r.gps).toEqual({
      seconds: 1482624018,
      iso: '2026-12-30T00:00:18',
      week: 2451,
      week10: 403,
      era: 2,
      sow: 259218,
      dow: 3,
      dowName: 'Wednesday',
      minusUtc: 18,
    });
  });

  it('reads the two public reference points', () => {
    expect(ok(fromUtc('2011-09-14 01:46:25')).gps!.seconds).toBe(1000000000);
    const gw = ok(fromUtc('2015-09-14T09:50:45Z'));
    expect(gw.gps).toMatchObject({ seconds: 1126259462, week: 1862, sow: 121862, dow: 1, minusUtc: 17 });
    expect(gw.taiIso).toBe('2015-09-14T09:51:21');
  });

  it('uses the offset of the day: 13 s at the start of 2000, 14 s at the start of 2006', () => {
    expect(ok(fromUtc('2000-01-01')).gps).toMatchObject({ seconds: 630720013, week: 1042, sow: 518413, dow: 6, minusUtc: 13 });
    expect(ok(fromUtc('2006-01-01')).gps).toMatchObject({ seconds: 820108814, week: 1356, sow: 14, minusUtc: 14 });
  });

  it('accepts the usual spellings and carries fractions through untouched', () => {
    expect(ok(fromUtc('2026-12-30 00:00')).unix).toBe(1798588800);
    expect(ok(fromUtc(' 2026-12-30T00:00:00 UTC ')).unix).toBe(1798588800);
    const r = ok(fromUtc('2026-12-30T00:00:00.123456789Z'));
    expect(r.frac).toBe('123456789');
    expect(r.utcIso).toBe('2026-12-30T00:00:00.123456789Z');
    expect(r.taiIso).toBe('2026-12-30T00:00:37.123456789');
    expect(r.gps!.iso).toBe('2026-12-30T00:00:18.123456789');
    expect(ok(fromUtc('2026-12-30T00:00:00.500Z')).frac).toBe('5');
  });

  it('works before the GPS epoch, without GPS values', () => {
    const r = ok(fromUtc('1972-01-01'));
    expect(r.taiIso).toBe('1972-01-01T00:00:10');
    expect(r.tai1958).toBe(441763210);
    expect(r.gps).toBeNull();
  });

  it('refuses what it cannot convert', () => {
    expect(problem(fromUtc(''))).toBe('empty');
    expect(problem(fromUtc('1971-12-31T23:59:59Z'))).toBe('before-1972');
    expect(problem(fromUtc('yesterday'))).toBe('unreadable');
    expect(problem(fromUtc('2026-02-30'))).toBe('unreadable');
    expect(problem(fromUtc('2026-13-01'))).toBe('unreadable');
    expect(problem(fromUtc('2026-12-30 24:00:00'))).toBe('unreadable');
  });

  it('flags offsets after the table ends as assumed', () => {
    expect(ok(fromUtc('2027-06-27T23:59:59Z')).assumed).toBe(false);
    const r = ok(fromUtc('2030-01-01'));
    expect(r.assumed).toBe(true);
    expect(r.gps!.seconds).toBe(1577491218);
  });
});

describe('leap seconds', () => {
  it('steps GPS minus UTC from 17 to 18 across the end of 2016', () => {
    const before = ok(fromUtc('2016-12-31T23:59:59Z'));
    const leap = ok(fromUtc('2016-12-31T23:59:60Z'));
    const after = ok(fromUtc('2017-01-01T00:00:00Z'));
    expect([before.gps!.seconds, leap.gps!.seconds, after.gps!.seconds]).toEqual([1167264016, 1167264017, 1167264018]);
    expect([before.gps!.minusUtc, leap.gps!.minusUtc, after.gps!.minusUtc]).toEqual([17, 17, 18]);
    expect(leap.leapSecond).toBe(true);
    expect(leap.utcIso).toBe('2016-12-31T23:59:60Z');
    expect(leap.utcWeekday).toBe('Saturday');
    expect(leap.unix).toBe(1483228799);
    expect(after.unix).toBe(1483228800);
    expect(after.taiIso).toBe('2017-01-01T00:00:37');
  });

  it('writes 23:59:60 when a GPS or TAI value lands on a leap second', () => {
    expect(ok(fromGpsSeconds('1167264017')).utcIso).toBe('2016-12-31T23:59:60Z');
    expect(ok(fromGpsSeconds('1167264017.25')).utcIso).toBe('2016-12-31T23:59:60.25Z');
    expect(ok(fromTaiDate('2017-01-01 00:00:36')).utcIso).toBe('2016-12-31T23:59:60Z');
    // The mid-year one: 30 June 2015.
    expect(ok(fromGpsSeconds('1119744015')).utcIso).toBe('2015-06-30T23:59:59Z');
    expect(ok(fromGpsSeconds('1119744016')).utcIso).toBe('2015-06-30T23:59:60Z');
    expect(ok(fromGpsSeconds('1119744017')).utcIso).toBe('2015-07-01T00:00:00Z');
  });

  it('accepts :60 only where a leap second happened', () => {
    expect(problem(fromUtc('2015-06-30T23:59:60Z'))).toBe('ok');
    expect(problem(fromUtc('2026-12-30T23:59:60Z'))).toBe('not-a-leap-second');
    expect(problem(fromUtc('2016-12-31T22:59:60Z'))).toBe('not-a-leap-second');
    // 1 January 1972 opens the table; the second before it was not a leap second.
    expect(problem(fromUtc('1971-12-31T23:59:60Z'))).toBe('not-a-leap-second');
  });

  it('reads the Unix value shared by a leap second and the next second as the next second', () => {
    expect(ok(fromUnix('1483228800')).utcIso).toBe('2017-01-01T00:00:00Z');
    expect(ok(fromUnix('1483228799')).utcIso).toBe('2016-12-31T23:59:59Z');
  });
});

describe('GPS to UTC', () => {
  it('converts seconds since the epoch', () => {
    expect(ok(fromGpsSeconds('0')).utcIso).toBe('1980-01-06T00:00:00Z');
    expect(ok(fromGpsSeconds('1000000000')).utcIso).toBe('2011-09-14T01:46:25Z');
    expect(ok(fromGpsSeconds('1126259462')).utcIso).toBe('2015-09-14T09:50:45Z');
    expect(ok(fromGpsSeconds('1,482,624,018')).utcIso).toBe('2026-12-30T00:00:00Z');
    expect(ok(fromGpsSeconds('1126259462.391')).utcIso).toBe('2015-09-14T09:50:45.391Z');
  });

  it('converts a full week number and seconds of week', () => {
    const r = ok(fromGpsWeek(2451, { sec: 259218, frac: '' }));
    expect(r.utcIso).toBe('2026-12-30T00:00:00Z');
    expect(r.gps).toMatchObject({ week: 2451, week10: 403, era: 2, dowName: 'Wednesday' });
    expect(ok(fromGpsWeek(1862, { sec: 121862, frac: '5' })).utcIso).toBe('2015-09-14T09:50:45.5Z');
  });

  it('rejects seconds of week of 604800 or more', () => {
    expect(problem(fromGpsWeek(2451, { sec: 604799, frac: '' }))).toBe('ok');
    expect(problem(fromGpsWeek(2451, { sec: 604800, frac: '' }))).toBe('sow-range');
    expect(problem(fromGpsWeek(-1, { sec: 0, frac: '' }))).toBe('unreadable');
    expect(problem(fromGpsWeek(2451.5, { sec: 0, frac: '' }))).toBe('unreadable');
  });
});

describe('the ten-bit week number', () => {
  const NOW = 1798588800; // 30 Dec 2026

  it('gives one reading per era, most recent first', () => {
    const c = weekCandidates(377, { sec: 259200, frac: '' }, NOW);
    expect(c.map((x) => [x.era, x.week, x.reading.utcIso, x.current])).toEqual([
      [2, 2425, '2026-06-30T23:59:42Z', true],
      [1, 1401, '2006-11-14T23:59:46Z', false],
      [0, 377, '1987-03-31T23:59:56Z', false],
    ]);
  });

  it('leaves out eras that had not begun at the time given', () => {
    expect(weekCandidates(377, { sec: 0, frac: '' }, 946684800).map((x) => x.era)).toEqual([1, 0]);
    expect(weekCandidates(377, { sec: 0, frac: '' }, 400000000).map((x) => x.era)).toEqual([0]);
  });

  it('applies only below 1024', () => {
    expect(weekCandidates(1024, { sec: 0, frac: '' }, NOW)).toEqual([]);
    expect(weekCandidates(1023, { sec: 0, frac: '' }, NOW)).toHaveLength(3);
  });

  it('places the rollovers on 21 August 1999, 6 April 2019 and 20 November 2038 UTC', () => {
    const r = rollovers(3);
    expect(r.map((x) => [x.week, x.reading.utcIso, x.reading.gps!.iso, x.reading.gps!.seconds])).toEqual([
      [1024, '1999-08-21T23:59:47Z', '1999-08-22T00:00:00', 619315200],
      [2048, '2019-04-06T23:59:42Z', '2019-04-07T00:00:00', 1238630400],
      [3072, '2038-11-20T23:59:42Z', '2038-11-21T00:00:00', 1857945600],
    ]);
    expect(r[2].reading.assumed).toBe(true);
  });
});

describe('TAI', () => {
  it('reads a TAI clock time', () => {
    const r = ok(fromTaiDate('2026-12-30T00:00:37'));
    expect(r.utcIso).toBe('2026-12-30T00:00:00Z');
    expect(ok(fromTaiDate('2026-12-30 00:00:00 TAI')).utcIso).toBe('2026-12-29T23:59:23Z');
    // The C++ draft's example: 2000-01-01 00:00:00 UTC is 2000-01-01 00:00:32 TAI.
    expect(ok(fromTaiDate('2000-01-01T00:00:32')).utcIso).toBe('2000-01-01T00:00:00Z');
  });

  it('reads TAI seconds from 1970 and from 1958', () => {
    expect(ok(fromTaiSeconds('1798588837', 1970)).utcIso).toBe('2026-12-30T00:00:00Z');
    expect(ok(fromTaiSeconds('2177280037', 1958)).utcIso).toBe('2026-12-30T00:00:00Z');
    expect(ok(fromTaiSeconds('1820915481', 1958)).gps!.seconds).toBe(1126259462);
    expect(ok(fromTaiSeconds('441763210', 1958)).utcIso).toBe('1972-01-01T00:00:00Z');
  });

  it('stops where whole-second UTC begins', () => {
    expect(problem(fromTaiDate('1972-01-01T00:00:09'))).toBe('before-1972');
    expect(problem(fromTaiSeconds('0', 1958))).toBe('before-1972');
    expect(problem(fromTaiDate('2026-12-30T00:00:60'))).toBe('unreadable');
  });
});

describe('parsing and formatting', () => {
  it('parses seconds with spaces, commas and fractions', () => {
    expect(parseSeconds('1167264018')).toEqual({ sec: 1167264018, frac: '' });
    expect(parseSeconds(' 1 167 264 018.250 ')).toEqual({ sec: 1167264018, frac: '25' });
    expect(parseSeconds('12.')).toEqual({ sec: 12, frac: '' });
    expect(parseSeconds('-5')).toBeNull();
    expect(parseSeconds('1e9')).toBeNull();
    expect(parseSeconds('')).toBeNull();
  });

  it('parses clock text without a time as midnight', () => {
    expect(parseClock('2026-12-30')).toEqual({ sec: 1798588800, sixty: false, frac: '' });
    expect(parseClock('2026-12-30T01:02:03.250Z')).toEqual({ sec: 1798588800 + 3723, sixty: false, frac: '25' });
    expect(parseClock('30/12/2026')).toBeNull();
  });

  it('refuses values past the year 9999', () => {
    expect(problem(fromGpsSeconds('999999999999999'))).toBe('too-late');
  });

  it('formats for reading', () => {
    expect(grouped(1167264018)).toBe('1,167,264,018');
    expect(grouped(18)).toBe('18');
    expect(sowClock(259218)).toBe('00:00:18');
    expect(sowClock(121862)).toBe('09:51:02');
  });
});
