import { describe, it, expect } from 'vitest';
import { rectFrom, squareTo, snapTo45, arrowHead, boundsOf, union, clip, handleAt, resizeTo } from './geometry';

describe('rectFrom', () => {
  it('gives the same rectangle whichever corner the drag started from', () => {
    const want = { x: 2, y: 3, w: 8, h: 4 };
    expect(rectFrom({ x: 2, y: 3 }, { x: 10, y: 7 })).toEqual(want);
    expect(rectFrom({ x: 10, y: 7 }, { x: 2, y: 3 })).toEqual(want);
  });
});

describe('squareTo (Shift with a shape)', () => {
  it('makes both sides as long as the longer one', () => {
    expect(squareTo({ x: 0, y: 0 }, { x: 10, y: 4 })).toEqual({ x: 10, y: 10 });
  });

  it('keeps the direction of the drag', () => {
    expect(squareTo({ x: 0, y: 0 }, { x: -3, y: 8 })).toEqual({ x: -8, y: 8 });
  });
});

describe('snapTo45 (Shift with a line)', () => {
  it('snaps a nearly level line to level, keeping its length', () => {
    const p = snapTo45({ x: 0, y: 0 }, { x: 100, y: 8 });
    expect(p.y).toBeCloseTo(0);
    expect(p.x).toBeCloseTo(Math.hypot(100, 8));
  });

  it('snaps to the diagonal', () => {
    const p = snapTo45({ x: 0, y: 0 }, { x: 50, y: -45 });
    expect(p.x).toBeCloseTo(-p.y);
  });
});

describe('arrowHead', () => {
  it('puts two barbs behind the tip, one on each side of the line', () => {
    const [a, b] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 }, 4);
    expect(a.x).toBeLessThan(100);
    expect(b.x).toBeCloseTo(a.x);
    expect(a.y).toBeCloseTo(-b.y);
    expect(a.y).not.toBeCloseTo(0);
  });

  it('grows with the line width', () => {
    const size = (w: number) => Math.abs(arrowHead({ x: 0, y: 0 }, { x: 500, y: 0 }, w)[0].y);
    expect(size(12)).toBeGreaterThan(size(3));
  });

  it('never grows longer than the arrow itself', () => {
    const [a] = arrowHead({ x: 0, y: 0 }, { x: 10, y: 0 }, 30);
    expect(a.x).toBeGreaterThanOrEqual(0);
  });
});

describe('boundsOf', () => {
  it('covers every point plus the padding, in whole pixels', () => {
    expect(boundsOf([{ x: 10.4, y: 20 }, { x: 30, y: 25.2 }], 2, 100, 100)).toEqual({ x: 8, y: 18, w: 24, h: 10 });
  });

  it('stays inside the picture', () => {
    expect(boundsOf([{ x: 1, y: 1 }, { x: 99, y: 99 }], 5, 100, 100)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
  });

  it('is null when everything is off the picture', () => {
    expect(boundsOf([{ x: -50, y: -50 }], 5, 100, 100)).toBeNull();
  });
});

describe('union and clip', () => {
  it('joins two rectangles', () => {
    expect(union({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 5, w: 5, h: 5 })).toEqual({ x: 0, y: 0, w: 25, h: 10 });
  });

  it('cuts a rectangle to the picture, or gives null when none of it is inside', () => {
    expect(clip({ x: -5, y: 90, w: 20, h: 20 }, 100, 100)).toEqual({ x: 0, y: 90, w: 15, h: 10 });
    expect(clip({ x: 200, y: 0, w: 5, h: 5 }, 100, 100)).toBeNull();
  });
});

describe('handleAt', () => {
  const r = { x: 10, y: 10, w: 40, h: 20 };

  it('finds a corner within reach', () => {
    expect(handleAt({ x: 12, y: 9 }, r, 5)).toBe('nw');
    expect(handleAt({ x: 50, y: 10 }, r, 5)).toBe('ne');
    expect(handleAt({ x: 9, y: 31 }, r, 5)).toBe('sw');
    expect(handleAt({ x: 51, y: 29 }, r, 5)).toBe('se');
  });

  it('means move inside, and nothing outside', () => {
    expect(handleAt({ x: 30, y: 20 }, r, 5)).toBe('move');
    expect(handleAt({ x: 100, y: 100 }, r, 5)).toBeNull();
  });
});

describe('resizeTo', () => {
  const r = { x: 10, y: 10, w: 40, h: 20 };

  it('moves the dragged corner and keeps the opposite one still', () => {
    expect(resizeTo(r, 'se', { x: 70, y: 40 }, false)).toEqual({ x: 10, y: 10, w: 60, h: 30 });
    expect(resizeTo(r, 'nw', { x: 0, y: 0 }, false)).toEqual({ x: 0, y: 0, w: 50, h: 30 });
  });

  it('keeps the proportions when asked', () => {
    const out = resizeTo(r, 'se', { x: 90, y: 20 }, true);
    expect(out.w / out.h).toBeCloseTo(2);
    expect([out.x, out.y]).toEqual([10, 10]);
  });

  it('never gets smaller than one pixel or turns inside out', () => {
    expect(resizeTo(r, 'se', { x: -100, y: -100 }, false)).toEqual({ x: 10, y: 10, w: 1, h: 1 });
  });
});
