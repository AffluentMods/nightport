// How fast a game ran, read from what an engine or a headset's own tool wrote: the numbers come from the file, never
// from the chat that shows it. One frame's time in each row (Unreal's CSV profiler, Unity's Profile Analyzer,
// PresentMon), or an average for each second (Meta's OVR Metrics Tool, Godot's own print). No Electron imports.

export interface Speed {
  /** Frames, or seconds when each row is an average. */
  count: number;
  /** Of play: loading and frames that took over a second are none. */
  seconds: number;
  /** Milliseconds a frame took: the middle one. */
  median: number;
  /** And what it stayed under for 95 of 100 seconds. By time, since quick frames are many and a stutter is one. */
  p95: number;
  worst: number;
  /** Seconds it stood still before the play began, left out of the rest. */
  loading: number;
  /** Each row is a second's average, so a single slow frame doesn't show. */
  averages: boolean;
}

/** Shorter than this says nothing: a level has hardly loaded. */
export const LEAST_SECONDS = 10;
/** A frame longer than this is no play: the game loads, or hangs. */
const STILL = 1000;
/** A steady 72 frames a second wavers around 13.9 ms, so a little over it still counts as holding it. */
const LEEWAY = 1.05;

/** Columns with one frame's time in milliseconds, as their names read without spaces and signs. */
const FRAME = ['frametime', 'frametimems', 'msbetweenpresents', 'framems', 'deltatimems', 'cpuframetimems'];
/** Columns with frames a second. */
const RATE = ['averageframerate', 'fps', 'framerate', 'avgfps', 'framespersecond'];

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function rows(text: string): { header: string[]; at: number; lines: string[]; by: string } | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  // Some tools write a few lines about themselves first.
  for (let at = 0; at < Math.min(lines.length, 40); at++)
    for (const by of [',', ';', '\t']) {
      const header = lines[at]!.split(by).map((c) => plain(c));
      if (header.some((h) => FRAME.includes(h) || RATE.includes(h))) return { header, at, lines, by };
    }
  return null;
}

const sum = (l: readonly number[]) => l.reduce((n, x) => n + x, 0);
const middle = (l: readonly number[]) => [...l].sort((a, b) => a - b)[Math.ceil(l.length / 2) - 1]!;

/** Where the play begins: after the last long stop that had less than a second of play before it. */
function begins(ms: readonly number[]): number {
  let from = 0;
  let played = 0;
  for (let i = 0; i < ms.length && played < 1000; i++)
    if (ms[i]! > STILL) from = i + 1;
    else played += ms[i]!;
  return from;
}

function measure(all: number[], averages: boolean): Speed {
  const from = averages ? 0 : begins(all);
  // Nothing but loading: that is what it says then.
  const ms = from < all.length ? all.slice(from) : all;
  const sorted = [...ms].sort((a, b) => a - b);
  // A row that is a second's average stands for that second, a frame for as long as it took.
  const time = (x: number) => (averages ? 1000 : x);
  const enough = sum(ms.map(time)) * 0.95;
  let gone = 0;
  const p95 = sorted.find((x) => (gone += time(x)) >= enough) ?? sorted.at(-1)!;
  return {
    count: ms.length,
    seconds: averages ? ms.length : sum(ms.filter((x) => x <= STILL)) / 1000,
    median: middle(ms),
    p95,
    worst: sorted.at(-1)!,
    loading: ms === all ? 0 : sum(all.slice(0, from)) / 1000,
    averages,
  };
}

/** Throws in plain words when there is nothing to measure in it. */
export function readSpeed(text: string): Speed {
  const godot = [...text.matchAll(/^Project FPS: \d+ \(([\d.]+) mspf\)/gm)].map((m) => Number(m[1]));
  let ms = godot.filter((n) => n > 0);
  let averages = true;
  if (!ms.length) {
    const table = rows(text);
    if (!table)
      throw new Error(
        "Nightport finds no frame times in that file. It reads Unreal's CSV profile, Unity's Profile Analyzer export, " +
          "PresentMon, Meta's OVR Metrics Tool, Godot's --print-fps, or any CSV with a column named frame time (ms).",
      );
    const name = [...FRAME, ...RATE].find((n) => table.header.includes(n))!;
    averages = RATE.includes(name);
    const column = table.header.indexOf(name);
    ms = table.lines.slice(table.at + 1).flatMap((line) => {
      // Unreal ends its file with a line about the machine: [platform],Windows,...
      if (line.startsWith('[')) return [];
      let cell = (line.split(table.by)[column] ?? '').trim().replace(/^"|"$/g, '');
      // Written with a decimal comma.
      if (table.by !== ',') cell = cell.replace(',', '.');
      const n = cell === '' ? NaN : Number(cell);
      return Number.isFinite(n) && n > 0 ? [averages ? 1000 / n : n] : [];
    });
    if (!ms.length) throw new Error('That file names its frame times but has none in it.');
    // Ten thousand frames a second is no game: those are seconds.
    if (!averages && middle(ms) < 0.1) ms = ms.map((n) => n * 1000);
  }
  const s = measure(ms, averages);
  if (s.seconds < LEAST_SECONDS)
    throw new Error(
      `It covers ${Math.max(1, Math.round(s.seconds))} ${s.seconds < 1.5 ? 'second' : 'seconds'} of play` +
        `${s.loading ? `, after ${Math.round(s.loading)} of loading` : ''}. Record at least ${LEAST_SECONDS}, in the ` +
        'heaviest place.',
    );
  return s;
}

export const holdsSpeed = (s: Speed, fps: number): boolean => s.p95 <= (1000 / fps) * LEEWAY;

const ms = (n: number) => (n < 100 ? n.toFixed(1) : String(Math.round(n)));

export function speedWords(s: Speed, fps: number | null): string {
  return (
    `A frame took ${ms(s.p95)} ms or less for 95 of 100 seconds` +
    `${fps ? `, and ${fps} frames a second allows ${ms(1000 / fps)}` : ''}. Worst ${ms(s.worst)} ms, ` +
    `${Math.round(s.seconds)} seconds of play.` +
    (s.loading ? ` The ${Math.max(1, Math.round(s.loading))} seconds it loaded first are left out.` : '') +
    (s.averages ? " These are averages of a second each, so a single slow frame doesn't show." : '')
  );
}
