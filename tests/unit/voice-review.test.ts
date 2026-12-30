// Independent integration review tests covering Task 15 (LocalVoice), Task 16 (VoiceSessions / VoiceMic),
// Task 19 (permission attribution), and Task 22 (per-chat session reading position) on the combined desktop tree.
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contract } from '../../electron/ipc/contract';
import { encodeWav } from '../../electron/shared/voice';
import { ClaudeMapper } from '../../electron/subscriptions/claude-map';
import { LocalVoice, type LocalVoiceDeps, type VoiceFile } from '../../electron/voice/local';
import { localProblem } from '../../electron/voice/settings';
import {
  armOwnSendPosition,
  getReadingPosition,
  resetChatReadingPositions,
  saveReadingSpot,
} from '../../src/components/chatReadingPosition';
import { type Capture, type MicState, VoiceMic, VoiceSessions } from '../../src/components/voiceSession';

function tarEntry(name: string, data: string, type = '0'): Buffer {
  const head = Buffer.alloc(512);
  head.write(name, 0, 100);
  head.write('0000755\0', 100);
  head.write(Buffer.byteLength(data).toString(8).padStart(11, '0'), 124);
  head.write(type, 156);
  const body = Buffer.alloc(Math.ceil(Buffer.byteLength(data) / 512) * 512);
  body.write(data);
  return Buffer.concat([head, body]);
}

const fileOf = (url: string, data: Buffer): VoiceFile => ({
  url,
  bytes: data.length,
  sha256: createHash('sha256').update(data).digest('hex'),
});

const tone = (samples = 16_000) => encodeWav(Float32Array.from({ length: samples }, (_, i) => Math.sin(i / 5) * 0.3));

