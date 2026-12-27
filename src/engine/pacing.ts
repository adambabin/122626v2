/**
 * Frame pacing. The browser calls the game once per screen refresh; the
 * battery saver lets some of those go by. Kept apart from the game loop so
 * the arithmetic can be tested against 30, 60, 90 and 120 Hz screens.
 */

export const SAVER_FPS = 30;

/**
 * Least time between drawn frames, in ms, for a target rate. It is a shade
 * under the exact interval, so a refresh that arrives a millisecond early
 * is not skipped and a whole extra refresh waited for.
 */
export function frameGap(fps: number): number {
  return fps > 0 ? 1000 / fps - 4 : 0;
}

/** Should this refresh be drawn? `gap` 0 draws every one. */
export function frameDue(now: number, last: number, gap: number): boolean {
  return gap <= 0 || now - last >= gap;
}
