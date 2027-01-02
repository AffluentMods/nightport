import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../electron/log';
import { BUILTIN_WORKFLOW } from '../../electron/local-ai/builtin-workflow';
import { Comfy, checkWorkflow, findComfy, patchWorkflow } from '../../electron/local-ai/comfy';
import { fakeLocalFetch } from '../../electron/local-ai/fake';
import { GEMINI_KEY, GeminiImages } from '../../electron/local-ai/gemini-images';
import { ASK_LOCAL_DEF, askLocal } from '../../electron/local-ai/ask';
import { NoPlanPicture, type PlanImages } from '../../electron/local-ai/plan-images';
import { LocalAi, imageFileName, madeImageText } from '../../electron/local-ai/service';
import { handle, toolsFor, type ServerState } from '../../electron/memory/stdio-server';
import { MAKE_IMAGE_TOOL, runTier2Tool, tier2ToolsFor, type Tier2ToolDeps } from '../../electron/providers/tier2';
import { Operator } from '../../electron/router/operator';
import { Router } from '../../electron/router/router';
import { openDatabase } from '../../electron/store/db';
import { Handoffs } from '../../electron/store/handoffs';
import { History } from '../../electron/store/history';
import { Store, UserError } from '../../electron/store/repo';
import { Tiers } from '../../electron/store/tiers';

// Tier 1's local model doing quick jobs for Claude and Codex, and images from Gemini or ComfyUI on
// this PC, saved in the chat's own folder. Everything here runs against stand-ins, offline.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const KEY = 'AIzaFakeKeyForTests_0123456789abcdefghij';

describe('ComfyUI workflows', () => {
  it('fills in the prompt, size, seed and file prefix, and leaves the original alone', () => {
    const wf = patchWorkflow(BUILTIN_WORKFLOW, {
      prompt: 'a lighthouse',
      width: 1152,
      height: 864,
      seed: 42,
      prefix: 'nightport/image',
    });
    expect(wf['5']!.inputs.prompt).toBe('a lighthouse');
    expect(wf['6']!.inputs).toMatchObject({ width: 1152, height: 864 });
    expect(wf['11']!.inputs.noise_seed).toBe(42);
    expect(wf['9']!.inputs.filename_prefix).toBe('nightport/image');
    expect(BUILTIN_WORKFLOW['5']!.inputs.prompt).toBe('');
  });

  it('accepts only an API export with a POSITIVE node, a size and a Save Image node', () => {
    expect(checkWorkflow(structuredClone(BUILTIN_WORKFLOW))).toBeTruthy();
    expect(() => checkWorkflow({ nodes: [], links: [] })).toThrow(/API-format/);
    const untitled = structuredClone(BUILTIN_WORKFLOW);
    delete untitled['5']!._meta;
    expect(() => checkWorkflow(untitled)).toThrow(/POSITIVE/);
    const unsaved = structuredClone(BUILTIN_WORKFLOW);
    delete unsaved['9'];
    expect(() => checkWorkflow(unsaved)).toThrow(/Save Image/);
  });

  it('finds the portable build by its launcher, in the folder or the one inside it', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'nightport-comfy-'));
    const portable = path.join(root, 'ComfyUI_windows_portable');
    mkdirSync(path.join(portable, 'python_embeded'), { recursive: true });
    mkdirSync(path.join(portable, 'ComfyUI'), { recursive: true });
    expect(findComfy([root])).toBeNull();
    writeFileSync(path.join(portable, 'python_embeded', 'python.exe'), '');
    writeFileSync(path.join(portable, 'ComfyUI', 'main.py'), '');
    expect(findComfy([path.join(root, 'nowhere'), root])).toBe(portable);
  });
});