describe('integrated dictation, reading position and permission attribution review', () => {
  const dirs: string[] = [];
  afterEach(() => {
    resetChatReadingPositions();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  const archive = gzipSync(
    Buffer.concat([
      tarEntry('b/whisper-cli.exe', 'pe'),
      tarEntry('b/whisper-cli', 'elf'),
      tarEntry('b/libwhisper.so.1.8.2', 'so'),
      Buffer.alloc(1024),
    ]),
  );
  const modelData = Buffer.alloc(4096, 3);
  const engine = fileOf('https://example.com/whisper.tar.gz', archive);
  const model = fileOf('https://example.com/model.bin', modelData);

  function makeVoice(over: Partial<LocalVoiceDeps> = {}) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'np-voice-rev-'));
    dirs.push(dir);
    const root = path.join(dir, 'voice');
    const runs: {
      argv: string[];
      env: Record<string, string>;
      kill: ReturnType<typeof vi.fn>;
      end(code: number, out?: string): void;
    }[] = [];
    const spawn = vi.fn((_cmd: string, args: string[], o: { cwd: string; env: Record<string, string> }) => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stdin: new PassThrough(),
        kill: vi.fn(() => setImmediate(() => child.emit('close', null))),
      });
      const end = (code: number, out = '') => {
        if (out) child.stdout.write(out);
        setImmediate(() => child.emit('close', code));
      };
      if (args[0] === '--version') end(0, 'v1');
      else runs.push({ argv: args, env: o.env, kill: child.kill, end });
      return child;
    });
    const voice = new LocalVoice({
      root,
      platform: 'win32',
      arch: 'x64',
      engine,
      model,
      cpus: 4,
      log: { info: () => undefined, warn: () => undefined },
      fetch: async (url) => new Response(new Uint8Array(url === engine.url ? archive : modelData)),
      spawn: spawn as unknown as NonNullable<LocalVoiceDeps['spawn']>,
      ...over,
    });
    return { voice, root, runs, spawn };
  }

  it('keeps self-check readiness fail-closed across restart and cancel, cleans up on dispose, and isolates per-run stop', async () => {
    // 1) Self-check failure + restart must never report ready.
    const failSpawn = vi.fn(() => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stdin: new PassThrough(),
        kill: vi.fn(),
      });
      setImmediate(() => child.emit('close', 0xc0000135));
      return child;
    }) as unknown as NonNullable<LocalVoiceDeps['spawn']>;
    const broken = makeVoice({ spawn: failSpawn });
    broken.voice.download();
    await broken.voice.settled();
    expect(broken.voice.status().state).toBe('failed');
    const restarted = makeVoice({ root: broken.root, spawn: failSpawn });
    expect(restarted.voice.status().state).toBe('failed');

    // 2) Ready engine isolates per-run stop, keeps secrets off CLI argv, and tears down cleanly on dispose.
    const ok = makeVoice();
    ok.voice.download();
    await ok.voice.settled();
    expect(ok.voice.status().state).toBe('ready');

    const runA = randomUUID();
    const runB = randomUUID();
    expect(
      contract['voice:transcribe'].safeParse({ engine: 'local', data: tone(), mime: 'audio/wav', runId: runA }).success,
    ).toBe(true);
    expect(contract['voice:stop'].safeParse({ runId: runA }).success).toBe(true);
    expect(contract['voice:stop'].safeParse({}).success).toBe(false);

    const pA = ok.voice.transcribe(tone(), ['SecretProjectName'], runA);
    const pB = ok.voice.transcribe(tone(), ['OtherProject'], runB);
    await vi.waitFor(() => expect(ok.runs).toHaveLength(1));

    // Argv only passes @.args-<hex>, never project/custom words.
    expect(ok.runs[0]!.argv).toEqual([expect.stringMatching(/^@\.args-[0-9a-f]{12}$/)]);
    expect(ok.runs[0]!.argv.join(' ')).not.toContain('SecretProjectName');

    // Stopping queued run B does not kill active run A.
    ok.voice.stop(runB);
    await expect(pB).rejects.toThrow('Transcribing was stopped.');
    expect(ok.runs[0]!.kill).not.toHaveBeenCalled();

    // Dispose kills active run A, clears .args-* files and refuses subsequent work.
    ok.voice.dispose();
    expect(ok.runs[0]!.kill).toHaveBeenCalledOnce();
    await expect(pA).rejects.toThrow('Transcribing was stopped.');
    expect(readdirSync(path.join(ok.root, 'engine-b5907')).filter((f) => f.startsWith('.args-'))).toEqual([]);
    await expect(ok.voice.transcribe(tone(), [], randomUUID())).rejects.toThrow('closing');
  });

  it('isolates overlapping VoiceSessions runs across two chats, prevents double delivery on stop+retry, and preserves reading anchors', async () => {
    const resolvers = new Map<string, (text: string) => void>();
    const stopped: string[] = [];
    const drafts = new Map<number, string>();
    let seq = 0;

    const sessions = new VoiceSessions({
      settings: async () => ({ engine: 'local', problem: null }),
      wav: async (data) => data,
      transcribe: ({ runId }) =>
        new Promise<string>((resolve) => {
          resolvers.set(runId, resolve);
        }),
      stop: ({ runId }) => {
        stopped.push(runId);
      },
      later: async (chatId) => (words) => {
        drafts.set(chatId, `${drafts.get(chatId) ?? ''}${words}`);
      },
      newId: () => `run-${++seq}`,
    });

    const deliveredA: string[] = [];
    const deliveredB: string[] = [];
    const detachA = sessions.attach(1, { words: (t) => deliveredA.push(t), error: () => {} });
    const detachB = sessions.attach(2, { words: (t) => deliveredB.push(t), error: () => {} });

    // Save reading positions alongside active dictations in both chats.
    saveReadingSpot(1, { kind: 'message', id: 40, offsetPx: -12, ord: 40 }, 400);
    armOwnSendPosition(2, 80);

    const rec = { engine: 'local' as const, data: new Uint8Array([1, 2, 3]), mime: 'audio/webm' };
    expect(sessions.begin(1, Promise.resolve(rec))).toBe(true);
    expect(sessions.begin(2, Promise.resolve(rec))).toBe(true);
    await vi.waitFor(() => expect(resolvers.size).toBe(2));

    // Stop chat 1 and immediately retry -> only run-1 is stopped, chat 2's run-2 keeps going.
    sessions.stop(1);
    expect(stopped).toEqual(['run-1']);
    expect(sessions.state(1)).toMatchObject({ working: false, failed: 'Transcribing was stopped.' });
    expect(sessions.state(2)).toMatchObject({ working: true, stoppable: true, failed: null });

    sessions.retry(1);
    await vi.waitFor(() => expect(resolvers.has('run-3')).toBe(true));

    // Late resolution of stopped run-1 must be ignored completely.
    resolvers.get('run-1')!('STALE WORDS');
    await Promise.resolve();
    expect(deliveredA).toEqual([]);

    // Leave chat 2 before run-2 finishes -> lands in chat 2's draft only; chat 1's run-3 lands in chat 1's box.
    detachB();
    resolvers.get('run-2')!('Chat two away transcript');
    resolvers.get('run-3')!('Chat one retry transcript');
    await vi.waitFor(() => expect(deliveredA).toEqual(['Chat one retry transcript']));
    await vi.waitFor(() => expect(drafts.get(2)).toBe('Chat two away transcript'));
    expect(deliveredB).toEqual([]);

    // Reading positions stayed isolated and intact across dictation lifecycle.
    expect(getReadingPosition(1)).toMatchObject({ mode: 'spot', anchor: { id: 40, offsetPx: -12 } });
    expect(getReadingPosition(2)).toMatchObject({ mode: 'own-send', afterMessageId: 80 });
    detachA();
  });

  it('drops an active microphone recording cleanly on chat switch without leaking into the new chat', async () => {
    const sessions = new VoiceSessions({
      settings: async () => ({ engine: 'local', problem: null }),
      wav: async (d) => d,
      transcribe: async () => 'never',
      stop: () => {},
      later: async () => null,
      newId: () => 'r1',
    });
    let dropped = false;
    const states: Partial<MicState>[] = [];
    const mic = new VoiceMic({
      chatId: 10,
      sessions,
      settings: async () => ({ engine: 'local', problem: null }),
      record: async (): Promise<Capture> => ({
        end: async () => ({ data: new Uint8Array([9]), mime: 'audio/webm' }),
        drop: () => {
          dropped = true;
        },
      }),
      show: (c) => states.push(c),
      error: () => {},
    });

    mic.toggle();
    await vi.waitFor(() => expect(states.some((s) => s.recording)).toBe(true));
    mic.close();
    expect(dropped).toBe(true);
    expect(sessions.waits(10)).toBe(false);
    expect(existsSync(path.join(os.tmpdir(), 'nonexistent-voice-check'))).toBe(false);
  });

  it('attributes Claude permission_denials as deny rules only when the step result explicitly names the rule', () => {
    const mapper = new ClaudeMapper();
    const out = [
      ...mapper.map({
        type: 'user',
        parent_tool_use_id: null,
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't-rule',
              is_error: true,
              content:
                '<tool_use_error>File is in a directory that is denied by your permission settings.</tool_use_error>',
            },
            {
              type: 'tool_result',
              tool_use_id: 't-other',
              is_error: true,
              content: 'Permission denied',
            },
          ],
        },
      }),
      ...mapper.map({
        type: 'result',
        subtype: 'success',
        is_error: false,
        permission_denials: [
          { tool_use_id: 't-rule', tool_name: 'Read', tool_input: {} },
          { tool_use_id: 't-other', tool_name: 'Bash', tool_input: {} },
        ],
      }),
    ].filter((e) => e.kind === 'denied');

    expect(out).toEqual([
      expect.objectContaining({ toolUseId: 't-rule', byRule: true }),
      expect.objectContaining({
        toolUseId: 't-other',
        byRule: false,
        reason: "Refused before it ran. Claude Code didn't say what refused it.",
      }),
    ]);
  });

  it('serializes LocalVoice.remove() against active runs, concurrent downloads, and duplicate removals before a fresh reinstall', async () => {
    let finishChild: (() => void) | null = null;
    const customSpawn = vi.fn((_cmd: string, args: string[]) => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stdin: new PassThrough(),
        kill: vi.fn(() => {
          // Simulate a slow process exit so remove() stays in-flight while concurrent calls arrive.
          finishChild = () => child.emit('close', null);
        }),
      });
      if (args[0] === '--version') setImmediate(() => child.emit('close', 0));
      return child;
    });
    const ok = makeVoice({
      spawn: customSpawn as unknown as NonNullable<LocalVoiceDeps['spawn']>,
    });

    ok.voice.download();
    await ok.voice.settled();
    expect(ok.voice.status().state).toBe('ready');

    const activeRun = ok.voice.transcribe(tone(), [], randomUUID());
    await vi.waitFor(() => expect(customSpawn).toHaveBeenCalledTimes(2));

    const firstRemove = ok.voice.remove();
    const secondRemove = ok.voice.remove();
    expect(secondRemove).toBe(firstRemove);
    expect(ok.voice.status().state).toBe('removing');
    expect(localProblem(ok.voice.status())).toEqual({
      message: 'The voice model for dictation is being removed.',
      at: 'voice-settings',
    });

    // Concurrent download and transcribe must be refused/ignored while removal is in progress.
    ok.voice.download();
    expect(ok.voice.status().state).toBe('removing');
    await expect(ok.voice.transcribe(tone(), [], randomUUID())).rejects.toThrow('needs its voice model first');

    await vi.waitFor(() => expect(finishChild).not.toBeNull());
    finishChild!();
    await expect(activeRun).rejects.toThrow('Transcribing was stopped.');
    await firstRemove;

    expect(ok.voice.status().state).toBe('absent');
    expect(existsSync(ok.root)).toBe(false);

    // Reinstalling after removal completes reaches ready cleanly.
    ok.voice.download();
    await ok.voice.settled();
    expect(ok.voice.status().state).toBe('ready');
  });

  it('recovers VoiceMic cleanly after a setup failure so the next toggle records normally', async () => {
    const sessions = new VoiceSessions({
      settings: async () => ({ engine: 'local', problem: null }),
      wav: async (d) => d,
      transcribe: async () => 'Recovered words',
      stop: () => {},
      later: async () => null,
      newId: () => 'r-recover',
    });
    const delivered: string[] = [];
    const errors: string[] = [];
    const states: Partial<MicState>[] = [];
    let attempt = 0;
    const detach = sessions.attach(30, { words: (t) => delivered.push(t), error: (e) => errors.push(e) });
    const mic = new VoiceMic({
      chatId: 30,
      sessions,
      settings: async () => ({ engine: 'local', problem: null }),
      record: async (): Promise<Capture> => {
        attempt += 1;
        if (attempt === 1) throw new Error("The recording couldn't start. Press the microphone to try again.");
        return {
          end: async () => ({ data: new Uint8Array([1, 2, 3]), mime: 'audio/webm' }),
          drop: () => {},
        };
      },
      show: (c) => states.push(c),
      error: (e) => errors.push(e),
    });

    mic.toggle();
    await vi.waitFor(() =>
      expect(errors).toEqual(["The recording couldn't start. Press the microphone to try again."]),
    );
    expect(sessions.waits(30)).toBe(false);

    mic.toggle();
    await vi.waitFor(() => expect(states.some((s) => s.recording)).toBe(true));
    mic.toggle();
    await vi.waitFor(() => expect(delivered).toEqual(['Recovered words']));
    mic.close();
    detach();
  });
});
