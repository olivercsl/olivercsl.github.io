import type { Rect } from './geometry';

/**
 * The squares of a picture that differ between two versions (RGBA, w by h).
 * Undo keeps these instead of the whole board: a line from corner to corner
 * changes a few dozen squares, not the million pixels in the box around it.
 */
export function changedTiles(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, size: number): Rect[] {
  const a = new Uint32Array(before.buffer, before.byteOffset, w * h);
  const b = new Uint32Array(after.buffer, after.byteOffset, w * h);
  const tiles: Rect[] = [];
  for (let y = 0; y < h; y += size) {
    for (let x = 0; x < w; x += size) {
      const tw = Math.min(size, w - x);
      const th = Math.min(size, h - y);
      let same = true;
      for (let row = y; same && row < y + th; row++) {
        for (let p = row * w + x, end = p + tw; p < end; p++) {
          if (a[p] !== b[p]) {
            same = false;
            break;
          }
        }
      }
      if (!same) tiles.push({ x, y, w: tw, h: th });
    }
  }
  return tiles;
}