describe('ComfyUI', () => {
  const portable = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nightport-portable-'));
    mkdirSync(path.join(dir, 'python_embeded'));
    mkdirSync(path.join(dir, 'ComfyUI'));
    writeFileSync(path.join(dir, 'python_embeded', 'python.exe'), '');
    writeFileSync(path.join(dir, 'ComfyUI', 'main.py'), '');
    return dir;
  };

  it('uses a ComfyUI that is already running, and never stops one it did not start', async () => {
    const spawn = vi.fn();
    const comfy = new Comfy({
      config: () => ({ folder: null, workflow: null }),
      builtIn: BUILTIN_WORKFLOW,
      log,
      fetch: fakeLocalFetch(),
      spawn: spawn as never,
    });
    const r = await comfy.generate({ prompt: 'a lighthouse', width: 1024, height: 1024 });
    expect(r.mime).toBe('image/png');
    expect(r.bytes.subarray(1, 4).toString()).toBe('PNG');
    expect(spawn).not.toHaveBeenCalled();
    expect((await comfy.status()).ours).toBe(false);
  });

  it('starts the portable build on 127.0.0.1 when it is not running, and stops it after idling', async () => {
    const real = fakeLocalFetch();
    let up = false;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (!up && String(input).endsWith('/system_stats')) throw new Error('connection refused');
      return real(input, init);
    };
    const child = { exitCode: null as number | null, kill: vi.fn(), on: vi.fn() };
    const spawn = vi.fn(() => {
      up = true;
      return child;
    });
    const folder = portable();
    const comfy = new Comfy({
      config: () => ({ folder, workflow: null }),
      builtIn: BUILTIN_WORKFLOW,
      log,
      fetch,
      spawn: spawn as never,
      idleStopMs: 20,
    });
    await comfy.generate({ prompt: 'a harbor', width: 1024, height: 1024 });
    expect(spawn).toHaveBeenCalledTimes(1);
    const [exe, args, opts] = spawn.mock.calls[0] as unknown as [string, string[], { cwd: string }];
    expect(exe).toBe(path.join(folder, 'python_embeded', 'python.exe'));
    expect(args).toEqual(expect.arrayContaining(['--listen', '127.0.0.1', '--port', '8188', '--disable-auto-launch']));
    expect(opts.cwd).toBe(folder);
    await vi.waitFor(() => expect(child.kill).toHaveBeenCalled());
  });

  it("says where to set it up when it isn't running and has no folder", async () => {
    const comfy = new Comfy({
      config: () => ({ folder: null, workflow: null }),
      builtIn: BUILTIN_WORKFLOW,
      log,
      fetch: async () => {
        throw new Error('connection refused');
      },
    });
    await expect(comfy.generate({ prompt: 'x', width: 64, height: 64 })).rejects.toThrow(
      /Choose its folder in Settings/,
    );
  });
});

