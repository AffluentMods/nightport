// Why a connection's check failed, in Nightport's own words (never the service's reply, which can repeat the key).
// The check keeps the words; setup reads them back to say which of two very different things to do.

export const KEY_REFUSED = 'the key was refused';
export const NOT_REACHED = "couldn't reach it";
export const NO_ANSWER = 'no answer within 15 seconds';

export type CheckProblem = 'key' | 'unreachable' | 'slow' | 'other';

/** The key was turned down, the service can't be reached, it is there and says nothing, or something else the words themselves say. */
export function checkProblem(detail: string): CheckProblem {
  if (detail === KEY_REFUSED) return 'key';
  if (detail === NO_ANSWER) return 'slow';
  return detail === NOT_REACHED || detail.startsWith("Couldn't find ") ? 'unreachable' : 'other';
}
