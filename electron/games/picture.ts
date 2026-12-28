// Whether a picture shows anything at all. No Electron imports: the caller hands in the pixels.

/** Differences smaller than this are a compressed picture's noise. */
const NOISE = 4;

/** All of it one color, as when a game runs without graphics. `pixels`: four bytes each. */
export function oneColor(pixels: Uint8Array): boolean {
  for (let channel = 0; channel < 3; channel++) {
    let low = 255;
    let high = 0;
    for (let i = channel; i < pixels.length; i += 4) {
      low = Math.min(low, pixels[i]!);
      high = Math.max(high, pixels[i]!);
    }
    if (high - low > NOISE) return false;
  }
  return true;
}
