// What a connection can reach: its models, and whether it works at all (a list call is the
// cheapest real check: it proves the address and the key without spending tokens). Plain fetch,
// no SDKs, so it is tested with a fake fetch. No Electron imports.
import type { Connection } from '../shared/profiles';
import { TransportError, discard, providerFetch, readCapped, type Fetch, type Lookup } from './http-guard';

export interface CatalogModel {
  id: string;
  name: string;
  contextMax?: number;
}

/** A model list is never bigger than this. */
const MAX_CATALOG_BYTES = 4 * 1024 * 1024;

/** Where each API kind lists its models, and how it wants the key. */
export function catalogRequest(
  conn: Pick<Connection, 'kind' | 'baseUrl'>,
  key: string | null,
): { url: string; headers: Record<string, string> } | null {
  const bearer: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
  switch (conn.kind) {
    case 'anthropic':
      return {
        url: 'https://api.anthropic.com/v1/models?limit=100',
        headers: { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' },
      };
    case 'openai':
      return { url: `${conn.baseUrl ?? 'https://api.openai.com/v1'}/models`, headers: bearer };
    case 'gemini':
      // Gemini's OpenAI-compatible endpoint: one adapter serves OpenAI, OpenRouter, Ollama and Gemini.
      return { url: 'https://generativelanguage.googleapis.com/v1beta/openai/models', headers: bearer };
    case 'openai-compatible':
      return { url: `${conn.baseUrl}/models`, headers: bearer };
    case 'ollama':
      return { url: `${conn.baseUrl ?? 'http://127.0.0.1:11434'}/api/tags`, headers: {} };
    default:
      // Subscription connections have no list to call: they use the sign-in of the tool itself.
      return null;
  }
}

/** The models in a list reply, whichever shape the kind answers in. */
export function parseCatalog(kind: Connection['kind'], body: unknown): CatalogModel[] {
  const b = body as { data?: unknown; models?: unknown };
  if (kind === 'ollama') {
    const list = Array.isArray(b.models) ? (b.models as { name?: unknown; model?: unknown }[]) : [];
    return list
      .map((m) => String(m.model ?? m.name ?? ''))
      .filter(Boolean)
      .map((id) => ({ id, name: id }));
  }
  const list = Array.isArray(b.data) ? (b.data as Record<string, unknown>[]) : [];
  return list
    .map((m) => {
      const id = String(m.id ?? '').replace(/^models\//, '');
      const name = typeof m.display_name === 'string' ? m.display_name : typeof m.name === 'string' ? m.name : id;
      const ctx = typeof m.context_length === 'number' ? m.context_length : undefined;
      return { id, name, ...(ctx ? { contextMax: ctx } : {}) };
    })
    .filter((m) => m.id);
}

/**
 * A short reason for a failed check, in our own words only: the provider's reply is never kept,
 * shown or sent to a phone (a misconfigured proxy can echo the key in it).
 */
export function failureText(status: number): string {
  return status === 401 || status === 403
    ? 'the key was refused'
    : status === 404
      ? 'nothing at that address'
      : status === 429
        ? 'too many requests (rate limit or out of credit)'
        : `error ${status}`;
}

export async function listModels(
  conn: Pick<Connection, 'kind' | 'baseUrl'>,
  key: string | null,
  fetchImpl: Fetch = fetch,
  timeoutMs = 15_000,
  lookup?: Lookup,
): Promise<CatalogModel[]> {
  const req = catalogRequest(conn, key);
  if (!req) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await providerFetch(fetchImpl, req.url, { headers: req.headers, signal: ctrl.signal }, lookup);
    if (!res.ok) {
      discard(res);
      throw new CatalogError(failureText(res.status));
    }
    let body: unknown;
    try {
      body = JSON.parse(await readCapped(res, MAX_CATALOG_BYTES));
    } catch (e) {
      throw new CatalogError(
        e instanceof TransportError ? 'the model list was too large' : "the reply wasn't a model list",
      );
    }
    return parseCatalog(conn.kind, body).sort((a, b) => a.id.localeCompare(b.id));
  } catch (e) {
    if (ctrl.signal.aborted) throw new CatalogError('no answer within 15 seconds');
    if (e instanceof CatalogError) throw e;
    if (e instanceof TransportError) throw new CatalogError(e.message.replace(/\.$/, ''));
    // The network's own message can carry addresses or more: a plain reason instead.
    throw new CatalogError("couldn't reach it");
  } finally {
    clearTimeout(timer);
  }
}

/** A failed model list, with a reason in our own words. */
export class CatalogError extends Error {}
