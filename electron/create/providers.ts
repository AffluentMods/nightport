// What Create's makers do over the network: ElevenLabs answers with the sound itself; Tripo and Meshy
// start a job, are asked how it is going, and hand out an address for the finished model. Endpoints
// and prices as documented on 22 Dec 2026 (platform.tripo3d.ai, docs.meshy.ai).
import { providerDetail } from '../store/redact';
import { UserError } from '../store/repo';
import type { CreateAssetKind, CreateProvider, PolyTier, ProviderGenerationResult } from './types';

export const PROVIDER_NAMES: Record<CreateProvider, string> = {
  tripo3d: 'Tripo3D',
  meshy: 'Meshy',
  elevenlabs: 'ElevenLabs',
};

/** The longest description each one takes. */
export const PROMPT_MAX: Record<CreateProvider, number> = { tripo3d: 1024, meshy: 800, elevenlabs: 2000 };

/**
 * About what one job costs: a textured Tripo model is 40 credits at $0.01; a Meshy one is 30 credits
 * of a $20 plan with 1,000.
 */
export const ESTIMATE_USD: Record<CreateProvider, number> = { tripo3d: 0.4, meshy: 0.6, elevenlabs: 0.03 };
const MESHY_USD_PER_CREDIT = 0.02;

const TRIPO_API = 'https://openapi.tripo3d.ai/v3';
const TRIPO_MODEL = 'v3.5-20261108';
const MESHY_API = 'https://api.meshy.ai/openapi/v2';

const TRIANGLES: Record<PolyTier, number> = { low_poly: 2000, mid_poly: 6000, high_poly: 18_000 };

const POLL_MS = 5_000;
const POLL_LIMIT_MS = 20 * 60_000;
const REQUEST_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
const MODEL_MAX_BYTES = 200 * 1024 * 1024;
const SOUND_MAX_BYTES = 25 * 1024 * 1024;

/** A job that didn't work out, with what it cost: 0 when it was turned down, null when nobody said. */
export class GenerationError extends Error {
  override name = 'GenerationError';

  constructor(
    message: string,
    readonly chargedUsd: number | null = null,
  ) {
    super(message);
  }
}

export interface GenerationInput {
  provider: CreateProvider;
  assetKind: CreateAssetKind;
  prompt: string;
  polyTier: PolyTier;
  apiKey: string | null;
  /** A job started before (the app closed while it ran): only wait for it, never start another. */
  taskId: string | null;
  /** The provider took the job: its id, to be saved before anything else happens. */
  onTask(id: string): void;
}

export type CreateAdapterFn = (input: GenerationInput) => Promise<ProviderGenerationResult>;

/** The network and the clock, so the tests need neither. */
export interface ProviderIo {
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  now(): number;
}

const realIo: ProviderIo = {
  fetch: (...a) => fetch(...a),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
};

/** What a provider said went wrong. `liveAdapter` takes keys out of it and cuts it to fit a card. */
function reasonIn(body: Json): string | null {
  return str(body.message) ?? str(obj(body.error).message) ?? str(obj(body.detail).message) ?? str(body.detail);
}

function refusal(name: string, status: number, body: Json): string {
  if (status === 401 || status === 403) return `${name} didn't accept the API key. Check it with its button above.`;
  if (status === 402) return `${name} says the account is out of credits.`;
  if (status === 429) return `${name} is taking no more jobs right now. Try again in a few minutes.`;
  const said = reasonIn(body);
  return `${name} turned the request down${said ? `: ${said}` : ` (HTTP ${status}).`}`;
}

const readJson = async (res: Response): Promise<Json> => obj(await res.json().catch(() => null));

