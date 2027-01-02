// A key somebody pastes: whose it is, whether it works, and then kept the way every key here is (secrets.ts, encrypted
// by the system). It is tested before it is kept. The key is in no log, no error and no command line: the test sends
// it in a header, to its owner's own address. No Electron imports.
import { checkProblem, KEY_REFUSED } from '../shared/check-reasons';
import { keyForm, type KeyOwner, suggestedModel } from '../shared/ai-keys';
import type { Connection, PublicConnectionKind } from '../shared/profiles';
import type { AddKeyResult, AiCause, HelloResult } from '../shared/sign-in';
import type { CatalogModel } from '../providers/api-catalog';
import type { ApiTarget } from '../providers/api-chat';
import type { Provider, ProviderSession } from '../providers/types';
import { checkBaseUrl } from '../store/profiles';
import { HELLO_MS } from './service';
import { causeOf, problemFor } from './problems';

export interface KeyDeps {
  connections(): Connection[];
  /** The key that is kept for one of them, to see whether this one is here already. */
  keyOf(id: string): string | null;
  /** Keeps the connection with its key, both or neither. */
  add(input: { kind: PublicConnectionKind; label: string; baseUrl: string | null }, key: string): Connection;
  /** Puts a tested key in the place of the one a connection has, with its name and address: all of it or nothing. */
  change(id: string, input: { label?: string; baseUrl?: string | null }, key: string): Connection;
  /** Notes what the test said on the connection. */
  checked(id: string, ok: boolean, detail: string): Connection;
  /** The models the key can use; an error in Nightport's own words when it can't. */
  models(conn: Pick<Connection, 'kind' | 'baseUrl'>, key: string): Promise<CatalogModel[]>;
}

export interface AddKeyInput {
  key: string;
  /** Said by the person, when the key's form doesn't. */
  kind?: PublicConnectionKind;
  baseUrl?: string | null;
  label?: string;
  /** Keep it although the test couldn't be made. */
  untested?: boolean;
  /** The connection whose key this one takes the place of, once it is tested. Until then that one keeps its own. */
  replaces?: string;
}

const OWNERS: Record<PublicConnectionKind, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  'openai-compatible': 'the service',
  ollama: 'Ollama',
};

/** A server of my own takes whatever key it likes; a company's key is its own. */
const sameCompany = (c: Pick<Connection, 'kind' | 'baseUrl'>, o: KeyOwner): boolean =>
  c.kind === o.kind
    ? c.kind !== 'openai-compatible' || c.baseUrl === o.baseUrl || !KNOWN_ADDRESS.test(c.baseUrl ?? '')
    : c.baseUrl !== null && !KNOWN_ADDRESS.test(c.baseUrl);
const KNOWN_ADDRESS = /^https:\/\/(openrouter\.ai|api\.groq\.com|api\.x\.ai)\//;
const ownerOf = (c: Pick<Connection, 'kind' | 'label'>): string =>
  c.kind === 'openai-compatible' || c.kind === 'ollama' ? c.label : OWNERS[c.kind as PublicConnectionKind];

export async function addKey(d: KeyDeps, input: AddKeyInput): Promise<AddKeyResult> {
  const form = keyForm(input.key);
  if (form.is === 'other')
    return {
      ok: false,
      why: 'not-a-key',
      mayKeep: false,
      problem: {
        cause: 'key-refused',
        title: 'That is not a key',
        text: form.what === 'empty' ? 'Paste the key into the field.' : `This is ${form.what}.`,
        step: 'check-key',
        button: 'Check the key',
      },
    };
  const old = input.replaces ? d.connections().find((c) => c.id === input.replaces) : undefined;
  if (input.replaces && !old)
    return {
      ok: false,
      why: 'failed',
      mayKeep: false,
      problem: {
        cause: 'unknown',
        title: 'That key is gone',
        text: 'It was removed meanwhile. Add the new one with Add a key.',
        step: 'check-key',
        button: 'Close',
      },
    };
  // Another company's key would turn every AI on this one into something else.
  if (old && form.is === 'key' && !sameCompany(old, form.owner))
    return {
      ok: false,
      why: 'failed',
      mayKeep: false,
      problem: {
        cause: 'key-refused',
        title: `This is a key from ${form.owner.name}`,
        text: `The one you are changing is from ${ownerOf(old)}. Add this one as a new key instead.`,
        step: 'check-key',
        button: 'Check the key',
      },
    };
  const whose: KeyOwner | null = old
    ? {
        name: ownerOf(old),
        kind: old.kind as PublicConnectionKind,
        baseUrl: input.baseUrl === undefined ? old.baseUrl : input.baseUrl,
      }
    : input.kind
      ? { name: OWNERS[input.kind], kind: input.kind, baseUrl: input.baseUrl ?? null }
      : form.is === 'key'
        ? form.owner
        : null;
  if (!whose)
    return {
      ok: false,
      why: 'whose',
      mayKeep: false,
      problem: {
        cause: 'unknown',
        title: 'Whose key is this?',
        text: 'It looks like a key, but not whose. Pick the company you got it from.',
        step: 'check-key',
        button: 'Pick the company',
      },
    };

  const { key } = form;
  // Before the key goes anywhere: an address with a name, a password or a question in it is none.
  let owner: KeyOwner;
  try {
    owner = { ...whose, baseUrl: checkBaseUrl(whose.kind, whose.baseUrl) };
  } catch (e) {
    return {
      ok: false,
      why: 'failed',
      mayKeep: false,
      problem: {
        cause: 'unknown',
        title: 'That address does not work',
        text: e instanceof Error ? e.message : 'Look at the address again.',
        step: 'check-key',
        button: 'Change the address',
      },
    };
  }
  const here = old
    ? undefined
    : d
        .connections()
        .find((c) => c.kind === owner.kind && (c.baseUrl ?? null) === owner.baseUrl && d.keyOf(c.id) === key);
  const keep = () =>
    old
      ? d.change(old.id, { ...(input.label?.trim() ? { label: input.label.trim() } : {}), baseUrl: owner.baseUrl }, key)
      : (here ??
        d.add({ kind: owner.kind, label: input.label?.trim() || `${owner.name} key`, baseUrl: owner.baseUrl }, key));

  let models: CatalogModel[];
  try {
    models = await d.models(owner, key);
  } catch (e) {
    const detail = e instanceof Error ? e.message : '';
    const why = checkProblem(detail);
    if (input.untested && detail !== KEY_REFUSED) {
      const connection = d.checked(keep().id, false, detail);
      return { ok: true, connection, owner: owner.name, suggested: null, models: [], already: !!here };
    }
    const cause: AiCause =
      why === 'key'
        ? 'key-refused'
        : why === 'unreachable'
          ? 'no-network'
          : why === 'slow'
            ? 'too-slow'
            : causeOf(detail);
    return {
      ok: false,
      why: 'failed',
      mayKeep: why !== 'key',
      problem: problemFor(cause, 'key', owner.name),
    };
  }
  const connection = d.checked(keep().id, true, `Works: ${models.length} models`);
  return {
    ok: true,
    connection,
    owner: owner.name,
    suggested: suggestedModel(
      owner.kind,
      models.map((m) => m.id),
    ),
    models: models.map(({ id, name }) => ({ id, name })),
    already: !!here,
  };
}

