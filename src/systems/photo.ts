/**
 * Photo mode: the numbers behind swinging a camera round a frozen scene.
 * Kept apart from the screen and the renderer so the limits can be tested.
 */

/** Camera distance as a multiple of the usual orbit: below 1 is closer. */
export const DISTANCE_MIN = 0.5;
export const DISTANCE_MAX = 14;
/** One press of a zoom button. */
export const ZOOM_STEP = 1.3;
/** How far the camera may tip above or below the ship, in radians. */
export const PITCH_LIMIT = 1.35;

const YAW_PER_PIXEL = 0.008;
const PITCH_PER_PIXEL = 0.006;

export function clampDistance(distance: number): number {
  if (!(distance > 0)) return 1; // also NaN
  return Math.min(DISTANCE_MAX, Math.max(DISTANCE_MIN, distance));
}

/** @param direction +1 moves in, −1 moves out */
export function stepDistance(distance: number, direction: 1 | -1): number {
  return clampDistance(direction > 0 ? distance / ZOOM_STEP : distance * ZOOM_STEP);
}

/**
 * Two fingers moving apart bring the camera in, as they would enlarge a
 * picture. `before` and `after` are the gaps between the fingers in pixels.
 */
export function pinchDistance(distance: number, before: number, after: number): number {
  if (!(before > 1) || !(after > 1)) return clampDistance(distance);
  return clampDistance((distance * before) / after);
}

export interface Orbit {
  yaw: number;
  pitch: number;
}

/** A one-finger drag swings the camera round the ship. */
export function dragOrbit(orbit: Orbit, dx: number, dy: number, limit = PITCH_LIMIT): Orbit {
  orbit.yaw -= dx * YAW_PER_PIXEL;
  orbit.pitch = Math.min(limit, Math.max(-limit, orbit.pitch + dy * PITCH_PER_PIXEL));
  return orbit;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** A file name that sorts by when the picture was taken. */
export function photoName(when: Date): string {
  const day = `${when.getFullYear()}${two(when.getMonth() + 1)}${two(when.getDate())}`;
  const time = `${two(when.getHours())}${two(when.getMinutes())}${two(when.getSeconds())}`;
  return `vg18-${day}-${time}.jpg`;
}
