import type { Point } from './geometry';

const STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 6, 8];
export const MIN_ZOOM = STEPS[0]!;
export const MAX_ZOOM = STEPS[STEPS.length - 1]!;

export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** The zoom at which the whole board shows. Small boards stay at their real size. */
export function fitZoom(viewW: number, viewH: number, boardW: number, boardH: number): number {
  return clampZoom(Math.min(1, viewW / boardW, viewH / boardH));
}

export function stepZoom(z: number, direction: 1 | -1): number {
  const eps = 1e-6;
  if (direction > 0) return STEPS.find((s) => s > z + eps) ?? MAX_ZOOM;
  return [...STEPS].reverse().find((s) => s < z - eps) ?? MIN_ZOOM;
}

/** A place on the screen as a place on the board. */
export function toBoard(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  boardW: number,
  boardH: number,
): Point {
  return {
    x: ((clientX - rect.left) / rect.width) * boardW,
    y: ((clientY - rect.top) / rect.height) * boardH,
  };
}