/** Sends the one request that can cost money. Turned down means $0; a lost answer means nobody knows. */
async function start(io: ProviderIo, name: string, url: string, headers: Record<string, string>, body: Json) {
  let res: Response;
  try {
    res = await io.fetch(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new GenerationError(`${name} didn't answer. Check your ${name} account before you run this again.`);
  }
  if (res.status >= 400 && res.status < 500)
    throw new GenerationError(refusal(name, res.status, await readJson(res)), 0);
  if (!res.ok)
    throw new GenerationError(
      `${name} had a problem (HTTP ${res.status}). Check your ${name} account before you run this again.`,
    );
  return res;
}

interface Progress {
  state: 'working' | 'done' | 'failed';
  modelUrl?: string | null;
  why?: string | null;
  usd: number | null;
}

/** Asks how a job is going until it ends. A dropped connection or a busy server is asked again. */
async function wait(
  io: ProviderIo,
  name: string,
  url: string,
  headers: Record<string, string>,
  read: (body: Json) => Progress,
): Promise<{ modelUrl: string; usd: number | null }> {
  const until = io.now() + POLL_LIMIT_MS;
  for (;;) {
    let pause = POLL_MS;
    try {
      const res = await io.fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (res.ok) {
        const p = read(await readJson(res));
        if (p.state === 'done') {
          if (!p.modelUrl) throw new GenerationError(`${name} finished but sent no model.`, p.usd);
          return { modelUrl: p.modelUrl, usd: p.usd };
        }
        if (p.state === 'failed')
          throw new GenerationError(`${name} couldn't make it${p.why ? `: ${p.why}` : '.'}`, p.usd);
      } else if (res.status !== 429 && res.status < 500) {
        throw new GenerationError(refusal(name, res.status, await readJson(res)));
      }
      const after = Number(res.headers.get('retry-after'));
      if (Number.isFinite(after) && after > 0) pause = Math.min(Math.max(after * 1000, 1000), 60_000);
    } catch (e) {
      if (e instanceof GenerationError) throw e;
    }
    if (io.now() + pause > until)
      throw new GenerationError(
        `${name} was still working after 20 minutes. Look for the model in your ${name} account.`,
      );
    await io.sleep(pause);
  }
}

/** Reads an answer up to a size, so a wrong address can't fill the memory. */
async function readUpTo(res: Response, max: number, name: string): Promise<Buffer> {
  const tooBig = () => new GenerationError(`${name}'s file is over ${Math.round(max / 1024 / 1024)} MB.`);
  if (Number(res.headers.get('content-length')) > max) throw tooBig();
  const parts: Buffer[] = [];
  let size = 0;
  if (!res.body) return Buffer.alloc(0);
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) throw tooBig();
    parts.push(Buffer.from(chunk));
  }
  return Buffer.concat(parts);
}

/** Fetches the finished model. The address is a public one: the API key never goes with it. */
async function download(io: ProviderIo, name: string, url: string, usd: number | null): Promise<Buffer> {
  const secure = (u: string) => {
    try {
      return new URL(u).protocol === 'https:';
    } catch {
      return false;
    }
  };
  if (!secure(url)) throw new GenerationError(`${name} sent an address that isn't secure.`, usd);
  let last = '';
  for (let tries = 0; tries < 3; tries++) {
    if (tries) await io.sleep(POLL_MS);
    try {
      const res = await io.fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (res.url && !secure(res.url)) throw new GenerationError(`${name} sent an address that isn't secure.`, usd);
      if (!res.ok) {
        last = ` (HTTP ${res.status})`;
        continue;
      }
      const bytes = await readUpTo(res, MODEL_MAX_BYTES, name);
      if (bytes.subarray(0, 4).toString('latin1') !== 'glTF')
        throw new GenerationError(`${name} sent something that isn't a .glb model.`, usd);
      return bytes;
    } catch (e) {
      if (e instanceof GenerationError) throw new GenerationError(e.message, usd);
    }
  }
  throw new GenerationError(
    `${name} made the model, but it couldn't be downloaded${last}. It is in your ${name} account.`,
    usd,
  );
}

