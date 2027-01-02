// A yes or no that only arrives after the first paint, kept on this computer from the last time, so the
// window is drawn the right way from the start instead of moving when the answer comes. It is only a first
// guess: what Nightport says replaces it.

export function keptAnswer(key: `nightport:${string}`): boolean | null {
  try {
    const kept = localStorage.getItem(key);
    return kept === 'yes' ? true : kept === 'no' ? false : null;
  } catch {
    return null;
  }
}

export function keepAnswer(key: `nightport:${string}`, answer: boolean): void {
  try {
    localStorage.setItem(key, answer ? 'yes' : 'no');
  } catch {
    // Without storage the next start guesses again.
  }
}
