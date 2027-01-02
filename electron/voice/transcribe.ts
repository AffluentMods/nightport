// Speech to text for the message box: what I recorded goes to my own transcription connection
// (OpenAI's gpt-transcribe, or any server that speaks OpenAI's /audio/transcriptions, a local
// Whisper server included) and comes back as text in the box. Nothing is sent until I stop
// recording; nothing is kept. Accuracy comes from the model and from hints: my project and folder
// names, the names of the tools I use, and my own word list. No Electron imports.
import type { Connection } from '../shared/profiles';
import { TransportError, providerFetch, readCapped, type Fetch, type Lookup } from '../providers/http-guard';
import { providerDetail } from '../store/redact';
import { UserError } from '../store/repo';
import { MAX_AUDIO_BYTES, type VoiceMime } from '../shared/voice';

export { MAX_AUDIO_BYTES, VOICE_MIME, type VoiceMime } from '../shared/voice';

/** OpenAI's current file transcription model (2026); a local server takes its own name. */
export const DEFAULT_VOICE_MODEL = 'gpt-transcribe';

/** Words a dictated message to a coding assistant often has, that a transcriber gets wrong. */
export const BASE_WORDS = [
  'Nightport',
  'Claude',
  'Claude Code',
  'ChatGPT',
  'Codex',
  'Gemini',
  'Opus',
  'Sonnet',
  'Haiku',
  'huddle',
  'worktree',
  'repo',
  'commit',
  'Electron',
  'TypeScript',
  'React',
  'Flutter',
  'Dart',
  'Riverpod',
  'npm',
  'GitHub',
  'SSH',
  'SFTP',
  'WSL',
  'Tailscale',
  'Proxmox',
  'Cloudflare',
  'API key',
  'JSON',
  'YAML',
  'APK',
] as const;

const EXT: Record<VoiceMime, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/mp4': 'm4a',
};

/**
 * Keyword hints as the API takes them: one line each, no angle brackets (the API refuses the whole
 * request otherwise), trimmed, at most 80 characters, no repeats, at most 200 in all.
 */
export function keywordsFor(words: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of words) {
    if (/[<>\r\n]/.test(raw)) continue;
    const w = raw.replace(/\s+/g, ' ').trim();
    if (!w || w.length > 80) continue;
    const k = w.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(w);
    if (out.length >= 200) break;
  }
  return out;
}

/** My word list from Settings: one per line (commas also split). */
export function wordsFromText(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/** Where the connection's transcriptions go. */
export function transcriptionUrl(conn: Pick<Connection, 'kind' | 'baseUrl'>): string {
  const base = conn.kind === 'openai' ? (conn.baseUrl ?? 'https://api.openai.com/v1') : conn.baseUrl;
  if (!base) throw new UserError('That connection has no server address.');
  return `${base.replace(/\/+$/, '')}/audio/transcriptions`;
}

/** Whether a model takes the keyword hints field (OpenAI's gpt-transcribe family does). */
const takesKeywords = (model: string) => /^gpt-(live-)?transcribe/.test(model);

const PROMPT =
  'Someone dictating a message to an AI coding assistant. Names of projects, tools, files and commands are common.';

export interface TranscribeRequest {
  url: string;
  key: string | null;
  model: string;
  audio: Uint8Array;
  mime: VoiceMime;
  keywords: string[];
  /** The connection's name, for errors. */
  label: string;
  fetch: Fetch;
  lookup?: Lookup;
  signal?: AbortSignal;
}

/** The form OpenAI's transcription endpoint takes. */
export function transcriptionForm(r: Pick<TranscribeRequest, 'model' | 'audio' | 'mime' | 'keywords'>): FormData {
  const form = new FormData();
  form.append('model', r.model);
  form.append('file', new Blob([new Uint8Array(r.audio)], { type: r.mime }), `speech.${EXT[r.mime]}`);
  if (takesKeywords(r.model)) {
    form.append('prompt', PROMPT);
    for (const k of r.keywords) form.append('keywords[]', k);
  } else {
    // Whisper-style servers take only a short prompt: the words go in it.
    const hint = r.keywords.length ? ` Words that may come up: ${r.keywords.join(', ')}.` : '';
    form.append('prompt', `${PROMPT}${hint}`.slice(0, 800));
  }
  return form;
}

/** Sends the recording; the text it says. */
export async function transcribe(r: TranscribeRequest): Promise<string> {
  if (!r.audio.byteLength) throw new UserError('Nothing was recorded.');
  if (r.audio.byteLength > MAX_AUDIO_BYTES)
    throw new UserError('That recording is over 25 MB. Keep it under about an hour.');
  let res: Response;
  try {
    res = await providerFetch(
      r.fetch,
      r.url,
      {
        method: 'POST',
        headers: r.key ? { authorization: `Bearer ${r.key}` } : {},
        body: transcriptionForm(r),
        signal: r.signal ?? AbortSignal.timeout(180_000),
      },
      r.lookup,
    );
  } catch (e) {
    if (e instanceof TransportError) throw new UserError(e.message);
    if (e instanceof Error && e.name === 'TimeoutError') throw new UserError(`${r.label} took too long to answer.`);
    throw new UserError(`Couldn't reach ${r.label}.`);
  }
  let body = '';
  try {
    body = await readCapped(res, 1024 * 1024);
  } catch {
    throw new UserError(`${r.label} sent back too much.`);
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new UserError(`${r.label} refused the key.`);
    if (res.status === 429) throw new UserError(`${r.label} says too many requests or no credit left. Try again soon.`);
    let detail = '';
    try {
      const m = (JSON.parse(body) as { error?: { message?: unknown } }).error?.message;
      if (typeof m === 'string') detail = providerDetail(m, r.key);
    } catch {
      // Not JSON: the status is enough.
    }
    throw new UserError(`${r.label} couldn't transcribe it (${res.status})${detail ? `: ${detail}` : '.'}`);
  }
  let text: unknown;
  try {
    text = (JSON.parse(body) as { text?: unknown }).text;
  } catch {
    throw new UserError(`${r.label} answered something that isn't a transcription.`);
  }
  if (typeof text !== 'string') throw new UserError(`${r.label} answered something that isn't a transcription.`);
  return text.trim();
}
