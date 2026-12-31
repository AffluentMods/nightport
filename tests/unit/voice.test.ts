import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  keywordsFor,
  transcribe,
  transcriptionForm,
  transcriptionUrl,
  wordsFromText,
  type TranscribeRequest,
} from '../../electron/voice/transcribe';
import {
  getVoice,
  localProblem,
  setVoice,
  voiceConnection,
  voiceEngine,
  voiceProblem,
} from '../../electron/voice/settings';
import {
  ENGINES,
  LocalVoice,
  MODEL,
  cleanTranscript,
  engineName,
  readTar,
  whisperHint,
  type LocalVoiceDeps,
  type VoiceFile,
} from '../../electron/voice/local';
import { encodeWav, isSilent, wavSamples } from '../../electron/shared/voice';
import { contract } from '../../electron/ipc/contract';
import { isOwnMicrophoneRequest } from '../../electron/security-policy';
import { insertDictation } from '../../src/components/dictationText';
import type { Connection } from '../../electron/shared/profiles';

const conn = (id: string, kind: Connection['kind'], hasKey: boolean, baseUrl: string | null = null): Connection => ({
  id,
  kind,
  label: id,
  baseUrl,
  hasKey,
  check: null,
  createdAt: 0,
});

const request = (fetch: TranscribeRequest['fetch'], extra: Partial<TranscribeRequest> = {}): TranscribeRequest => ({
  url: 'https://api.openai.com/v1/audio/transcriptions',
  key: 'sk-test',
  model: 'gpt-transcribe',
  audio: new Uint8Array([1, 2, 3]),
  mime: 'audio/webm',
  keywords: ['Skylark', 'Nightport'],
  label: 'My OpenAI',
  fetch,
  ...extra,
});

