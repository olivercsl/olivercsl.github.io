import { describe, it, expect } from 'vitest';
import { fitZoom, stepZoom, clampZoom, toBoard, MIN_ZOOM, MAX_ZOOM } from './view';

describe('fitZoom', () => {
  it('shrinks a board until both sides fit', () => {
    expect(fitZoom(800, 600, 1600, 1000)).toBeCloseTo(0.5);
    expect(fitZoom(800, 300, 1600, 1000)).toBeCloseTo(0.3);
  });

  it('never blows a small board up', () => {
    expect(fitZoom(800, 600, 100, 100)).toBe(1);
  });

  it('copes with a view that has no size yet', () => {
    expect(fitZoom(0, 0, 1600, 1000)).toBe(MIN_ZOOM);
  });
});

describe('stepZoom', () => {
  it('moves to the next step in either direction', () => {
    expect(stepZoom(1, 1)).toBe(1.5);
    expect(stepZoom(1, -1)).toBe(0.75);
  });

  it('moves off an in-between zoom to the nearest step in that direction', () => {
    expect(stepZoom(0.68, 1)).toBe(0.75);
    expect(stepZoom(0.68, -1)).toBe(0.67);
  });

  it('stops at the ends', () => {
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
  });
});

describe('clampZoom', () => {
  it('keeps zoom within range', () => {
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(clampZoom(1.2)).toBe(1.2);
  });
});

describe('toBoard', () => {
  it('turns a place on the screen into a place on the board, whatever the zoom', () => {
    const rect = { left: 100, top: 50, width: 800, height: 500 };
    expect(toBoard(100, 50, rect, 1600, 1000)).toEqual({ x: 0, y: 0 });
    expect(toBoard(500, 300, rect, 1600, 1000)).toEqual({ x: 800, y: 500 });
  });
});
