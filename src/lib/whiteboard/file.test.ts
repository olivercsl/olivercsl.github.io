import { describe, it, expect } from 'vitest';
import { FORMATS, fileName, extensionFor, isDrawableImage } from './file';

describe('FORMATS', () => {
  it('offers PNG first, then a see-through PNG, JPG and WebP', () => {
    expect(FORMATS.map((f) => f.id)).toEqual(['png', 'png-clear', 'jpg', 'webp']);
  });

  it('keeps the background clear only in the see-through PNG', () => {
    expect(FORMATS.filter((f) => f.clear).map((f) => f.id)).toEqual(['png-clear']);
  });
});

describe('fileName', () => {
  it('carries the local date and time, so downloads never overwrite each other', () => {
    expect(fileName(new Date(2026, 11, 2, 9, 5, 7), 'png')).toBe('whiteboard-2026-12-02-090507.png');
  });
});

describe('extensionFor', () => {
  it('follows what the browser really saved, not what was asked for', () => {
    expect(extensionFor('image/png')).toBe('png');
    expect(extensionFor('image/jpeg')).toBe('jpg');
    expect(extensionFor('image/webp')).toBe('webp');
  });

  it('falls back to png', () => {
    expect(extensionFor('')).toBe('png');
  });
});

describe('isDrawableImage', () => {
  it('accepts the photo and screenshot formats browsers can draw', () => {
    for (const t of ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/avif']) {
      expect(isDrawableImage(t)).toBe(true);
    }
  });

  it('refuses SVG, which can lock the canvas against downloading, and other files', () => {
    expect(isDrawableImage('image/svg+xml')).toBe(false);
    expect(isDrawableImage('application/pdf')).toBe(false);
    expect(isDrawableImage('')).toBe(false);
  });
});