describe('Gemini images', () => {
  it('sends the key in a header to Google only, and returns the image', async () => {
    const calls: { url: string; key: string | null; redirect?: string }[] = [];
    const real = fakeLocalFetch();
    const fetch: typeof globalThis.fetch = async (input, init) => {
      calls.push({
        url: String(input),
        key: new Headers(init?.headers).get('x-goog-api-key'),
        redirect: init?.redirect,
      });
      return real(input, init);
    };
    const g = new GeminiImages({ key: () => KEY, model: () => 'gemini-nano-banana-2.1', fetch });
    const r = await g.generate({ prompt: 'a lighthouse', aspect: '16:9' });
    expect(r.mime).toBe('image/png');
    expect(r.costUsd).toBeGreaterThan(0.03);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1/models/gemini-nano-banana-2.1:generateContent',
    );
    expect(calls[0]!.url).not.toContain(KEY);
    expect(calls[0]!.key).toBe(KEY);
    expect(calls[0]!.redirect).toBe('error');
  });

  it('tries v1beta when v1 has no such model', async () => {
    const urls: string[] = [];
    const real = fakeLocalFetch();
    const fetch: typeof globalThis.fetch = async (input, init) => {
      urls.push(String(input));
      if (String(input).includes('/v1/')) return new Response('{}', { status: 404 });
      return real(input, init);
    };
    const g = new GeminiImages({ key: () => KEY, model: () => 'gemini-3-pro-image', fetch });
    const r = await g.generate({ prompt: 'x', aspect: '1:1' });
    expect(urls.map((u) => u.split('/models/')[0])).toEqual([
      'https://generativelanguage.googleapis.com/v1',
      'https://generativelanguage.googleapis.com/v1beta',
    ]);
    expect(r.costUsd).toBeGreaterThan(0.1);
  });

  it('says what went wrong in words: a bad key, no billing, a blocked prompt, no key', async () => {
    const say = (status: number, body: unknown) =>
      new GeminiImages({
        key: () => KEY,
        model: () => 'm',
        fetch: async () => new Response(JSON.stringify(body), { status }),
      }).generate({ prompt: 'x', aspect: '1:1' });
    await expect(say(400, { error: { message: 'API key not valid.' } })).rejects.toThrow(/refused the API key/);
    await expect(say(429, { error: { message: 'quota' } })).rejects.toThrow(/billing/);
    await expect(say(500, { error: { message: `got x-goog-api-key: ${KEY}` } })).rejects.toThrow(
      'Gemini answered 500. got x-goog-api-key: [REDACTED]',
    );
    await expect(say(200, { promptFeedback: { blockReason: 'SAFETY' } })).rejects.toThrow(
      "Gemini didn't make an image (SAFETY)",
    );
    await expect(
      new GeminiImages({ key: () => null, model: () => 'm' }).generate({ prompt: 'x', aspect: '1:1' }),
    ).rejects.toThrow(/no Gemini API key/i);
  });

  it('lists only the image models the key can use', async () => {
    const g = new GeminiImages({ key: () => KEY, model: () => 'm', fetch: fakeLocalFetch() });
    expect(await g.models()).toEqual(['gemini-nano-banana-2.1', 'gemini-3-pro-image']);
  });

  it('takes a key from AI Studio and refuses a paste with spaces', () => {
    expect(GEMINI_KEY.test(KEY)).toBe(true);
    expect(GEMINI_KEY.test('AIza with spaces in it 0123456789')).toBe(false);
  });
});

