import { describe, it, expect } from 'vitest';
import { checkSize, shrinkToLimit, defaultSize, MAX_SIDE, MAX_AREA, SIZE_PRESETS } from './size';

describe('checkSize', () => {
  it('accepts a normal size, rounding to whole pixels', () => {
    expect(checkSize(1600, 999.6)).toEqual({ ok: true, w: 1600, h: 1000 });
  });

  it('refuses zero, negative and missing sizes', () => {
    expect(checkSize(0, 100).ok).toBe(false);
    expect(checkSize(100, -1).ok).toBe(false);
    expect(checkSize(Number.NaN, 100).ok).toBe(false);
  });

  it('refuses a side that is too long and says the limit', () => {
    const r = checkSize(MAX_SIDE + 1, 100);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(String(MAX_SIDE));
  });

  it('refuses too many pixels overall, even when each side is allowed', () => {
    expect(checkSize(MAX_SIDE, MAX_SIDE).ok).toBe(MAX_SIDE * MAX_SIDE <= MAX_AREA);
    expect(checkSize(MAX_SIDE, Math.floor(MAX_AREA / MAX_SIDE) + 1).ok).toBe(false);
  });

  it('accepts every preset', () => {
    for (const p of SIZE_PRESETS) expect(checkSize(p.w, p.h).ok).toBe(true);
  });
});

describe('shrinkToLimit', () => {
  it('leaves a picture that fits alone', () => {
    expect(shrinkToLimit(800, 600)).toEqual({ w: 800, h: 600 });
  });

  it('shrinks a huge photo to the limits and keeps its shape', () => {
    const { w, h } = shrinkToLimit(12000, 8000);
    expect(Math.max(w, h)).toBeLessThanOrEqual(MAX_SIDE);
    expect(w * h).toBeLessThanOrEqual(MAX_AREA);
    expect(w / h).toBeCloseTo(1.5, 2);
  });

  it('never shrinks a very thin picture to nothing', () => {
    expect(shrinkToLimit(100000, 3).h).toBeGreaterThanOrEqual(1);
  });
});

describe('defaultSize', () => {
  it('has the shape of the space it opens in, so no room is wasted around it', () => {
    expect(defaultSize(1150, 516)).toEqual({ w: 1600, h: 700 });
    expect(defaultSize(1150, 719)).toEqual({ w: 1600, h: 1000 });
  });

  it('has fewer pixels across on a phone, so lines look as thick as expected', () => {
    expect(defaultSize(341, 406)).toEqual({ w: 900, h: 1100 });
  });

  it('is never a thin strip', () => {
    expect(defaultSize(1150, 100).h).toBe(600);
    expect(defaultSize(341, 2000).h).toBe(1600);
  });

  it('copes with a space that has no size yet', () => {
    expect(defaultSize(0, 0)).toEqual({ w: 900, h: 600 });
  });
});
