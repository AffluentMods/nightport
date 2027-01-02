// What Claude costs through a key: what Nightport adds up for the monthly limit. No Electron imports.

interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}
/** Cache writes are 1.25 times input (the 5-minute cache, the only one Nightport asks for). */
const price = (input: number, output: number, cacheRead = input / 10): Price => ({
  input,
  output,
  cacheRead,
  cacheWrite: input * 1.25,
});

/** Published prices in US dollars per million tokens (read from Anthropic's price page on 1 Jan 2027). */
const PRICES: Readonly<Record<string, Price>> = {
  'claude-fable-5-2': price(8, 40, 0.2),
  'claude-mythos-5-2': price(8, 40, 0.2),
  'claude-fable-5-1': price(10, 50, 0.25),
  'claude-mythos-5-1': price(10, 50, 0.25),
  'claude-fable-5': price(10, 50),
  'claude-mythos-5': price(10, 50),
  'claude-opus-5-6': price(4, 20, 0.2),
  'claude-opus-5-5': price(4, 20, 0.2),
  'claude-opus-5': price(5, 25),
  'claude-opus-4-8': price(5, 25),
  'claude-opus-4-7': price(5, 25),
  'claude-opus-4-6': price(5, 25),
  'claude-opus-4-5': price(5, 25),
  'claude-sonnet-5-6': price(2, 10, 0.1),
  'claude-sonnet-5-5': price(2, 10, 0.1),
  'claude-sonnet-5': price(2, 10),
  'claude-sonnet-4-6': price(3, 15),
  'claude-sonnet-4-5': price(3, 15),
  'claude-haiku-5-5': price(0.1, 0.5),
  'claude-haiku-4-5': price(1, 5),
};
/** Haiku 5.5 with more than this to read in one request costs five times as much. */
const LONG_PROMPT = 100_000;
const HAIKU_LONG = price(0.5, 2.5);
/** One whose price isn't known here counts as the dearest: a limit may stop early, never late. */
const DEAREST = price(15, 75);

/** A name as the API says it, without the date at its end. */
const plain = (model: string) => model.replace(/-20\d{6}$|-latest$/, '');

export const priceKnown = (model: string): boolean => Object.hasOwn(PRICES, plain(model));

/** The cost in dollars of one request. */
export function apiCost(
  model: string,
  u: { input: number; output: number; cacheRead: number; cacheWrite: number },
): number {
  const name = plain(model);
  const long = name === 'claude-haiku-5-5' && u.input + u.cacheRead + u.cacheWrite > LONG_PROMPT;
  const p = long ? HAIKU_LONG : priceKnown(name) ? PRICES[name]! : DEAREST;
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6;
}
