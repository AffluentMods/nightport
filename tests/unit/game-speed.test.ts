import { describe, expect, it } from 'vitest';
import { holdsSpeed, readSpeed, speedWords } from '../../electron/games/speed';

// Frame times as each engine and tool writes them. The numbers are read from the file, so these are the shapes.

const many = (n: number, one: (i: number) => string) => Array.from({ length: n }, (_, i) => one(i)).join('\n');

describe('frame times', () => {
  it("reads Unreal's CSV profile, in milliseconds", () => {
    // As CsvProfiler.cpp of 5.9 writes it: events in the first column, the header once more, then the machine's line.
    const head = 'EVENTS,FrameTime,GameThreadTime';
    const events = (i: number) => (i === 3 ? 'Map loaded;Door opened' : '');
    const s = readSpeed(
      `${head}\n${many(1000, (i) => `${events(i)},${i % 100 === 0 ? '30.0000' : '12.5000'},4.0000`)}\n${head}\n` +
        '[HasHeaderRowAtEnd],1,[EventTimestamps],0,[platform],Windows,[Commandline],-game -csvcaptureframes=1000\n',
    );
    expect(s).toMatchObject({ count: 1000, median: 12.5, p95: 12.5, worst: 30, loading: 0, averages: false });
    expect(Math.round(s.seconds)).toBe(13);
    expect(holdsSpeed(s, 72)).toBe(true);
    expect(holdsSpeed(s, 90)).toBe(false);
  });

  it('counts no loading as play, and a freeze in the middle of it against the game', () => {
    const file = (ms: number[]) => `EVENTS,FrameTime\n${ms.map((x) => `,${x}`).join('\n')}`;
    const quick = (n: number, ms: number) => Array.from({ length: n }, () => ms);
    // What 5.9 really wrote for 1500 frames of an empty level: 16 seconds of loading, then 1 of play.
    expect(() => readSpeed(file([16308.2207, 132.6927, ...quick(1498, 0.77)]))).toThrow(
      'covers 1 second of play, after 16 of loading',
    );
    const s = readSpeed(file([16308.2207, 132.6927, ...quick(1000, 12.5)]));
    expect(s).toMatchObject({ count: 1001, p95: 12.5, worst: 132.6927 });
    expect(speedWords(s, 72)).toContain('The 16 seconds it loaded first are left out.');
    expect(holdsSpeed(s, 72)).toBe(true);
    const froze = readSpeed(file([...quick(800, 12.5), 3000, ...quick(800, 12.5)]));
    expect(froze).toMatchObject({ worst: 3000, loading: 0 });
    expect(Math.round(froze.seconds)).toBe(20);
    expect(holdsSpeed(froze, 72)).toBe(false);
  });

  it('goes by time, so quick frames do not hide a stutter', () => {
    // Two in a hundred frames, and a third of the time.
    const s = readSpeed(`FrameTime\n${many(5000, (i) => (i % 50 === 0 ? '100' : '4'))}`);
    expect(s).toMatchObject({ median: 4, p95: 100 });
    expect(holdsSpeed(s, 60)).toBe(false);
  });

  it("reads Unity's export, with semicolons and decimal commas", () => {
    const s = readSpeed(
      `Frame Offset;Frame Index;Frame Time (ms);Time from first frame (ms)\n${many(800, (i) => `${i};${i};16,6;${i}`)}`,
    );
    expect(s.median).toBe(16.6);
    expect(holdsSpeed(s, 60)).toBe(true);
  });

  it('reads PresentMon, and tells seconds from milliseconds', () => {
    const rows = (v: string) => `Application,MsBetweenPresents\n${many(1200, () => `game.exe,${v}`)}`;
    expect(readSpeed(rows('11.1')).median).toBe(11.1);
    expect(readSpeed(rows('0.0111')).median).toBeCloseTo(11.1);
  });

  it('says so when a file has averages of a second', () => {
    const ovr = readSpeed(
      `Time Stamp,average_frame_rate,cpu_utilization\n${many(60, (i) => `${i},${i < 5 ? 36 : 72},40`)}`,
    );
    expect(ovr).toMatchObject({ count: 60, seconds: 60, averages: true });
    expect(speedWords(ovr, 72)).toContain("a single slow frame doesn't show");
    // Five slow seconds of sixty are more than one in twenty.
    expect(holdsSpeed(ovr, 72)).toBe(false);
    const godot = readSpeed(many(12, () => 'Project FPS: 60 (16.66 mspf)'));
    expect(godot).toMatchObject({ count: 12, averages: true });
    expect(holdsSpeed(godot, 60)).toBe(true);
  });

  it('refuses what says nothing, in plain words', () => {
    expect(() => readSpeed('It runs at 90 fps, trust me.')).toThrow('finds no frame times');
    expect(() => readSpeed('Frame,FrameTime\n1,\n2,')).toThrow('has none in it');
    expect(() => readSpeed(`FrameTime\n${many(100, () => '10')}`)).toThrow('covers 1 second of play');
  });
});
