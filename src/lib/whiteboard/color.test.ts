import { describe, it, expect } from 'vitest';
import { parseHex, toHex, over, PALETTE } from './color';

describe('parseHex', () => {
  it('reads six digits with or without the hash', () => {
    expect(parseHex('#0071e3')).toEqual({ r: 0, g: 113, b: 227 });
    expect(parseHex('0071E3')).toEqual({ r: 0, g: 113, b: 227 });
  });

  it('reads the three-digit short form', () => {
    expect(parseHex('#f0a')).toEqual({ r: 255, g: 0, b: 170 });
  });

  it('rejects anything else', () => {
    expect(parseHex('#12345')).toBeNull();
    expect(parseHex('red')).toBeNull();
    expect(parseHex('')).toBeNull();
  });
});

describe('toHex', () => {
  it('pads each channel to two digits', () => {
    expect(toHex({ r: 0, g: 10, b: 255 })).toBe('#000aff');
  });
});

describe('over', () => {
  const white = { r: 255, g: 255, b: 255 };

  it('shows the board through an empty pixel', () => {
    expect(over({ r: 0, g: 0, b: 0, a: 0 }, white)).toEqual(white);
  });

  it('hides the board behind an opaque pixel', () => {
    expect(over({ r: 10, g: 20, b: 30, a: 255 }, white)).toEqual({ r: 10, g: 20, b: 30 });
  });

  it('mixes a half-transparent pixel with the board', () => {
    expect(over({ r: 0, g: 0, b: 0, a: 128 }, white)).toEqual({ r: 127, g: 127, b: 127 });
  });
});

describe('PALETTE', () => {
  it('holds distinct, valid colours, starting with black and including white', () => {
    expect(PALETTE.every((c) => parseHex(c.hex) !== null)).toBe(true);
    expect(new Set(PALETTE.map((c) => c.hex)).size).toBe(PALETTE.length);
    expect(PALETTE[0]!.hex).toBe('#000000');
    expect(PALETTE.some((c) => c.hex === '#ffffff')).toBe(true);
  });

  it('names every colour, for screen readers', () => {
    expect(PALETTE.length).toBeGreaterThanOrEqual(16);
    expect(PALETTE.every((c) => c.name.length > 2)).toBe(true);
    expect(new Set(PALETTE.map((c) => c.name)).size).toBe(PALETTE.length);
  });
});