describe('local AI and images', () => {
  let db: DatabaseSync;
  let store: Store;
  let history: History;
  let dir: string;
  let chatId: number;
  let projectId: number;
  let geminiKey: string | null;
  const now = new Date(2026, 10, 19, 15, 30, 5);

  const make = (plan?: PlanImages) =>
    new LocalAi({
      plan,
      store,
      db,
      history,
      log,
      comfy: new Comfy({
        config: () => ({ folder: null, workflow: null }),
        builtIn: BUILTIN_WORKFLOW,
        log,
        fetch: fakeLocalFetch(),
      }),
      gemini: new GeminiImages({
        key: () => geminiKey,
        model: () => 'gemini-nano-banana-2.1',
        fetch: fakeLocalFetch(),
      }),
      chatFolder: (id) => path.join(dir, `chat-${id}`),
      localModel: async () => 'fake-local',
      detectComfy: () => 'C:\\ComfyUI\\ComfyUI_windows_portable',
      fetch: fakeLocalFetch(),
      now: () => now,
    });

  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new Store(db);
    history = new History(db);
    dir = mkdtempSync(path.join(os.tmpdir(), 'nightport-images-'));
    projectId = store.addProject('C:\\code\\demo', 'demo').id;
    chatId = store.createChat(projectId, 'A', 'claude').id;
    geminiKey = KEY;
  });
  afterEach(() => db.close());

  it("saves an image in the chat's artifacts folder and counts it in usage", async () => {
    const ai = make();
    const m = await ai.makeImage({ chatId, prompt: 'A lighthouse, at night!', aspect: '16:9', by: 'affluent' });
    expect(m.maker).toBe('gemini');
    expect(m.path).toBe(path.join(dir, `chat-${chatId}`, 'artifacts', '2026-11-19 153005 A lighthouse at night.png'));
    expect(readFileSync(m.path).subarray(1, 4).toString()).toBe('PNG');
    const row = db.prepare('SELECT provider, model, cost_usd FROM usage_events WHERE chat_id = ?').get(chatId) as {
      provider: string;
      model: string;
      cost_usd: number;
    };
    expect(row).toEqual({ provider: 'images', model: 'gemini-nano-banana-2.1', cost_usd: expect.closeTo(0.0336, 4) });
    expect(madeImageText(m)).toContain('Tell the user the file name');
  });

  it('uses ComfyUI when asked for local, or when there is no Gemini key, for free', async () => {
    const ai = make();
    expect((await ai.makeImage({ chatId, prompt: 'a harbor', maker: 'local', by: 'claude' })).maker).toBe('local');
    geminiKey = null;
    const m = await ai.makeImage({ chatId, prompt: 'a harbor', by: 'claude' });
    expect(m).toMatchObject({ maker: 'local', model: 'comfyui', costUsd: 0 });
  });

  describe('without a key, on the Google plan', () => {
    const PICTURE = { bytes: Buffer.from('\x89PNG made on the plan', 'latin1'), mime: 'image/png' };
    const planThat = (generate: PlanImages['generate'], there = true) => ({
      there: async () => there,
      generate: vi.fn(generate),
    });

    it('Gemini makes it, asked for or not, and it has no price', async () => {
      geminiKey = null;
      const plan = planThat(async () => PICTURE);
      const ai = make(plan);
      const m = await ai.makeImage({ chatId, prompt: 'a harbor', aspect: '4:3', by: 'claude' });
      expect(m).toMatchObject({ maker: 'gemini', onPlan: true, costUsd: 0 });
      expect(path.dirname(m.path)).toBe(path.join(dir, `chat-${chatId}`, 'artifacts'));
      expect(readFileSync(m.path)).toEqual(PICTURE.bytes);
      expect(madeImageText(m)).toBe(`Saved ${m.path} (Gemini, on your Google plan, 4:3). Tell the user the file name.`);
      await ai.makeImage({ chatId, prompt: 'a harbor', maker: 'gemini', by: 'claude' });
      expect(plan.generate).toHaveBeenCalledTimes(2);
      const rows = db.prepare('SELECT provider, cost_usd FROM usage_events WHERE chat_id = ?').all(chatId);
      expect(rows).toEqual([
        { provider: 'images', cost_usd: 0 },
        { provider: 'images', cost_usd: 0 },
      ]);
      // The day's limit counts these too.
      expect(ai.geminiToday()).toBe(2);
      expect((await ai.settings()).geminiPlan).toBe(true);
    });

    it('a saved key and an explicit local stay as they were', async () => {
      const plan = planThat(async () => PICTURE);
      const ai = make(plan);
      expect(await ai.makeImage({ chatId, prompt: 'x', by: 'claude' })).toMatchObject({
        maker: 'gemini',
        model: 'gemini-nano-banana-2.1',
      });
      geminiKey = null;
      expect((await ai.makeImage({ chatId, prompt: 'x', maker: 'local', by: 'claude' })).maker).toBe('local');
      expect(plan.generate).not.toHaveBeenCalled();
    });

    it('a limit that is reached is said, and nobody else makes it', async () => {
      geminiKey = null;
      const ai = make(planThat(() => Promise.reject(new NoPlanPicture('limit', 'the limit is reached'))));
      await expect(ai.makeImage({ chatId, prompt: 'x', by: 'claude' })).rejects.toThrow('the limit is reached');
      expect(ai.geminiToday()).toBe(0);
    });

    it('not signed in: said when Gemini was asked for, else this PC makes it for free', async () => {
      geminiKey = null;
      const ai = make(planThat(() => Promise.reject(new NoPlanPicture('not-signed-in', 'sign in first'))));
      await expect(ai.makeImage({ chatId, prompt: 'x', maker: 'gemini', by: 'claude' })).rejects.toThrow('sign in');
      const m = await ai.makeImage({ chatId, prompt: 'x', by: 'claude' });
      expect(m).toMatchObject({ maker: 'local', costUsd: 0 });
      expect(m.onPlan).toBeUndefined();
      ai.setComfyFolder(null);
      await expect(ai.makeImage({ chatId, prompt: 'x', by: 'claude' })).rejects.toThrow('sign in first');
    });

    it("is stopped with its own chat, not with another's", async () => {
      geminiKey = null;
      let heard: AbortSignal | undefined;
      const ai = make(
        planThat(
          ({ signal }) =>
            new Promise((_, reject) => {
              heard = signal;
              signal!.addEventListener('abort', () => reject(new NoPlanPicture('stopped', 'Stopped.')));
            }),
        ),
      );
      const made = ai.makeImage({ chatId, prompt: 'x', by: 'claude' });
      made.catch(() => undefined);
      await vi.waitFor(() => expect(heard).toBeDefined());
      ai.stopPictures(chatId + 1);
      expect(heard!.aborted).toBe(false);
      ai.stopPictures(chatId);
      await expect(made).rejects.toThrow('Stopped.');
    });

    it('without Gemini on this computer it says what a key or the plan would need', async () => {
      geminiKey = null;
      const ai = make(planThat(async () => PICTURE, false));
      await expect(ai.makeImage({ chatId, prompt: 'x', maker: 'gemini', by: 'claude' })).rejects.toThrow(
        /no Gemini API key.*signed in to Gemini/,
      );
    });
  });

  it('holds Gemini to the daily limit, for models and for me alike', async () => {
    const ai = make();
    ai.setGeminiDailyLimit(2);
    await ai.makeImage({ chatId, prompt: 'one', by: 'claude' });
    await ai.makeImage({ chatId, prompt: 'two', by: 'affluent' });
    expect(ai.geminiToday()).toBe(2);
    await expect(ai.makeImage({ chatId, prompt: 'three', by: 'claude' })).rejects.toThrow(
      /2 Gemini images allowed today/,
    );
    // The local maker isn't limited: it costs nothing.
    await expect(ai.makeImage({ chatId, prompt: 'three', maker: 'local', by: 'claude' })).resolves.toBeTruthy();
  });

  it('counts the pictures made for projects too', async () => {
    const ai = make();
    ai.setGeminiDailyLimit(2);
    await ai.makeImage({ chatId, prompt: 'one', by: 'affluent' });
    const row = db.prepare(
      "INSERT INTO create_jobs (id, game_id, provider, asset_kind, prompt, poly_tier, status, created_at, updated_at) VALUES (?, '1', ?, 'picture', 'x', 'low_poly', ?, ?, 0)",
    );
    row.run('failed', 'gemini', 'failed', now.getTime());
    row.run('free', 'local', 'completed', now.getTime());
    row.run('yesterday', 'gemini', 'completed', now.getTime() - 86_400_000);
    expect(ai.geminiToday()).toBe(1);
    row.run('going', 'gemini', 'running', now.getTime());
    expect(ai.geminiToday()).toBe(2);
    expect(() => ai.checkPicture('three', 'gemini')).toThrow(/2 Gemini images allowed today/);
    expect(ai.checkPicture('three', 'local')).toBe('local');
  });

  it('refuses an empty or very long description, and says how to set a maker up', async () => {
    const ai = make();
    await expect(ai.makeImage({ chatId, prompt: '  ', by: 'claude' })).rejects.toThrow(UserError);
    await expect(ai.makeImage({ chatId, prompt: 'x'.repeat(4001), by: 'claude' })).rejects.toThrow(/under 4,000/);
    geminiKey = null;
    ai.setComfyFolder(null);
    await expect(ai.makeImage({ chatId, prompt: 'x', by: 'claude' })).rejects.toThrow(/No image maker is set up/);
  });

  it('ask_local answers from the local model and records it as Ollama, free', async () => {
    const ai = make();
    const text = await ai.ask('Summarize: the uploader retries three times.', chatId);
    expect(text).toContain('The local model (fake-local) answered');
    expect(text).toContain('Local answer: Summarize');
    const row = db.prepare('SELECT provider, model, cost_usd FROM usage_events WHERE chat_id = ?').get(chatId);
    expect(row).toEqual({ provider: 'ollama', model: 'fake-local', cost_usd: 0 });
  });

  it('names files from the first words of the description, safely', () => {
    expect(imageFileName('a/b: <c>?', 'image/jpeg', now)).toBe('2026-11-19 153005 a b c.jpg');
    expect(imageFileName('!!!', 'image/webp', now)).toBe('2026-11-19 153005 image.webp');
  });

  it('/image makes the picture from my words, with a preview and a link to the file', async () => {
    const ai = make();
    const tiers = new Tiers(db);
    const router = new Router({ db, store, tiers, history, ready: () => true, classifiers: () => [], log });
    const operator = new Operator({
      db,
      store,
      tiers,
      handoffs: new Handoffs(db, history, tiers),
      router,
      setPaused: async () => undefined,
      waitingPermissions: () => [],
      providerStatus: async () => [],
      tier2: { spent: () => 0, cap: () => null, unavailable: () => 'no key' },
      images: {
        make: (o) => ai.makeImage({ ...o, by: 'affluent' }),
        preview: () => 'data:image/jpeg;base64,AAAA',
        folder: (id) => path.join(dir, `chat-${id}`),
      },
      log,
    });
    const chat = store.getChat(chatId);
    const card = await operator.run('image', 'local 9:16 a tall lighthouse', chat);
    expect(card.title).toBe('Image made');
    expect(card.sections[0]!.image).toBe('data:image/jpeg;base64,AAAA');
    const link = card.sections[0]!.rows[0]!.link;
    expect(link).toMatchObject({ kind: 'chatFile' });
    expect(link && 'path' in link && link.path).toMatch(/^artifacts\/2026-11-19 153005 a tall lighthouse\.png$/);
    expect(card.sections[0]!.rows[1]!.text).toBe('Made by ComfyUI on this computer, free.');
    expect((await operator.run('image', '', chat)).title).toBe('What should the image show?');
    // My description went to the image maker, not into a message.
    expect((db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(0);
  });
});

