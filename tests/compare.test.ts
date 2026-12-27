import { describe, expect, it } from 'vitest';
import { STAT_ROWS, statChanges } from '../src/ship/compare';
import { computeStats, DEFAULT_SHIP, MAX_UPGRADE, noUpgrades, PARTS, UPGRADES, type ShipStats } from '../src/ship/parts';

const stock = computeStats(DEFAULT_SHIP, noUpgrades());
const withPart = (id: string): ShipStats => {
  const part = PARTS.find((p) => p.id === id)!;
  return computeStats({ ...DEFAULT_SHIP, [part.slot]: id }, noUpgrades());
};
const find = (changes: ReturnType<typeof statChanges>, label: string) => changes.find((c) => c.label === label);

describe('statChanges', () => {
  it('reports nothing when nothing changes', () => {
    expect(statChanges(stock, stock)).toEqual([]);
    expect(statChanges(stock, computeStats(DEFAULT_SHIP, noUpgrades()))).toEqual([]);
  });

  it('shows gains in green terms and losses in red, with a proper minus sign', () => {
    // The Orbiter nose: tougher hull, a little less agile.
    const changes = statChanges(stock, withPart('shuttle'));
    const hull = find(changes, 'Hull')!;
    const agility = find(changes, 'Agility')!;
    expect(hull.better).toBe(true);
    expect(hull.text).toMatch(/^\+\d/);
    expect(agility.better).toBe(false);
    expect(agility.text).toMatch(/^\u2212\d/);
    expect(agility.text).not.toContain('-');
    // And the same swap read the other way round is the mirror image.
    const back = statChanges(withPart('shuttle'), stock);
    expect(find(back, 'Hull')!.better).toBe(false);
    expect(find(back, 'Agility')!.better).toBe(true);
  });

  it('reports stats that are not on the stat block, as percentages', () => {
    const changes = statChanges(stock, withPart('bubble'));
    expect(find(changes, 'Sensors')!.text).toBe('+60%');
    expect(find(changes, 'Shield')!.better).toBe(true);
    const cruise = statChanges(stock, computeStats(DEFAULT_SHIP, { ...noUpgrades(), cruise: 1 }));
    expect(cruise).toEqual([{ label: 'Cruise', text: '+15%', better: true }]);
  });

  it('agrees with the stat block: the difference shown is the difference between the two figures shown', () => {
    for (const part of PARTS) {
      const to = withPart(part.id);
      for (const change of statChanges(stock, to)) {
        const row = STAT_ROWS.find((r) => r.label === change.label)!;
        if (row.relative) continue;
        const shown = Math.round((row.value(to) - row.value(stock)) * 10) / 10;
        expect(change.text, `${part.id} ${change.label}`).toBe(`${shown > 0 ? '+' : '\u2212'}${Math.abs(shown)}`);
        expect(change.better).toBe(shown > 0);
      }
    }
  });

  it('gives every paid part and every upgrade level something to show', () => {
    for (const part of PARTS) {
      if (part.price === 0 || DEFAULT_SHIP[part.slot] === part.id) continue;
      expect(statChanges(stock, withPart(part.id)).length, part.id).toBeGreaterThan(0);
    }
    for (const upgrade of UPGRADES) {
      for (let level = 0; level < MAX_UPGRADE; level++) {
        const from = computeStats(DEFAULT_SHIP, { ...noUpgrades(), [upgrade.id]: level });
        const to = computeStats(DEFAULT_SHIP, { ...noUpgrades(), [upgrade.id]: level + 1 });
        const changes = statChanges(from, to);
        expect(changes.length, `${upgrade.id} ${level}`).toBeGreaterThan(0);
        // An upgrade never makes anything worse.
        expect(changes.every((c) => c.better), `${upgrade.id} ${level}`).toBe(true);
      }
    }
  });

  it('keeps the stat block to eight figures', () => {
    expect(STAT_ROWS.filter((row) => !row.hidden)).toHaveLength(8);
    expect(new Set(STAT_ROWS.map((row) => row.label)).size).toBe(STAT_ROWS.length);
  });
});
