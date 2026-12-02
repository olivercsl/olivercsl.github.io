import { describe, it, expect } from 'vitest';
import { changedTiles } from './tiles';

/** Two blank w by h pictures, the second with one pixel changed at each place. */
function pair(w: number, h: number, places: [number, number][]) {
  const before = new Uint8ClampedArray(w * h * 4);
  const after = before.slice();
  for (const [x, y] of places) after[(y * w + x) * 4 + 3] = 255;
  return { before, after };
}

describe('changedTiles', () => {
  it('finds nothing when nothing changed', () => {
    const { before, after } = pair(10, 10, []);
    expect(changedTiles(before, after, 10, 10, 4)).toEqual([]);
  });

  it('gives only the squares that changed', () => {
    const { before, after } = pair(12, 12, [[1, 1], [9, 5]]);
    expect(changedTiles(before, after, 12, 12, 4)).toEqual([
      { x: 0, y: 0, w: 4, h: 4 },
      { x: 8, y: 4, w: 4, h: 4 },
    ]);
  });

  it('cuts the squares at the right and bottom edges to the picture', () => {
    const { before, after } = pair(10, 6, [[9, 5]]);
    expect(changedTiles(before, after, 10, 6, 4)).toEqual([{ x: 8, y: 4, w: 2, h: 2 }]);
  });

  it('keeps a long diagonal line far smaller than the box around it', () => {
    const line = Array.from({ length: 1000 }, (_, i): [number, number] => [i, i]);
    const { before, after } = pair(1000, 1000, line);
    const pixels = changedTiles(before, after, 1000, 1000, 64).reduce((n, t) => n + t.w * t.h, 0);
    expect(pixels).toBeLessThan(1000 * 1000 * 0.1);
  });
});