describe('the tools models reach', () => {
  it('Tier 1 gets make_image only when an image maker is wired, and its input is checked', async () => {
    const base: Tier2ToolDeps = { searchHistory: () => '', searchVault: () => '' };
    expect(tier2ToolsFor(base).map((t) => t.name)).not.toContain(MAKE_IMAGE_TOOL);
    const image = vi.fn(async () => 'Saved C:\\x.png');
    const deps = { ...base, image };
    expect(tier2ToolsFor(deps).map((t) => t.name)).toContain(MAKE_IMAGE_TOOL);
    const scope = { projectId: 1, chatId: 1 };
    expect(await runTier2Tool(MAKE_IMAGE_TOOL, { prompt: 'a cat', with: 'local' }, deps, scope)).toEqual({
      ok: true,
      text: 'Saved C:\\x.png',
    });
    expect(image).toHaveBeenCalledWith({ prompt: 'a cat', with: 'local' });
    const bad = await runTier2Tool(MAKE_IMAGE_TOOL, { prompt: 'a cat', with: 'midjourney' }, deps, scope);
    expect(bad.ok).toBe(false);
    expect(image).toHaveBeenCalledTimes(1);
  });

  it("Codex's tool server offers ask_local and answers from Ollama", async () => {
    const db = openDatabase(':memory:');
    const state: ServerState = {
      scope: { projectId: 1, chatId: 2 },
      source: 'codex',
      read: db,
      write: () => db,
      askLocal: true,
      fetch: fakeLocalFetch(),
    };
    expect(toolsFor(state).map((t) => t.name)).toContain(ASK_LOCAL_DEF.name);
    expect(toolsFor({ ...state, askLocal: false }).map((t) => t.name)).not.toContain('ask_local');
    const res = (await handle(state, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'ask_local', arguments: { prompt: 'Reword: hello there' } },
    })) as { id: number; result: { content: { text: string }[] } };
    expect(res.id).toBe(7);
    expect(res.result.content[0]!.text).toContain('The local model (fake-local) answered');
    db.close();
  });

  it('ask_local turns thinking off and sends only the prompt it was given', async () => {
    let sent: { think?: boolean; messages?: { role: string; content: string }[] } = {};
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ message: { content: 'ok' } }));
    };
    await askLocal({ model: 'qwen3.5:9b', prompt: 'Sort these: b, a' }, fetch);
    expect(sent.think).toBe(false);
    expect(sent.messages?.map((m) => m.role)).toEqual(['system', 'user']);
    expect(sent.messages?.[1]?.content).toBe('Sort these: b, a');
  });
});