/** How many triangles a .glb holds, from its own description of itself; 0 when it can't be read. */
export function glbTriangles(bytes: Buffer): number {
  try {
    const length = bytes.readUInt32LE(12);
    if (bytes.subarray(16, 20).toString('latin1') !== 'JSON') return 0;
    const doc = obj(JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')));
    const accessors = Array.isArray(doc.accessors) ? doc.accessors.map(obj) : [];
    const count = (i: unknown) => (typeof i === 'number' ? (num(accessors[i]?.count) ?? 0) : 0);
    let total = 0;
    for (const mesh of Array.isArray(doc.meshes) ? doc.meshes.map(obj) : [])
      for (const p of Array.isArray(mesh.primitives) ? mesh.primitives.map(obj) : []) {
        if ((p.mode ?? 4) !== 4) continue;
        total += Math.floor((p.indices === undefined ? count(obj(p.attributes).POSITION) : count(p.indices)) / 3);
      }
    return total;
  } catch {
    return 0;
  }
}

async function tripo(io: ProviderIo, input: GenerationInput, apiKey: string): Promise<ProviderGenerationResult> {
  const headers = { Authorization: `Bearer ${apiKey}` };
  let id = input.taskId;
  if (!id) {
    const res = await start(io, 'Tripo3D', `${TRIPO_API}/generation/text-to-model`, headers, {
      prompt: input.prompt,
      model: TRIPO_MODEL,
      face_limit: TRIANGLES[input.polyTier],
    });
    const body = await readJson(res);
    if (num(body.code)) throw new GenerationError(refusal('Tripo3D', 400, body), 0);
    id = str(obj(body.data).task_id);
    if (!id)
      throw new GenerationError('Tripo3D gave no job number. Check your Tripo3D account before you run this again.');
    input.onTask(id);
  }
  const { modelUrl, usd } = await wait(
    io,
    'Tripo3D',
    `${TRIPO_API}/tasks/${encodeURIComponent(id)}`,
    headers,
    (body) => {
      const d = obj(body.data);
      const status = str(d.status)?.toLowerCase() ?? '';
      const cost = num(d.cost_amount);
      if (status === 'success') return { state: 'done', modelUrl: str(obj(d.output).model_url), usd: cost };
      if (['failed', 'cancelled', 'banned', 'expired'].includes(status))
        return { state: 'failed', why: str(d.error_message), usd: cost };
      return { state: 'working', usd: null };
    },
  );
  const bytes = await download(io, 'Tripo3D', modelUrl, usd);
  return {
    bytes,
    extension: '.glb',
    actualUsd: usd ?? ESTIMATE_USD.tripo3d,
    triangles: glbTriangles(bytes),
    license: 'Tripo3D Paid Commercial',
  };
}

async function meshy(io: ProviderIo, input: GenerationInput, apiKey: string): Promise<ProviderGenerationResult> {
  const headers = { Authorization: `Bearer ${apiKey}` };
  let id = input.taskId;
  if (!id) {
    const res = await start(io, 'Meshy', `${MESHY_API}/text-to-3d`, headers, {
      prompt: input.prompt,
      texture_model: 'meshy-7',
      should_remesh: true,
      target_polycount: TRIANGLES[input.polyTier],
    });
    const body = await readJson(res);
    id = str(body.id) ?? str(body.result);
    if (!id) throw new GenerationError('Meshy gave no job number. Check your Meshy account before you run this again.');
    input.onTask(id);
  }
  const { modelUrl, usd } = await wait(io, 'Meshy', `${MESHY_API}/tasks/${encodeURIComponent(id)}`, headers, (body) => {
    const status = str(body.status)?.toUpperCase() ?? '';
    const credits = num(body.consumed_credits);
    const cost = credits === null ? null : Number((credits * MESHY_USD_PER_CREDIT).toFixed(4));
    if (status === 'SUCCEEDED')
      return { state: 'done', modelUrl: str(obj(obj(body.output).model_urls).glb), usd: cost };
    if (['FAILED', 'CANCELED', 'CANCELLED', 'EXPIRED'].includes(status))
      return { state: 'failed', why: str(obj(body.task_error).message), usd: cost };
    return { state: 'working', usd: null };
  });
  const bytes = await download(io, 'Meshy', modelUrl, usd);
  return {
    bytes,
    extension: '.glb',
    actualUsd: usd ?? ESTIMATE_USD.meshy,
    triangles: glbTriangles(bytes),
    license: 'Meshy Paid Commercial',
  };
}

async function elevenlabs(io: ProviderIo, input: GenerationInput, apiKey: string): Promise<ProviderGenerationResult> {
  const res = await start(
    io,
    'ElevenLabs',
    'https://api.elevenlabs.io/v1/sound-generation',
    { 'xi-api-key': apiKey },
    {
      text: input.prompt,
      duration_seconds: 3.0,
    },
  );
  const bytes = await readUpTo(res, SOUND_MAX_BYTES, 'ElevenLabs');
  if (bytes.length === 0) throw new GenerationError('ElevenLabs sent an empty sound.');
  return {
    bytes,
    extension: '.mp3',
    actualUsd: ESTIMATE_USD.elevenlabs,
    license: 'ElevenLabs BYO (project-only, not for sound pack resale)',
  };
}

/** Makes one asset with my own key, over the network. */
export function liveAdapter(io: ProviderIo = realIo): CreateAdapterFn {
  return async (input) => {
    const name = PROVIDER_NAMES[input.provider];
    if (!input.apiKey) throw new UserError(`Add your ${name} API key first, with its button at the top of Create.`);
    try {
      if (input.provider === 'tripo3d') return await tripo(io, input, input.apiKey);
      if (input.provider === 'meshy') return await meshy(io, input, input.apiKey);
      return await elevenlabs(io, input, input.apiKey);
    } catch (e) {
      if (!(e instanceof GenerationError)) throw e;
      throw new GenerationError(providerDetail(e.message, input.apiKey, 240), e.chargedUsd);
    }
  };
}
