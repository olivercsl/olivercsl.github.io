export type FormatId = 'png' | 'png-clear' | 'jpg' | 'webp';

export const FORMATS: { id: FormatId; label: string; mime: string; clear: boolean; quality?: number }[] = [
  { id: 'png', label: 'PNG', mime: 'image/png', clear: false },
  { id: 'png-clear', label: 'PNG, clear background', mime: 'image/png', clear: true },
  { id: 'jpg', label: 'JPG', mime: 'image/jpeg', clear: false, quality: 0.92 },
  { id: 'webp', label: 'WebP', mime: 'image/webp', clear: false, quality: 0.92 },
];

const pad = (n: number) => String(n).padStart(2, '0');

export function fileName(d: Date, ext: string): string {
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `whiteboard-${date}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
}

/**
 * The extension for what the browser actually saved. A browser that can't
 * write the format asked for saves a PNG instead.
 */
export function extensionFor(mime: string): string {
  return mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
}

const DRAWABLE = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/avif']);

/** SVG is left out: one that embeds HTML can lock the canvas, and then nothing can be downloaded. */
export function isDrawableImage(type: string): boolean {
  return DRAWABLE.has(type);
}

export const ACCEPT = [...DRAWABLE].join(',');
