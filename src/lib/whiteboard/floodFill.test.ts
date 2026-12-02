import { describe, it, expect } from 'vitest';
import { floodFill } from './floodFill';

const WHITE = { r: 255, g: 255, b: 255 };
const RED = { r: 255, g: 0, b: 0 };

/** '.' empty, '#' opaque black, 'w' opaque white, 'h' half-transparent black. */
function grid(rows: string[]) {
  const w = rows[0]!.length;
  const h = rows.length;
  const px = new Uint8ClampedArray(w * h * 4);
  rows.forEach((row, y) =>
    [...row].forEach((c, x) => {
      const i = (y * w + x) * 4;
      if (c === '#') px.set([0, 0, 0, 255], i);
      if (c === 'w') px.set([255, 255, 255, 255], i);
      if (c === 'h') px.set([0, 0, 0, 128], i);
    }),
  );
  const at = (x: number, y: number) => [...px.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];
  return { px, w, h, at };
}

describe('floodFill', () => {
  it('fills an enclosed area and stops at the line around it', () => {
    const g = grid(['.....', '.###.', '.#.#.', '.###.', '.....']);
    floodFill(g.px, g.w, g.h, 2, 2, RED, WHITE);
    expect(g.at(2, 2)).toEqual([255, 0, 0, 255]);
    expect(g.at(1, 1)).toEqual([0, 0, 0, 255]);
    expect(g.at(0, 0)).toEqual([0, 0, 0, 0]);
  });

  it('fills everything outside the line when started outside', () => {
    const g = grid(['.....', '.###.', '.#.#.', '.###.', '.....']);
    floodFill(g.px, g.w, g.h, 0, 0, RED, WHITE);
    expect(g.at(4, 4)).toEqual([255, 0, 0, 255]);
    expect(g.at(2, 2)).toEqual([0, 0, 0, 0]);
  });

  it('does not leak through diagonal gaps', () => {
    const g = grid(['.#.', '#..', '...']);
    floodFill(g.px, g.w, g.h, 0, 0, RED, WHITE);
    expect(g.at(0, 0)).toEqual([255, 0, 0, 255]);
    expect(g.at(1, 1)).toEqual([0, 0, 0, 0]);
  });

  it('treats empty board and painted board colour as the same area, because they look the same', () => {
    const g = grid(['..ww', '..ww']);
    floodFill(g.px, g.w, g.h, 0, 0, RED, WHITE);
    expect(g.at(3, 1)).toEqual([255, 0, 0, 255]);
  });

  it('puts the colour underneath the soft edge of a line, so no pale ring is left', () => {
    const g = grid(['..h#']);
    floodFill(g.px, g.w, g.h, 0, 0, RED, WHITE);
    expect(g.at(2, 0)).toEqual([127, 0, 0, 255]);
    expect(g.at(3, 0)).toEqual([0, 0, 0, 255]);
  });

  it('reports the rectangle it changed, soft edge included', () => {
    const g = grid(['#####', '#..h#', '#####']);
    expect(floodFill(g.px, g.w, g.h, 1, 1, RED, WHITE)).toEqual({ x: 1, y: 1, w: 3, h: 1 });
  });

  it('changes nothing when the area already has that colour', () => {
    const g = grid(['ww']);
    expect(floodFill(g.px, g.w, g.h, 0, 0, WHITE, WHITE)).toBeNull();
  });

  it('paints an empty area in the board colour, so it stays white on a transparent export', () => {
    const g = grid(['..']);
    expect(floodFill(g.px, g.w, g.h, 0, 0, WHITE, WHITE)).toEqual({ x: 0, y: 0, w: 2, h: 1 });
    expect(g.at(1, 0)).toEqual([255, 255, 255, 255]);
  });

  it('ignores a start point outside the picture', () => {
    const g = grid(['..']);
    expect(floodFill(g.px, g.w, g.h, 5, 0, RED, WHITE)).toBeNull();
    expect(floodFill(g.px, g.w, g.h, -1, 0, RED, WHITE)).toBeNull();
  });
});
