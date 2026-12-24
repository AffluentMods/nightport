import { describe, expect, it } from 'vitest';
import {
  keywordsFor,
  transcribe,
  transcriptionForm,
  transcriptionUrl,
  wordsFromText,
  type TranscribeRequest,
} from '../../electron/voice/transcribe';
import { getVoice, setVoice, voiceConnection, voiceProblem } from '../../electron/voice/settings';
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
    expect(getVoice(store)).toEqual({ connectionId: null, model: 'gpt-transcribe', words: '' });
    setVoice(store, { connectionId: 'x', model: '  ', words: 'Skylark' });
    expect(getVoice(store)).toEqual({ connectionId: 'x', model: 'gpt-transcribe', words: 'Skylark' });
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
