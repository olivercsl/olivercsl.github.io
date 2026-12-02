export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Rgba extends Rgb {
  a: number;
}

/** "#0071e3", "0071e3" or the short "#07e". Null for anything else. */
export function parseHex(text: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  const n = parseInt(hex, 16);
  return { r: n >> 16, g: (n >> 8) & 255, b: n & 255 };
}

export function toHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** What you see when a drawn pixel sits on the board. */
export function over(px: Rgba, board: Rgb): Rgb {
  const mix = (top: number, under: number) => Math.round((top * px.a + under * (255 - px.a)) / 255);
  return { r: mix(px.r, board.r), g: mix(px.g, board.g), b: mix(px.b, board.b) };
}

export const PALETTE: { name: string; hex: string }[] = [
  { name: 'Black', hex: '#000000' },
  { name: 'Dark grey', hex: '#555555' },
  { name: 'Grey', hex: '#a3a3a3' },
  { name: 'White', hex: '#ffffff' },
  { name: 'Dark red', hex: '#8b1a1a' },
  { name: 'Red', hex: '#e02424' },
  { name: 'Orange', hex: '#f97316' },
  { name: 'Yellow', hex: '#facc15' },
  { name: 'Light yellow', hex: '#fef3a0' },
  { name: 'Light green', hex: '#86d993' },
  { name: 'Green', hex: '#16a34a' },
  { name: 'Dark green', hex: '#14532d' },
  { name: 'Turquoise', hex: '#0d9488' },
  { name: 'Light blue', hex: '#7dd3fc' },
  { name: 'Blue', hex: '#2563eb' },
  { name: 'Navy', hex: '#1e3a8a' },
  { name: 'Purple', hex: '#7c3aed' },
  { name: 'Lavender', hex: '#c4b5fd' },
  { name: 'Pink', hex: '#ec4899' },
  { name: 'Rose', hex: '#fbb6ce' },
  { name: 'Brown', hex: '#7c4a1e' },
];
