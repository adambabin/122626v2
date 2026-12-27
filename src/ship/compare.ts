import type { ShipStats } from './parts';
import { rockBite } from '../systems/mining';

/**
 * What the ship screen shows about a ship, and what would change if a part
 * or upgrade were fitted. One table drives both, so the numbers a pilot sees
 * on the stat block are the same numbers the comparison talks about.
 */

export interface StatRow {
  label: string;
  /** The figure shown for this stat. */
  value(stats: ShipStats): number;
  /** Shown as a percentage change rather than a difference (stats with no natural unit). */
  relative?: boolean;
  /** Left off the stat block, but still reported when a part changes it. */
  hidden?: boolean;
}

export const STAT_ROWS: readonly StatRow[] = [
  { label: 'Top speed', value: (s) => Math.round(s.maxSpeed) },
  { label: 'Thrust', value: (s) => Math.round(s.accel) },
  { label: 'Agility', value: (s) => Math.round(s.pitchRate * 80) },
  { label: 'Firepower', value: (s) => Math.round(s.laserDamage * 10) / 10 },
  { label: 'Shield', value: (s) => Math.round(s.shield) },
  { label: 'Hull', value: (s) => Math.round(s.hull) },
  { label: 'Power', value: (s) => Math.round(s.energy) },
  { label: 'Cargo', value: (s) => s.cargo },
  { label: 'Cruise', value: (s) => s.cruiseSpeed, relative: true, hidden: true },
  { label: 'Sensors', value: (s) => s.scan, relative: true, hidden: true },
  { label: 'Rock cutting', value: (s) => rockBite(s.cutters), relative: true, hidden: true },
];

export interface StatChange {
  label: string;
  /** Ready to show: "+12", "−3.5", "+60%". */
  text: string;
  /** Every stat here is one where more is better. */
  better: boolean;
}

const MINUS = '\u2212';

function signed(value: number, suffix = ''): string {
  const magnitude = Math.abs(Math.round(value * 10) / 10);
  return `${value > 0 ? '+' : MINUS}${magnitude}${suffix}`;
}

/** The stats that differ between two builds, in stat-block order. Empty when nothing a pilot would notice changes. */
export function statChanges(from: ShipStats, to: ShipStats): StatChange[] {
  const changes: StatChange[] = [];
  for (const row of STAT_ROWS) {
    const before = row.value(from);
    const after = row.value(to);
    if (row.relative) {
      const percent = before > 0 ? Math.round((after / before - 1) * 100) : 0;
      if (percent !== 0) changes.push({ label: row.label, text: signed(percent, '%'), better: percent > 0 });
    } else {
      const delta = Math.round((after - before) * 10) / 10;
      if (delta !== 0) changes.push({ label: row.label, text: signed(delta), better: delta > 0 });
    }
  }
  return changes;
}
