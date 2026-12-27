/**
 * The wanted board: named pirates with a price on their heads, posted at
 * every station. No contract is needed; find one in the place they haunt
 * and the bounty is paid on the spot. Each one brought down is replaced by
 * a worse one worth more, without end.
 */

export interface WantedDef {
  /** Position in the endless list; also what the save remembers. */
  index: number;
  name: string;
  /** Nav point they are found near: always pirate ground. */
  haunt: string;
  bounty: number;
  /** How hard their wing is, 0–3. */
  tier: number;
  /** What they are wanted for. */
  crime: string;
}

/** How many are posted at once. */
export const BOARD_SIZE = 3;
export const MAX_BOUNTY = 15_000;

// 9 and 10 share no factor, so the first 90 names never repeat.
const TITLES = ['Black', 'Grinning', 'Saint', 'Rust', 'Mother', 'Quiet', 'Baron', 'Twice-Dead', 'Gentle'];
const NAMES = ['Varro', 'Ketch', 'Oduya', 'Marsh', 'Lazar', 'Wren', 'Tolliver', 'Brask', 'Imre', 'Sorrel'];
const HAUNTS = ['shards-a', 'trojans', 'shards-b', 'blackwake'];
const CRIMES = [
  'Raiding water convoys',
  'Ransoming a survey crew',
  'Hijacking a medical courier',
  'Selling stolen reactor cores',
  'Shooting up a mining camp',
  'Ambushing a patrol',
  'Stripping a liner of its lifeboats',
];

export function wantedAt(index: number): WantedDef {
  const i = Math.max(0, Math.floor(index));
  return {
    index: i,
    name: `${TITLES[i % TITLES.length]} ${NAMES[i % NAMES.length]}`,
    haunt: HAUNTS[i % HAUNTS.length]!,
    bounty: Math.min(MAX_BOUNTY, 1500 + 500 * i),
    tier: Math.min(3, Math.floor(i / 2)),
    crime: CRIMES[i % CRIMES.length]!,
  };
}

/** The pirates posted now: the lowest-numbered ones not yet brought down. */
export function wantedBoard(taken: readonly number[], size = BOARD_SIZE): WantedDef[] {
  const down = new Set(taken);
  const board: WantedDef[] = [];
  for (let i = 0; board.length < size; i++) if (!down.has(i)) board.push(wantedAt(i));
  return board;
}

const PREFIX = 'wanted:';

/** The tag a wanted pirate's ship carries, so its destruction can be told from a contract's mark. */
export function wantedTag(index: number): string {
  return `${PREFIX}${index}`;
}

/** The board index in a tag, or −1 when it is not a wanted pirate's. */
export function wantedIndex(tag: string): number {
  if (!tag.startsWith(PREFIX)) return -1;
  const index = Number(tag.slice(PREFIX.length));
  return Number.isInteger(index) && index >= 0 ? index : -1;
}

/** Records a wanted pirate as brought down. Returns the bounty, or 0 if already collected. */
export function collectWanted(taken: number[], index: number): number {
  if (index < 0 || taken.includes(index)) return 0;
  taken.push(index);
  return wantedAt(index).bounty;
}
