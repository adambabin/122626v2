/**
 * How near things are to a place: where the nav computer calls the ship
 * "arrived", and how near the pilot has to come for whoever lies in wait
 * there to show themselves.
 */
import type { NavPoint } from '../world/data';
import { JUMP } from './jump';

/** How close the nav computer brings the ship before calling it "arrived", from the middle of the place. */
export function arrivalRadius(point: NavPoint): number {
  switch (point.type) {
    case 'star':
      return point.radius * 2.8;
    case 'planet':
    case 'moon':
      // Close enough that the body fills the view from top to bottom.
      return point.radius * 1.7;
    case 'station':
      return 1000;
    case 'field':
      return point.radius + 700;
    case 'race':
      return 600;
    case 'gate':
      return JUMP.arrive;
    default:
      return Math.max(700, point.radius);
  }
}

/**
 * How far from the middle of a place a mark, a wanted pilot or a great ship
 * will come out to meet the pilot. Never nearer than where the nav computer
 * lets go: flying to the place is always enough to find them, however big
 * the world it is named for.
 * @param reach how far beyond that they will still come
 */
export function lairRange(point: NavPoint, reach: number): number {
  return Math.max(point.radius, arrivalRadius(point)) + Math.max(0, reach);
}
