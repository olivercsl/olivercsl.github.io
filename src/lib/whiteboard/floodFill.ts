import { over, type Rgb } from './color';
import type { Rect } from './geometry';

/**
 * How far two colours may differ, per channel, and still count as one area.
 * Enough to swallow the faintest pixels at the soft edge of a line.
 */
const TOLERANCE = 40;

/**
 * Paint bucket. Changes `px` (RGBA, w by h) in place and returns the rectangle
 * that changed, or null if nothing did.
 *
 * Two things a plain flood fill gets wrong on a see-through drawing layer:
 * areas are compared by what they look like on the board, so an erased patch
 * and one painted in the board's colour count as the same; and the colour goes
 * underneath the soft, half-transparent edge of a line, which would otherwise
 * stay as a pale ring between the line and the fill.
 */
export function floodFill(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  startX: number,
  startY: number,
  color: Rgb,
  board: Rgb,
): Rect | null {
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return null;

  // What a pixel looks like on the board, one channel at a time: this runs for
  // every pixel several times over, so it makes no objects.
  const channel = (i: number, under: number, a: number) => (a === 255 ? px[i]! : a === 0 ? under : Math.round((px[i]! * a + under * (255 - a)) / 255));
  const start = (sy * w + sx) * 4;
  const startA = px[start + 3]!;
  const tr = channel(start, board.r, startA);
  const tg = channel(start + 1, board.g, startA);
  const tb = channel(start + 2, board.b, startA);
  const matches = (p: number) => {
    const i = p * 4;
    const a = px[i + 3]!;
    return (
      Math.abs(channel(i, board.r, a) - tr) <= TOLERANCE &&
      Math.abs(channel(i + 1, board.g, a) - tg) <= TOLERANCE &&
      Math.abs(channel(i + 2, board.b, a) - tb) <= TOLERANCE
    );
  };

  // Scanline fill: take a whole run of matching pixels at a time, then look at the rows above and below it.
  const inside = new Uint8Array(w * h);
  const stack = [sy * w + sx];
  while (stack.length) {
    const p = stack.pop()!;
    if (inside[p] || !matches(p)) continue;
    const row = Math.floor(p / w) * w;
    let left = p;
    while (left > row && !inside[left - 1] && matches(left - 1)) left--;
    let right = p;
    while (right < row + w - 1 && !inside[right + 1] && matches(right + 1)) right++;
    for (let q = left; q <= right; q++) {
      inside[q] = 1;
      if (q >= w && !inside[q - w]) stack.push(q - w);
      if (q < w * (h - 1) && !inside[q + w]) stack.push(q + w);
    }
  }

  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  const touch = (p: number) => {
    const x = p % w;
    const y = (p - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  };
  const paint = (p: number, c: Rgb) => {
    const i = p * 4;
    if (px[i] === c.r && px[i + 1] === c.g && px[i + 2] === c.b && px[i + 3] === 255) return;
    px[i] = c.r;
    px[i + 1] = c.g;
    px[i + 2] = c.b;
    px[i + 3] = 255;
    touch(p);
  };

  // Soft edges first, while the area's own pixels still say where it is.
  for (let p = 0; p < w * h; p++) {
    if (inside[p]) continue;
    const i = p * 4;
    const a = px[i + 3]!;
    if (a === 0 || a === 255) continue;
    const x = p % w;
    const beside =
      (x > 0 && inside[p - 1]) || (x < w - 1 && inside[p + 1]) || (p >= w && inside[p - w]) || (p < w * (h - 1) && inside[p + w]);
    if (beside) paint(p, over({ r: px[i]!, g: px[i + 1]!, b: px[i + 2]!, a }, color));
  }
  for (let p = 0; p < w * h; p++) if (inside[p]) paint(p, color);

  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
