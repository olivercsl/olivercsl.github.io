/**
 * Board limits. Safari on iPhone and iPad refuses a canvas above 8192 x 8192
 * pixels (WebKit CanvasBase.cpp, maxCanvasArea); these stay far below that so
 * undo has memory left to work with on a phone.
 */
export const MAX_SIDE = 4096;
export const MAX_AREA = 16_000_000;

export const SIZE_PRESETS: { label: string; w: number; h: number }[] = [
  { label: 'Board, wide', w: 1600, h: 1000 },
  { label: 'Full HD', w: 1920, h: 1080 },
  { label: 'Square', w: 1200, h: 1200 },
  { label: 'Tall, for phones', w: 900, h: 1200 },
];

export type SizeCheck = { ok: true; w: number; h: number } | { ok: false; message: string };

export function checkSize(width: number, height: number): SizeCheck {
  const w = Math.round(width);
  const h = Math.round(height);
  if (!(w >= 1 && h >= 1)) return { ok: false, message: 'Enter a width and a height of at least 1 pixel.' };
  if (w > MAX_SIDE || h > MAX_SIDE) return { ok: false, message: `Each side can be up to ${MAX_SIDE} pixels.` };
  if (w * h > MAX_AREA) {
    return { ok: false, message: `That is too many pixels in total. Try ${w} by ${Math.floor(MAX_AREA / w)} or smaller.` };
  }
  return { ok: true, w, h };
}

/** The biggest size within the limits that keeps a picture's shape. */
export function shrinkToLimit(w: number, h: number): { w: number; h: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
  return { w: Math.max(1, Math.floor(w * scale)), h: Math.max(1, Math.floor(h * scale)) };
}

/** The board a visitor starts with: the shape of the space it opens in, to the nearest 100 pixels. */
export function defaultSize(viewWidth: number, viewHeight: number): { w: number; h: number } {
  const w = viewWidth < 640 ? 900 : 1600;
  const h = viewWidth > 0 ? Math.round((w * viewHeight) / viewWidth / 100) * 100 : 0;
  return { w, h: Math.min(1600, Math.max(600, h)) };
}
