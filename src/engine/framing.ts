/**
 * How the picture is framed on screens of different shapes.
 *
 * The game was drawn for a phone on its side. Held upright the screen is tall
 * and narrow, and two things change: the view is opened up, so the pilot still
 * sees a useful width of space, and the middle of the view moves up the
 * screen, so the ship sits clear of the thumb that is flying it.
 */

/** The most the view is opened up on a tall screen (as a factor on the tangent of the half angle). */
const MAX_WIDEN = 1.9;
/** The furthest the middle of the view moves up a tall screen, as a share of its height. */
const MAX_LIFT = 0.14;

/** A screen taller than it is wide is flown with one thumb. */
export function isTall(width: number, height: number): boolean {
  return height > width;
}

/**
 * The vertical field of view to draw with, given the one the scene asks for
 * (which is chosen for a wide screen) and the screen's width over its height.
 * A wide screen gets what was asked. A tall one gets more, but not so much
 * more that the edges stretch: an upright phone ends at about 96 degrees
 * where the scene asks for 62.
 */
export function fovForScreen(fov: number, aspect: number): number {
  if (!(aspect < 1)) return fov;
  const widen = Math.min(MAX_WIDEN, Math.pow(1 / Math.max(aspect, 0.2), 0.8));
  const half = (fov * Math.PI) / 360;
  return (Math.atan(Math.tan(half) * widen) * 360) / Math.PI;
}

/**
 * How far above the middle of the screen the middle of the view sits, as a
 * share of the screen's height: none on a wide screen, growing as the screen
 * gets taller, up to MAX_LIFT on a phone.
 */
export function liftForScreen(aspect: number): number {
  if (!(aspect < 1)) return 0;
  return Math.min(MAX_LIFT, (1 - aspect) * 0.27);
}

/**
 * Where the middle of the view falls on the screen, from the top, as a share
 * of its height. Anything drawn "dead ahead" by the page (not by the camera)
 * belongs here and not at one half.
 */
export function viewCentre(lift: number): number {
  return 0.5 - lift;
}

/** Where the thumb's part of a tall screen begins, from the top, as a share of its height. The styles use the same figure (--zone). */
export const THUMB_ZONE = 0.54;

/** How far down the screen the flight display may put things: all of a wide screen, the part above the thumb on a tall one. */
export function displayFloor(width: number, height: number): number {
  return isTall(width, height) ? height * THUMB_ZONE : height;
}
