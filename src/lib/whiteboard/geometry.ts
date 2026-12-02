export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'move';

export function rectFrom(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** Shift with a shape: a square or a circle. */
export function squareTo(a: Point, b: Point): Point {
  const side = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  return { x: a.x + (b.x < a.x ? -side : side), y: a.y + (b.y < a.y ? -side : side) };
}

/** Shift with a line: level, upright or diagonal. */
export function snapTo45(a: Point, b: Point): Point {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / step) * step;
  return { x: a.x + length * Math.cos(angle), y: a.y + length * Math.sin(angle) };
}

/** The ends of an arrow's two barbs. */
export function arrowHead(from: Point, to: Point, width: number): [Point, Point] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const barb = Math.min(length, 10 + width * 3);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const at = (turn: number): Point => ({
    x: to.x - barb * Math.cos(angle + turn),
    y: to.y - barb * Math.sin(angle + turn),
  });
  return [at(Math.PI / 6), at(-Math.PI / 6)];
}

export function clip(r: Rect, w: number, h: number): Rect | null {
  const x = Math.max(0, r.x);
  const y = Math.max(0, r.y);
  const right = Math.min(w, r.x + r.w);
  const bottom = Math.min(h, r.y + r.h);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}

/** The whole pixels that cover the points with some room around them, cut to the picture. */
export function boundsOf(points: Point[], pad: number, w: number, h: number): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  if (x1 < x0) return null;
  const left = Math.floor(x0 - pad);
  const top = Math.floor(y0 - pad);
  return clip({ x: left, y: top, w: Math.ceil(x1 + pad) - left, h: Math.ceil(y1 + pad) - top }, w, h);
}

export function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Which part of a selection is under the pointer: a corner, the inside, or nothing. */
export function handleAt(p: Point, r: Rect, reach: number): Handle | null {
  const near = (x: number, y: number) => Math.abs(p.x - x) <= reach && Math.abs(p.y - y) <= reach;
  // The far corner wins on a tiny selection, so it can always be made bigger.
  if (near(r.x + r.w, r.y + r.h)) return 'se';
  if (near(r.x, r.y)) return 'nw';
  if (near(r.x + r.w, r.y)) return 'ne';
  if (near(r.x, r.y + r.h)) return 'sw';
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h ? 'move' : null;
}

/** Drags one corner to a new place; the opposite corner stays where it is. */
export function resizeTo(r: Rect, handle: Exclude<Handle, 'move'>, to: Point, keepShape: boolean): Rect {
  const west = handle === 'nw' || handle === 'sw';
  const north = handle === 'nw' || handle === 'ne';
  let w = Math.max(1, west ? r.x + r.w - to.x : to.x - r.x);
  let h = Math.max(1, north ? r.y + r.h - to.y : to.y - r.y);
  if (keepShape) {
    const scale = Math.max(w / r.w, h / r.h);
    w = Math.max(1, r.w * scale);
    h = Math.max(1, r.h * scale);
  }
  return { x: west ? r.x + r.w - w : r.x, y: north ? r.y + r.h - h : r.y, w, h };
}