/** The same hello to a model on a key, asked the way a chat asks it. */
export function helloOnKey(
  provider: Pick<Provider, 'start'>,
  target: ApiTarget,
  prompt: string,
  cwd: string,
  limitMs = HELLO_MS,
): Promise<HelloResult> {
  const began = Date.now();
  return new Promise((resolve) => {
    let session: ProviderSession | null = null;
    let over = false;
    let answer = '';
    let error: string | null = null;
    const finish = (cause: AiCause | null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      session?.close();
      resolve(
        cause === null
          ? { ok: true, answer: answer.replace(/\s+/g, ' ').trim().slice(0, 400), ms: Date.now() - began }
          : { ok: false, problem: problemFor(cause, 'key', target.label) },
      );
    };
    const timer = setTimeout(() => finish('unknown'), limitMs);
    try {
      session = provider.start({
        cwd,
        permissionMode: 'default',
        denyRules: [],
        readOnly: true,
        lookOnly: true,
        scope: { projectId: 0, chatId: 0 },
        preamble: '',
        api: target,
        onEvent: (e) => {
          if (e.kind === 'message') answer += e.text;
          else if (e.kind === 'error') error = e.message;
          else if (e.kind === 'done') finish(answer.trim() && !e.isError ? null : keyCause(error ?? ''));
        },
      });
      session.send(prompt, 'hello');
    } catch (e) {
      finish(keyCause(e instanceof Error ? e.message : ''));
    }
  });
}

/** The same real hello to the local free AI (Ollama), asked the way a chat asks it. Never makes up an answer. */
export function helloOnFreeAi(
  provider: Pick<Provider, 'start'>,
  prompt: string,
  cwd: string,
  // Without a large graphics card the first answer can take minutes.
  limitMs = 300_000,
): Promise<HelloResult> {
  const began = Date.now();
  return new Promise((resolve) => {
    let session: ProviderSession | null = null;
    let over = false;
    let answer = '';
    let error: string | null = null;
    const finish = (cause: AiCause | null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      session?.close();
      const text = answer.replace(/\s+/g, ' ').trim().slice(0, 400);
      resolve(
        cause === null && text
          ? { ok: true, answer: text, ms: Date.now() - began }
          : { ok: false, problem: problemFor(cause ?? 'unknown', 'hello', 'Your private AI') },
      );
    };
    const timer = setTimeout(() => finish('unknown'), limitMs);
    try {
      session = provider.start({
        cwd,
        permissionMode: 'default',
        denyRules: [],
        readOnly: true,
        lookOnly: true,
        scope: { projectId: 0, chatId: 0 },
        preamble: '',
        onEvent: (e) => {
          if (e.kind === 'message') answer += e.text;
          else if (e.kind === 'error') error = e.message;
          else if (e.kind === 'done') finish(answer.trim() && !e.isError ? null : freeAiCause(error ?? ''));
        },
      });
      session.send(prompt, 'hello');
    } catch (e) {
      finish(freeAiCause(e instanceof Error ? e.message : ''));
    }
  });
}

const freeAiCause = (said: string): AiCause =>
  /isn't reachable|ECONNREFUSED|ENOTFOUND|fetch failed/i.test(said) ? 'no-network' : 'unknown';

/** From the sentences the key's own engine says (providers/api-chat.ts). */
const keyCause = (said: string): AiCause =>
  / refused the key/.test(said)
    ? 'key-refused'
    : /^Couldn't (reach|find) /.test(said)
      ? 'no-network'
      : / says too many requests/.test(said)
        ? 'used-up'
        : 'unknown';
