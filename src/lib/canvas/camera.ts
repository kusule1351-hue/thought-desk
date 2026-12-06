/**
 * The board's camera: screen = world × z + (x, y). Zoom runs from 10% to
 * 400%; buttons and keys step through STEPS, the wheel and pinch zoom
 * continuously around the pointer (z ← z·exp(−deltaY·0.0022)).
 */
import type { Point, Rect } from './model';

export interface Camera {
  x: number;
  y: number;
  z: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** The next step up (dir 1) or down (-1) from a zoom. */
export function step(z: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((s) => s > z + 0.001) ?? MAX_ZOOM;
  return [...STEPS].reverse().find((s) => s < z - 0.001) ?? MIN_ZOOM;
}

export function toWorld(c: Camera, p: Point): Point {
  return { x: (p.x - c.x) / c.z, y: (p.y - c.y) / c.z };
}

export function toScreen(c: Camera, p: Point): Point {
  return { x: p.x * c.z + c.x, y: p.y * c.z + c.y };
}

/** The camera at zoom `z` that keeps the world point under screen point `at` where it is. */
export function zoomAround(c: Camera, z: number, at: Point): Camera {
  const nz = clampZoom(z);
  const w = toWorld(c, at);
  return { x: at.x - w.x * nz, y: at.y - w.y * nz, z: nz };
}

/** The camera that shows `r` whole in a `width`×`height` view, with `pad` px around, never above `max` zoom. */
export function fit(r: Rect, width: number, height: number, pad = 64, max = 1): Camera {
  const z = clampZoom(Math.min(max, (width - pad * 2) / Math.max(1, r.width), (height - pad * 2) / Math.max(1, r.height)));
  return { x: width / 2 - (r.x + r.width / 2) * z, y: height / 2 - (r.y + r.height / 2) * z, z };
}

/** The world rectangle a view shows. */
export function viewRect(c: Camera, width: number, height: number): Rect {
  return { x: -c.x / c.z, y: -c.y / c.z, width: width / c.z, height: height / c.z };
}

/**
 * The dots: screen spacing `a` kept in [24, 48) by doubling or halving, and
 * a finer layer at a/2 whose strength is (a − 24) / 24, so the levels hand
 * over without a pop. All of it fades out between 25% and 10% zoom.
 */
export function dots(c: Camera): { a: number; fine: number; alpha: number; x: number; y: number } {
  let a = 24 * c.z;
  while (a < 24) a *= 2;
  while (a >= 48) a /= 2;
  const alpha = Math.max(0, Math.min(1, (c.z - 0.1) / 0.15));
  return { a, fine: (a - 24) / 24, alpha, x: c.x, y: c.y };
}

/** Eases a camera from one place to another (fit, zoom buttons): 320ms, --ease-out's curve. */
export function easeOut(t: number): number {
  // cubic-bezier(0.16, 1, 0.3, 1) is close to an exponential ease-out.
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}
