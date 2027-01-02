// Images from Gemini (Google's "Nano Banana" models) through the Gemini API, with the user's API key.
// The key comes from Google AI Studio and needs billing on: image models have no free tier. It is
// read from the safeStorage store only for a request and sent only to generativelanguage.googleapis.com,
// in the x-goog-api-key header (never in a URL), with redirects refused. No Electron imports.
import { providerDetail } from '../store/redact';
import { UserError } from '../store/repo';

/** Read by me and by a model, when Gemini can't make it on the plan either (plan-images.ts). */
export const NO_IMAGE_KEY =
  'There is no Gemini API key. In a chat, make_image and /image need none: signed in to Gemini (Settings, Your AIs), ' +
  'they use your Google plan. Or add a key in Settings, Extra tools.';

export const GEMINI_API = 'https://generativelanguage.googleapis.com';

export const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-nano-banana-2.1';
/** What a Gemini API key looks like: no spaces, nothing exotic. */
export const GEMINI_KEY = /^[A-Za-z0-9_.-]{20,200}$/;

/** Google's price per 1K image, in US dollars (pricing page, 2026-11). An estimate: Google bills it. */
const PRICE: [RegExp, number][] = [
  [/pro/i, 0.134],
  [/./, 0.0336],
];
export const imagePrice = (model: string) => PRICE.find(([re]) => re.test(model))![1];

/** Aspect ratios both makers accept, by the words a model or I might use. */
export const ASPECTS = ['1:1', '4:3', '3:4', '16:9', '9:16'] as const;
export type Aspect = (typeof ASPECTS)[number];

interface Part {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
}

interface Reply {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
}

export interface GeminiImagesDeps {
  key(): string | null;
  model(): string;
  fetch?: typeof fetch;
}

export class GeminiImages {
  constructor(private readonly deps: GeminiImagesDeps) {}

  hasKey(): boolean {
    return this.deps.key() !== null;
  }

  private async call(route: string, init: RequestInit = {}): Promise<Response> {
    const key = this.deps.key();
    if (!key) throw new UserError(NO_IMAGE_KEY);
    return (this.deps.fetch ?? fetch)(`${GEMINI_API}${route}`, {
      ...init,
      redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      signal: init.signal ?? AbortSignal.timeout(120_000),
    });
  }

  /**
   * The image models this key can use, newest names first. Google names them "...-image" or, lately,
   * "nano-banana-...", so both count.
   */
  async models(): Promise<string[]> {
    const r = await this.call('/v1beta/models?pageSize=1000');
    if (!r.ok) throw await refusal(r, this.deps.key());
    const body = (await r.json()) as { models?: { name?: string; supportedGenerationMethods?: string[] }[] };
    return (body.models ?? [])
      .filter(
        (m) => /image|banana/i.test(m.name ?? '') && (m.supportedGenerationMethods ?? []).includes('generateContent'),
      )
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort()
      .reverse();
  }

  /** One image from a prompt. */
  async generate(o: { prompt: string; aspect: Aspect; signal?: AbortSignal }): Promise<{
    bytes: Buffer;
    mime: string;
    model: string;
    costUsd: number;
  }> {
    const model = this.deps.model();
    const body = JSON.stringify({
      contents: [{ parts: [{ text: o.prompt }] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: o.aspect, imageSize: '1K' },
      },
    });
    const route = (v: string) => `/${v}/models/${encodeURIComponent(model)}:generateContent`;
    let r = await this.call(route('v1'), { method: 'POST', body, signal: o.signal });
    // Some models are only on v1beta.
    if (r.status === 404) r = await this.call(route('v1beta'), { method: 'POST', body, signal: o.signal });
    if (!r.ok) throw await refusal(r, this.deps.key());
    const reply = (await r.json()) as Reply;
    const parts = reply.candidates?.[0]?.content?.parts ?? [];
    // Thinking models can send draft images marked as thoughts first; the answer is the last real one.
    const image = parts.filter((p) => !p.thought && (p.inlineData?.data || p.inline_data?.data)).at(-1);
    if (!image) {
      const why =
        reply.promptFeedback?.blockReason ??
        reply.candidates?.[0]?.finishReason ??
        parts.find((p) => p.text)?.text?.slice(0, 200) ??
        'no reason given';
      throw new UserError(`Gemini didn't make an image (${why}).`);
    }
    const data = image.inlineData?.data ?? image.inline_data?.data ?? '';
    const mime = image.inlineData?.mimeType ?? image.inline_data?.mime_type ?? 'image/png';
    return { bytes: Buffer.from(data, 'base64'), mime, model, costUsd: imagePrice(model) };
  }
}

/** An error in words, without the key, should the answer hold it. */
async function refusal(r: Response, key: string | null): Promise<UserError> {
  let detail = '';
  try {
    const body = (await r.json()) as Reply;
    const said = body.error?.message;
    if (typeof said === 'string') detail = providerDetail(said, key);
  } catch {
    // not JSON
  }
  if (r.status === 400 && /api key/i.test(detail))
    return new UserError('Gemini refused the API key. Check it in Settings, Extra tools.');
  if (r.status === 401 || r.status === 403)
    return new UserError(`Gemini refused the request (${r.status}). ${detail}`.trim());
  if (r.status === 429)
    return new UserError(
      "Gemini says the key is over its quota, or billing isn't on for it (image models have no free tier).",
    );
  return new UserError(`Gemini answered ${r.status}. ${detail}`.trim());
}
