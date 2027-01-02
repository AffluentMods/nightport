// How long the saved copies for undo are kept and how much room they may take, as I chose it in Settings, Storage and
// backup. For all folders together.

/** The setting. */
export const UNDO_KEEP = 'undoKeep';

export interface UndoKeep {
  days: number;
  gb: number;
}

export const UNDO_KEEP_DEFAULT: UndoKeep = { days: 30, gb: 5 };
export const UNDO_DAYS = [7, 30, 90, 365];
export const UNDO_GB = [1, 2, 5, 10, 20, 50];

const GB = 1024 ** 3;
const whole = (v: unknown, most: number, otherwise: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= most ? v : otherwise;

/** What is in the setting, or what Nightport starts with for anything that isn't a limit. */
export function undoKeep(saved: unknown): UndoKeep {
  const s = (saved ?? {}) as Partial<UndoKeep>;
  return { days: whole(s.days, 3650, UNDO_KEEP_DEFAULT.days), gb: whole(s.gb, 1000, UNDO_KEEP_DEFAULT.gb) };
}

export const undoCap = (keep: UndoKeep): number => keep.gb * GB;
