// Small helpers of the checks in this folder.
export const range = (n) => Array.from({ length: n }, (_, i) => i);

/** What a function gets when a value is missing. None of these may let something through. */
export const bad = [undefined, null, NaN];

/** A seeded random source, so that a failure can be repeated. */
export function chance(seed) {
  let s = seed >>> 0;
  return (below) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 8) % below;
  };
}