describe('speech to text', () => {
  it('keeps keyword hints the API takes: one line, no angle brackets, no repeats, at most 200', () => {
    expect(keywordsFor(['Skylark', ' skylark ', 'a<b', 'two\nlines', '', 'Claude  Code', 'x'.repeat(81)])).toEqual([
      'Skylark',
      'Claude Code',
    ]);
    expect(keywordsFor(Array.from({ length: 300 }, (_, i) => `w${i}`))).toHaveLength(200);
    expect(wordsFromText('Skylark\nKestrelbay, Proxmox\n\n')).toEqual(['Skylark', 'Kestrelbay', 'Proxmox']);
  });

  it('sends gpt-transcribe the file, a prompt and keywords[]; a Whisper-style model gets the words in its prompt', async () => {
    const form = transcriptionForm({
      model: 'gpt-transcribe',
      audio: new Uint8Array([1]),
      mime: 'audio/webm',
      keywords: ['Skylark', 'Kestrelbay'],
    });
    expect(form.get('model')).toBe('gpt-transcribe');
    expect(form.getAll('keywords[]')).toEqual(['Skylark', 'Kestrelbay']);
    expect((form.get('file') as File).name).toBe('speech.webm');
    expect((form.get('file') as File).type).toBe('audio/webm');
    const whisper = transcriptionForm({
      model: 'Systran/faster-whisper-large-v3',
      audio: new Uint8Array([1]),
      mime: 'audio/ogg',
      keywords: ['Skylark'],
    });
    expect(whisper.getAll('keywords[]')).toEqual([]);
    expect(String(whisper.get('prompt'))).toContain('Skylark');
    expect((whisper.get('file') as File).name).toBe('speech.ogg');
  });

  it('posts to the connection with its key, no redirects, and returns the text', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const text = await transcribe(
      request(async (url, init) => {
        seen.push({ url, init });
        return new Response(JSON.stringify({ text: '  Check the Skylark build.  ', languages: [{ code: 'en' }] }));
      }),
    );
    expect(text).toBe('Check the Skylark build.');
    expect(seen[0]!.url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(seen[0]!.init.redirect).toBe('error');
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer sk-test');
  });

  it('says plainly what went wrong, never the key', async () => {
    const answer = (status: number, body: string) => async () => new Response(body, { status });
    await expect(transcribe(request(answer(401, '{}')))).rejects.toThrow('My OpenAI refused the key.');
    await expect(transcribe(request(answer(429, '{}')))).rejects.toThrow('too many requests or no credit');
    await expect(transcribe(request(answer(400, '{"error":{"message":"Invalid file format."}}')))).rejects.toThrow(
      "My OpenAI couldn't transcribe it (400): Invalid file format.",
    );
    // A proxy that echoes the request in its error: the reason stays, the key doesn't.
    await expect(
      transcribe(request(answer(502, '{"error":{"message":"proxy got header: Bearer sk-test"}}'))),
    ).rejects.toThrow("My OpenAI couldn't transcribe it (502): proxy got header: Bearer [REDACTED]");
    await expect(transcribe(request(answer(200, 'nope')))).rejects.toThrow("isn't a transcription");
    await expect(transcribe(request(answer(200, '{}'), { audio: new Uint8Array() }))).rejects.toThrow(
      'Nothing was recorded.',
    );
    // Plain http only to this PC or its network.
    await expect(
      transcribe(
        request(answer(200, '{}'), {
          url: 'http://example.com/v1/audio/transcriptions',
          lookup: async () => [{ address: '93.184.216.34' }],
        }),
      ),
    ).rejects.toThrow('needs https://');
  });

  it('uses OpenAI by default, a server by its address, and picks the connection that can', () => {
    expect(transcriptionUrl({ kind: 'openai', baseUrl: null })).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(transcriptionUrl({ kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:8000/v1/' })).toBe(
      'http://127.0.0.1:8000/v1/audio/transcriptions',
    );
    const list = [
      conn('a', 'anthropic', true),
      conn('local', 'openai-compatible', false, 'http://127.0.0.1:8000/v1'),
      conn('oa', 'openai', true),
    ];
    expect(voiceConnection(null, list)?.id).toBe('oa');
    expect(voiceConnection('local', list)?.id).toBe('local');
    expect(voiceConnection('a', list)?.id).toBe('oa');
    expect(voiceConnection(null, [conn('a', 'anthropic', true)])).toBeNull();
  });

  it('says what stands in the way before anything is recorded', () => {
    expect(voiceProblem(null, [])?.at).toBe('settings-connections');
    expect(voiceProblem(null, [conn('a', 'anthropic', true)])?.message).toContain('OpenAI API key');
    expect(voiceProblem('oa', [conn('oa', 'openai', false)])).toMatchObject({ at: 'settings-connections' });
    const local = conn('local', 'openai-compatible', false, 'http://127.0.0.1:8000/v1');
    // A server with no key is used once it's picked, never by itself.
    expect(voiceProblem(null, [local])?.at).toBe('voice-settings');
    expect(voiceProblem('local', [local])).toBeNull();
    expect(voiceProblem(null, [conn('oa', 'openai', true)])).toBeNull();
  });

  it('keeps its settings, with gpt-transcribe as the model when none is given', () => {
    const map = new Map<string, unknown>();
    const store = {
      getSetting: <T>(k: string, f: T) => (map.has(k) ? (map.get(k) as T) : f),
      setSetting: (k: string, v: unknown) => void map.set(k, v),
    };
    expect(getVoice(store)).toEqual({ connectionId: null, model: 'gpt-transcribe', words: '', engine: null });
    setVoice(store, { connectionId: 'x', model: '  ', words: 'Skylark' });
    expect(getVoice(store)).toEqual({ connectionId: 'x', model: 'gpt-transcribe', words: 'Skylark', engine: null });
    // Saving my words leaves what I picked as it is.
    setVoice(store, { connectionId: 'x', model: '', words: '', engine: 'local' });
    setVoice(store, { connectionId: 'x', model: '', words: 'Kestrelbay' });
    expect(getVoice(store)).toMatchObject({ engine: 'local', words: 'Kestrelbay' });
  });

  it('lets only the app page use the microphone, and only for audio', () => {
    expect(isOwnMicrophoneRequest('media', 'app://switchboard/index.html', ['audio'])).toBe(true);
    expect(isOwnMicrophoneRequest('media', 'app://switchboard/index.html', ['audio', 'video'])).toBe(false);
    expect(isOwnMicrophoneRequest('media', 'app://switchboard/index.html', ['video'])).toBe(false);
    expect(isOwnMicrophoneRequest('media', 'app://switchboard/index.html', undefined)).toBe(false);
    expect(isOwnMicrophoneRequest('media', 'https://evil.example/', ['audio'])).toBe(false);
    expect(isOwnMicrophoneRequest('geolocation', 'app://switchboard/index.html', ['audio'])).toBe(false);
    expect(isOwnMicrophoneRequest('media', 'http://localhost:5173/', ['audio'], 'http://localhost:5173')).toBe(true);
  });

  it('puts the words in at the caret with spaces around them', () => {
    expect(insertDictation('', 0, ' hello ')).toEqual({ text: 'hello', caret: 5 });
    expect(insertDictation('Fix it', 6, 'now please')).toEqual({ text: 'Fix it now please', caret: 17 });
    expect(insertDictation('Fix it', 3, 'this')).toEqual({ text: 'Fix this it', caret: 8 });
    expect(insertDictation('Fix it', 3, '   ')).toEqual({ text: 'Fix it', caret: 3 });
  });
});

/** One regular file, link or folder of a tar. */
function tarEntry(name: string, data: string, type = '0'): Buffer {
  const head = Buffer.alloc(512);
  head.write(name, 0);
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

/** A tenth of a second tone per 1600 samples, loud enough to be speech. */
const tone = (samples = 16_000) => encodeWav(Float32Array.from({ length: samples }, (_, i) => Math.sin(i / 5) * 0.3));

describe('dictation on this computer', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  const archive = gzipSync(
    Buffer.concat([
      tarEntry('b/', '', '5'),
      tarEntry('b/whisper-cli', 'program'),
      tarEntry('b/whisper-server', 'not needed'),
      tarEntry('b/libwhisper.so.1.9.6', 'library'),
      tarEntry('b/libwhisper.so.1', '', '2'),
      tarEntry('../../libggml-cpu-haswell.so', 'stays inside'),
      Buffer.alloc(1024),
    ]),
  );
  const modelData = Buffer.alloc(5000, 7);
  const engine = fileOf('https://example.com/engine.tar.gz', archive);
  const model = fileOf('https://example.com/model.bin', modelData);

  interface Run {
    /** What any program on this computer can see of how it was started. */
    shown: string[];
    /** What its file asks of it. */
    args: string[];
    cwd: string;
    env: Record<string, string>;
    input: Buffer[];
    child: EventEmitter & { kill: ReturnType<typeof vi.fn> };
    end(code: number, out?: string): void;
  }

  /** A service in a temp folder; its program is played by the test, --version always works. */
  function setup(over: Partial<LocalVoiceDeps> = {}) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'np-voice-'));
    dirs.push(dir);
    const root = path.join(dir, 'voice');
    const urls: string[] = [];
    const runs: Run[] = [];
    const spawned = vi.fn((_file: string, args: string[], o: { cwd: string; env: Record<string, string> }) => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stdin: new PassThrough(),
        kill: vi.fn(() => setImmediate(() => child.emit('close', null))),
      });
      const input: Buffer[] = [];
      child.stdin.on('data', (c: Buffer) => input.push(c));
      const end = (code: number, out = '') => {
        child.stdout.write(out);
        setImmediate(() => child.emit('close', code));
      };
      if (args[0] === '--version') end(0, 'version');
      else {
        const asked = readFileSync(path.join(o.cwd, args[0]!.slice(1)), 'utf8').split('\n');
        runs.push({ shown: args, args: asked, cwd: o.cwd, env: o.env, input, child, end });
      }
      return child;
    });
    const voice = new LocalVoice({
      root,
      platform: 'linux',
      arch: 'x64',
      engine,
      model,
      cpus: 8,
      log: { info: () => undefined, warn: () => undefined },
      fetch: async (url) => {
        urls.push(url);
        return new Response(new Uint8Array(url === engine.url ? archive : modelData));
      },
      spawn: spawned as unknown as NonNullable<LocalVoiceDeps['spawn']>,
      ...over,
    });
    return { voice, root, urls, runs, spawned };
  }
  const installed = async (over: Partial<LocalVoiceDeps> = {}) => {
    const s = setup(over);
    s.voice.download();
    await s.voice.settled();
    expect(s.voice.status().state).toBe('ready');
    return s;
  };
  /** What is left of the runs' files. */
  const argFiles = (root: string) => readdirSync(path.join(root, 'engine-b5907')).filter((f) => f.startsWith('.args-'));
  /** A program that is started and then does nothing until it is ended. */
  const silentProgram = () => {
    const children: { kill: ReturnType<typeof vi.fn> }[] = [];
    const spawn = (() => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stdin: new PassThrough(),
        kill: vi.fn(() => setImmediate(() => child.emit('close', null))),
      });
      children.push(child);
      return child;
    }) as unknown as NonNullable<LocalVoiceDeps['spawn']>;
    return { spawn, children };
  };
  const until = (ok: () => boolean) => vi.waitFor(() => expect(ok()).toBe(true));

  it('names whole files from fixed https addresses, and none for a Mac', () => {
    for (const f of [MODEL, ...Object.values(ENGINES)]) {
      expect(f!.url).toMatch(/^https:\/\/(github\.com\/ggml-org|huggingface\.co\/ggerganov)\//);
      expect(f!.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(setup({ engine: undefined as never, platform: 'darwin' }).voice.status().state).toBe('unsupported');
  });

  it('downloads nothing until asked, then keeps only the files the program needs', async () => {
    const { voice, root, urls } = setup();
    expect(voice.status()).toMatchObject({ state: 'absent', total: archive.length + 5000 });
    await expect(voice.transcribe(tone(), [])).rejects.toThrow('needs its voice model');
    expect(urls).toEqual([]);
    expect(existsSync(root)).toBe(false);

    voice.download();
    voice.download();
    expect(voice.status().state).toBe('downloading');
    await voice.settled();
    expect(voice.status()).toMatchObject({ state: 'ready', total: 0, error: null });
    expect(urls).toEqual([engine.url, model.url]);
    expect(readdirSync(root).sort()).toEqual(['engine-b5907', 'ggml-small-q5_1.bin']);
    expect(readdirSync(path.join(root, 'engine-b5907')).sort()).toEqual([
      '.checked',
      'libggml-cpu-haswell.so',
      'libwhisper.so.1',
      'whisper-cli',
    ]);
    expect(readFileSync(path.join(root, 'engine-b5907', 'libwhisper.so.1'), 'utf8')).toBe('library');

    await voice.remove();
    expect(existsSync(root)).toBe(false);
    expect(voice.status().state).toBe('absent');
  });

  it('deletes a file that is not the one it expects, and never runs it', async () => {
    for (const wrong of [Buffer.alloc(archive.length, 1), archive.subarray(1), Buffer.concat([archive, archive])]) {
      const { voice, root, spawned } = setup({ fetch: async () => new Response(new Uint8Array(wrong)) });
      voice.download();
      await voice.settled();
      expect(voice.status()).toMatchObject({ state: 'failed' });
      expect(voice.status().error).toContain('not the file Nightport expects');
      expect(readdirSync(root)).toEqual([]);
      expect(spawned).not.toHaveBeenCalled();
    }
  });

  it('says why a download failed, and trying again gets only what is missing', async () => {
    let offline = true;
    const urls: string[] = [];
    const { voice, root } = setup({
      fetch: async (url) => {
        urls.push(url);
        if (url === model.url && offline) throw new TypeError('fetch failed');
        return new Response(new Uint8Array(url === engine.url ? archive : modelData));
      },
    });
    voice.download();
    await voice.settled();
    expect(voice.status()).toMatchObject({
      state: 'failed',
      total: 5000,
      error: "The voice model couldn't be downloaded. Check your connection and try again.",
    });
    writeFileSync(path.join(root, '.part-left'), 'from a crash');
    offline = false;
    voice.download();
    await voice.settled();
    expect(voice.status().state).toBe('ready');
    expect(urls).toEqual([engine.url, model.url, model.url]);
    expect(readdirSync(root)).toHaveLength(2);
  });

  it('follows a redirect only to https', async () => {
    const to = (location: string) => async (url: string) =>
      url === engine.url
        ? new Response(null, { status: 302, headers: { location } })
        : new Response(new Uint8Array(url.endsWith('model.bin') ? modelData : archive));
    await installed({ fetch: to('https://cdn.example.com/x') });
    const { voice } = setup({ fetch: to('http://cdn.example.com/x') });
    voice.download();
    await voice.settled();
    expect(voice.status().error).toContain('not secure');
  });

  it('stops a download when I cancel it, or when it stops moving, and leaves nothing half done', async () => {
    const hanging: LocalVoiceDeps['fetch'] = async (url, { signal }) => {
      if (url === engine.url) return new Response(new Uint8Array(archive));
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(100));
            signal.addEventListener('abort', () => c.error(signal.reason));
          },
        }),
      );
    };
    const a = setup({ fetch: hanging });
    a.voice.download();
    await until(() => a.voice.status().received === archive.length + 100);
    await a.voice.cancelDownload();
    expect(a.voice.status()).toMatchObject({ state: 'absent', error: null, total: 5000 });
    expect(readdirSync(a.root)).toEqual(['engine-b5907']);

    const b = setup({ fetch: hanging, stallMs: 80 });
    b.voice.download();
    await b.voice.settled();
    expect(b.voice.status().error).toContain('stopped moving');
    expect(readdirSync(b.root)).toEqual(['engine-b5907']);
  });

  it('gives the program my recording on its input, on the processor only, with none of my environment', async () => {
    const { voice, root, runs, urls } = await installed();
    const before = urls.length;
    const wav = tone();
    const text = voice.transcribe(wav, ['Kestrelbay']);
    await until(() => runs.length === 1);
    const r = runs[0]!;
    r.end(0, 'Check the\n Kestrelbay build.\n[BLANK_AUDIO]\n');
    await expect(text).resolves.toBe('Check the Kestrelbay build.');
    expect(Buffer.concat(r.input).equals(Buffer.from(wav))).toBe(true);
    expect(r.args).toEqual(expect.arrayContaining(['-ng', '-otxt', '-f', '-', '../ggml-small-q5_1.bin']));
    // It leaves sentences out of recordings over 30 seconds with this one.
    expect(r.args).not.toContain('-nt');
    expect(r.args[r.args.indexOf('-t') + 1]).toBe('4');
    expect(r.args.at(-1)).toContain('Kestrelbay');
    expect(r.cwd).toBe(path.join(root, 'engine-b5907'));
    expect(r.env).toEqual({});
    // Nothing was fetched and nothing was written.
    expect(urls).toHaveLength(before);
    expect(readdirSync(root)).toHaveLength(2);
  });

  it('shows no word of mine in how the program is started, and keeps none on disk after', async () => {
    const { voice, root, runs } = await installed();
    // From a run a crash ended.
    writeFileSync(path.join(root, 'engine-b5907', '.args-old'), 'Harborlight');
    const text = voice.transcribe(tone(), ['Kestrelbay', 'Zo\u00eb Harbor', 'two\nlines']);
    await until(() => runs.length === 1);
    const r = runs[0]!;
    expect(r.shown).toEqual([expect.stringMatching(/^@\.args-[0-9a-f]{12}$/)]);
    expect(r.args.at(-1)).toContain('Kestrelbay, Zo\u00eb Harbor.');
    // A line break in a word would have been an argument of its own.
    expect(r.args.join('\n')).not.toContain('two');
    expect(argFiles(root)).toEqual([r.shown[0]!.slice(1)]);
    r.end(0, 'Words.');
    await text;
    expect(argFiles(root)).toEqual([]);

    const stopped = voice.transcribe(tone(), ['Kestrelbay']).catch(() => 'stopped');
    await until(() => runs.length === 2);
    voice.stop();
    await expect(stopped).resolves.toBe('stopped');
    expect(argFiles(root)).toEqual([]);
  });

  it('is ready after a restart only when these very files were seen to start', async () => {
    const { root } = await installed();
    const again = (over: Partial<LocalVoiceDeps> = {}) =>
      setup({ root, fetch: () => Promise.reject(new Error('no download')), ...over }).voice;
    expect(again().status()).toMatchObject({ state: 'ready', error: null });

    // Another program or model pinned by an update: what was checked then says nothing about it.
    const other = { ...engine, sha256: 'f'.repeat(64) };
    expect(again({ engine: other }).status().state).toBe('failed');
    expect(again({ model: { ...model, sha256: 'e'.repeat(64) } }).status().state).toBe('failed');

    // Files alone, as a program that never started leaves them.
    rmSync(path.join(root, 'engine-b5907', '.checked'));
    const voice = again();
    expect(voice.status()).toMatchObject({ state: 'failed', total: 0 });
    expect(voice.status().error).toContain("hasn't been checked");
    await expect(voice.transcribe(tone(), [])).rejects.toThrow('needs its voice model');
    // Trying again checks it, and downloads nothing.
    voice.download();
    expect(voice.status().state).toBe('checking');
    await voice.settled();
    expect(voice.status()).toMatchObject({ state: 'ready', error: null });
    expect(again().status().state).toBe('ready');
  });

  it('is not ready when the program does not start, now or after a restart', async () => {
    const broken = (() => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough() });
      setImmediate(() => child.emit('close', 127));
      return child;
    }) as unknown as NonNullable<LocalVoiceDeps['spawn']>;
    const { voice, root } = setup({ spawn: broken });
    voice.download();
    await voice.settled();
    expect(voice.status()).toMatchObject({ state: 'failed', total: 0 });
    expect(voice.status().error).toContain('(127)');
    expect(setup({ root }).voice.status().state).toBe('failed');
  });

  it('is not ready when I cancel the check, and can be checked again', async () => {
    const { spawn, children } = silentProgram();
    const { voice, root } = setup({ spawn });
    voice.download();
    await until(() => children.length === 1);
    expect(voice.status().state).toBe('checking');
    await voice.cancelDownload();
    expect(children[0]!.kill).toHaveBeenCalledOnce();
    expect(voice.status()).toMatchObject({ state: 'failed', total: 0 });
    const next = setup({ root }).voice;
    expect(next.status().state).toBe('failed');
    next.download();
    await next.settled();
    expect(next.status().state).toBe('ready');
  });

  it('stops only the recording it is told to, running or waiting', async () => {
    const { voice, runs } = await installed();
    const said = (p: Promise<string>) => p.catch((e: Error) => e.message);
    const a = said(voice.transcribe(tone(), [], 'a'));
    const b = said(voice.transcribe(tone(), [], 'b'));
    const c = said(voice.transcribe(tone(), [], 'c'));
    await until(() => runs.length === 1);
    await expect(voice.transcribe(tone(), [], 'a')).rejects.toThrow('already being transcribed');

    // One that waits ends at once; the one that runs goes on.
    voice.stop('b');
    await expect(b).resolves.toBe('Transcribing was stopped.');
    voice.stop('nobody');
    expect(runs[0]!.child.kill).not.toHaveBeenCalled();

    // The one that runs: its try again waits behind it, and the third is untouched.
    voice.stop('a');
    const retry = said(voice.transcribe(tone(), [], 'a2'));
    await expect(a).resolves.toBe('Transcribing was stopped.');
    await until(() => runs.length === 2);
    runs[1]!.end(0, 'Third.');
    await expect(c).resolves.toBe('Third.');
    await until(() => runs.length === 3);
    // Over already: nothing to stop.
    voice.stop('a');
    voice.stop('c');
    runs[2]!.end(0, 'Again.');
    await expect(retry).resolves.toBe('Again.');
    expect(runs).toHaveLength(3);
  });

  it('ends the program, what waits and a download when Nightport closes, and starts nothing after', async () => {
    const { voice, root, runs } = await installed();
    const both = Promise.allSettled([voice.transcribe(tone(), ['Kestrelbay']), voice.transcribe(tone(), [])]);
    await until(() => runs.length === 1);
    voice.dispose();
    // Before anything else gets a turn: Nightport may be gone by then.
    expect(runs[0]!.child.kill).toHaveBeenCalledOnce();
    expect(argFiles(root)).toEqual([]);
    expect((await both).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    await expect(voice.transcribe(tone(), [])).rejects.toThrow('closing');
    expect(runs).toHaveLength(1);

    let gone: AbortSignal | null = null;
    const loading = setup({
      fetch: (_url, { signal }) => {
        gone = signal;
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)));
      },
    });
    loading.voice.download();
    await until(() => gone !== null);
    loading.voice.dispose();
    expect(gone!.aborted).toBe(true);
    await loading.voice.settled();
    expect(readdirSync(loading.root)).toEqual([]);
    gone = null;
    loading.voice.download();
    expect(loading.voice.status().state).toBe('absent');
    expect(gone).toBeNull();
  });

  /** Installed, with a program that takes its time to end once it is told to: a run is on, and it is let go. */
  const slowToEnd = async (over: Partial<LocalVoiceDeps> = {}) => {
    const urls: string[] = [];
    const children: { kill: ReturnType<typeof vi.fn>; letGo(): void }[] = [];
    const checks: string[] = [];
    const s = setup({
      fetch: async (url) => {
        urls.push(url);
        return new Response(new Uint8Array(url === engine.url ? archive : modelData));
      },
      spawn: ((_file: string, args: string[]) => {
        const child = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(),
          stdin: new PassThrough(),
          kill: vi.fn(),
          letGo: () => void child.emit('close', null),
        });
        if (args[0] === '--version') {
          checks.push(args[0]);
          setImmediate(() => child.emit('close', 0));
        } else children.push(child);
        return child;
      }) as unknown as NonNullable<LocalVoiceDeps['spawn']>,
      ...over,
    });
    s.voice.download();
    await s.voice.settled();
    const run = s.voice.transcribe(tone(), []).catch((e: Error) => e.message);
    await until(() => children.length === 1);
    return { ...s, urls, checks, children, run };
  };
  /** Long enough for anything that was going to start to have started. */
  const aMoment = () => new Promise((r) => setTimeout(r, 40));

  it('starts no setup while the model is being removed, however long its program takes to end', async () => {
    const { voice, root, urls, checks, children, run } = await slowToEnd();
    const removed = voice.remove();
    // At once, before anything else gets a turn, and nothing to press Try again on.
    expect(voice.status()).toMatchObject({ state: 'removing', error: null });
    await until(() => children[0]!.kill.mock.calls.length === 1);
    for (let i = 0; i < 3; i++) {
      await aMoment();
      voice.download();
      expect(voice.status().state).toBe('removing');
    }
    await expect(voice.transcribe(tone(), [])).rejects.toThrow('needs its voice model');
    // Asked again: the same removal, not a second one.
    let over = 0;
    const again = voice.remove().then(() => over++);
    await aMoment();
    expect(over).toBe(0);
    expect(existsSync(root)).toBe(true);

    children[0]!.letGo();
    await Promise.all([removed, again]);
    await expect(run).resolves.toBe('Transcribing was stopped.');
    expect(voice.status()).toMatchObject({ state: 'absent', error: null });
    expect(existsSync(root)).toBe(false);
    expect({ downloads: urls.length, checks: checks.length, runs: children.length }).toEqual({
      downloads: 2,
      checks: 1,
      runs: 1,
    });
    // Over: it can be set up again.
    voice.download();
    await voice.settled();
    expect(voice.status().state).toBe('ready');
  });

  it('ends a download that runs before it removes, and lets no other begin between', async () => {
    let asked = 0;
    let letGo: () => void = () => undefined;
    const { voice, root } = setup({
      // A download that takes its time to notice it was cancelled.
      fetch: (_url, { signal }) => {
        asked++;
        return new Promise((_, reject) => (letGo = () => reject(signal.reason as Error)));
      },
    });
    voice.download();
    await until(() => asked === 1);
    const removed = voice.remove();
    expect(voice.status().state).toBe('removing');
    await aMoment();
    voice.download();
    letGo();
    voice.download();
    await removed;
    await aMoment();
    expect(asked).toBe(1);
    expect(existsSync(root)).toBe(false);
    expect(voice.status()).toMatchObject({ state: 'absent', error: null });
  });

  it('says so when not all of it could be deleted, and can then be removed or set up again', async () => {
    const { voice, root } = await installed();
    const file = path.join(root, 'engine-b5907', '.checked');
    // A folder in its place: deleting the file fails, as for one that something else holds.
    rmSync(file);
    mkdirSync(file);
    const both = await Promise.allSettled([voice.remove(), voice.remove()]);
    for (const r of both) expect(r.status === 'rejected' && String(r.reason.message)).toContain("Couldn't delete all");
    expect(voice.status()).toMatchObject({ state: 'failed' });
    expect(voice.status().error).toContain('remove it again');
    rmSync(file, { recursive: true });

    voice.download();
    await voice.settled();
    expect(voice.status()).toMatchObject({ state: 'ready', error: null });
    await voice.remove();
    expect(voice.status()).toMatchObject({ state: 'absent', error: null });
    expect(existsSync(root)).toBe(false);
  });

  it('closes while a program that is slow to end holds up a removal, and starts nothing after', async () => {
    const { voice, root, urls, checks, children, run } = await slowToEnd();
    const waiting = voice.transcribe(tone(), []).catch((e: Error) => e.message);
    const removed = voice.remove();
    await aMoment();
    voice.dispose();
    voice.download();
    await expect(waiting).resolves.toBe('Transcribing was stopped.');
    await expect(voice.transcribe(tone(), [])).rejects.toThrow('closing');
    expect(voice.status().state).toBe('removing');
    children[0]!.letGo();
    await removed;
    await run;
    voice.download();
    await aMoment();
    expect(existsSync(root)).toBe(false);
    expect({ downloads: urls.length, checks: checks.length, runs: children.length }).toEqual({
      downloads: 2,
      checks: 1,
      runs: 1,
    });
  });

  it('takes no new recording while the model is being removed', async () => {
    const { voice, root, runs } = await installed();
    const first = voice.transcribe(tone(), []).catch(() => 'stopped');
    await until(() => runs.length === 1);
    const removed = voice.remove();
    await until(() => voice.status().state !== 'ready');
    await expect(voice.transcribe(tone(), [])).rejects.toThrow('needs its voice model');
    await removed;
    await expect(first).resolves.toBe('stopped');
    expect(existsSync(root)).toBe(false);
    expect(runs).toHaveLength(1);
  });

  it('takes one run id for each recording from the page', () => {
    const runId = randomUUID();
    const sent = { engine: 'local', data: new Uint8Array([1]), mime: 'audio/wav' };
    expect(contract['voice:transcribe'].safeParse({ ...sent, runId }).success).toBe(true);
    expect(contract['voice:transcribe'].safeParse(sent).success).toBe(false);
    expect(contract['voice:stop'].safeParse({ runId }).success).toBe(true);
    // Never everything at once.
    for (const no of [undefined, {}, { runId: '' }]) expect(contract['voice:stop'].safeParse(no).success).toBe(false);
  });

  it('does one recording at a time, stops them all when I say so, and works again after', async () => {
    const { voice, runs } = await installed();
    const first = voice.transcribe(tone(), []);
    const second = voice.transcribe(tone(), []);
    const both = Promise.allSettled([first, second]);
    await until(() => runs.length === 1);
    voice.stop();
    for (const r of await both)
      expect(r.status === 'rejected' && String(r.reason.message)).toBe('Transcribing was stopped.');
    expect(runs).toHaveLength(1);
    expect(runs[0]!.child.kill).toHaveBeenCalledOnce();
    const third = voice.transcribe(tone(), []);
    await until(() => runs.length === 2);
    runs[1]!.end(0, 'Again.');
    await expect(third).resolves.toBe('Again.');
  });

  it('says what went wrong with the program: missing runtime, a crash, too long', async () => {
    const { voice, runs } = await installed({ timeoutMs: 200 });
    const fails = async (end: (r: Run) => void) => {
      const n = runs.length;
      const p = voice.transcribe(tone(), []).catch((e: Error) => e.message);
      await until(() => runs.length === n + 1);
      end(runs[n]!);
      return p;
    };
    expect(await fails((r) => r.end(0xc0000135))).toContain('Visual C++');
    expect(await fails((r) => r.end(3))).toContain('stopped with an error (3)');
    expect(await fails((r) => r.child.emit('error', Object.assign(new Error(), { code: 'EACCES' })))).toContain(
      "couldn't be started",
    );
    expect(await fails(() => undefined)).toContain('took too long');
  });

  it('never gives it silence, which it makes words up for, or a file it did not ask for', async () => {
    const { voice, runs } = await installed();
    await expect(voice.transcribe(encodeWav(new Float32Array(32_000)), [])).resolves.toBe('');
    await expect(voice.transcribe(new Uint8Array(5000), [])).rejects.toThrow("isn't in a form");
    expect(runs).toHaveLength(0);
    const hiss = encodeWav(Float32Array.from({ length: 16_000 }, (_, i) => (i % 2 ? 0.001 : -0.001)));
    expect(isSilent(wavSamples(hiss)!)).toBe(true);
    // One short word in a quiet recording is not silence.
    const word = new Float32Array(48_000);
    for (let i = 20_000; i < 23_200; i++) word[i] = Math.sin(i / 5) * 0.02;
    expect(isSilent(wavSamples(encodeWav(word))!)).toBe(false);
    // A view into a larger buffer, as the message from the page can be.
    const inside = Buffer.concat([Buffer.alloc(3), tone()]).subarray(3);
    expect(wavSamples(inside)?.byteLength).toBe(32_000);
  });

  it('reads the archive and the words as plain data', () => {
    expect(engineName('Release/whisper-cli.exe')).toBe('whisper-cli.exe');
    expect(engineName('Release/ggml-cpu-haswell.dll')).toBe('ggml-cpu-haswell.dll');
    expect(engineName('Release/libomp140.aarch64.dll')).toBe('libomp140.aarch64.dll');
    expect(engineName('x/libggml-base.so.1.0.0')).toBe('libggml-base.so.1');
    for (const no of ['Release/SDL2.dll', 'x/whisper-server', 'x/libparakeet.so.1.9.6', 'x/'])
      expect(engineName(no)).toBeNull();
    expect(() => readTar(tarEntry('a', 'x'.repeat(600)).subarray(0, 600))).toThrow('Broken tar');
    expect(cleanTranscript(' One.\r\n(music)\n[Music]\n*sighs*\nTwo (really). \n')).toBe('One. Two (really).');
    expect(whisperHint(['Zo\u00eb', 'a\rb', 'Harbor'])).toContain(': Zo\u00eb, Harbor.');
    expect(whisperHint(Array(500).fill('word')).length).toBeLessThan(700);
  });

  it('is used when nothing else is set up, and never in place of a setup or a choice I made', () => {
    const key = conn('oa', 'openai', true);
    const noKey = conn('oa', 'openai', false);
    const none = { engine: null, connectionId: null };
    expect(voiceEngine(none, [], true)).toBe('local');
    expect(voiceEngine(none, [], false)).toBe('connection');
    expect(voiceEngine(none, [key], true)).toBe('connection');
    expect(voiceEngine({ engine: null, connectionId: 'oa' }, [noKey], true)).toBe('connection');
    expect(voiceEngine({ engine: 'local', connectionId: 'oa' }, [key], true)).toBe('local');
    // A connection I picked that broke is said to be broken, not swapped.
    expect(voiceEngine({ engine: 'connection', connectionId: 'oa' }, [], true)).toBe('connection');
    const local = { received: 0, total: 1, error: 'The disk is full.', windows: true };
    expect(localProblem({ ...local, state: 'ready' })).toBeNull();
    expect(localProblem({ ...local, state: 'absent' })).toMatchObject({ at: 'voice-settings' });
    expect(localProblem({ ...local, state: 'removing' })?.message).toContain('being removed');
    expect(localProblem({ ...local, state: 'failed' })?.message).toContain('The disk is full.');
  });
});
