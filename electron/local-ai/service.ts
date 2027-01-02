// Local AI and images, outside the tiers' chats: ask_local (Tier 1's model doing a quick job for
// Claude or Codex) and make_image (Gemini, on a key or else on the Google plan, or ComfyUI on this PC). An image is saved in the chat's own
// artifacts folder, never in the project, and recorded in usage as "images" (Gemini's price is
// Google's published one, an estimate). Models can't change these settings; only Settings does.
// No Electron imports.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Logger } from '../log';
import { artifactsOf } from '../providers/attachments';
import type { ImageMaker, ImageSettings, MadeImage } from '../shared/types';
import type { History } from '../store/history';
import { type Store, UserError } from '../store/repo';
import { sqlTime } from '../usage';
import { askLocal, localAnswerText } from './ask';
import { BUILTIN_WORKFLOW_NAME } from './builtin-workflow';
import type { Comfy } from './comfy';
import { ASPECTS, type Aspect, DEFAULT_GEMINI_IMAGE_MODEL, type GeminiImages, imagePrice } from './gemini-images';
import { NoPlanPicture, PLAN_MODEL, type PlanImages } from './plan-images';

export const IMAGES_KEY = 'images';

export const TITLE_PROMPT =
  'Write a title of 2 to 6 words for a chat that starts with the message below, like a chat app does. ' +
  'Reply with the title only: no quotes, no full stop.\n\nThe message:';

/** A model's title, tidied: one line, no quotes or markdown, 2 to 60 characters, at most 10 words. */
export function cleanTitle(raw: string): string | null {
  const line = (raw.split('\n').find((l) => l.trim()) ?? '')
    .replace(/^\s*(?:(?:#+|\*+|title:)\s*)+/i, '')
    .replace(/["'`*_]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s.!:;,]+$/, '')
    .trim();
  if (line.length < 2 || line.length > 60 || line.split(' ').length > 10) return null;
  return line;
}
export const DEFAULT_GEMINI_DAILY_LIMIT = 20;
export const IMAGE_PROMPT_MAX = 4000;

/** Pixel sizes for the local maker, about a megapixel, multiples of 16. */
export const LOCAL_SIZES: Record<Aspect, [number, number]> = {
  '1:1': [1024, 1024],
  '4:3': [1152, 864],
  '3:4': [864, 1152],
  '16:9': [1344, 768],
  '9:16': [768, 1344],
};

interface Saved {
  comfyFolder?: string | null;
  workflow?: string | null;
  geminiModel?: string;
  geminiDailyLimit?: number;
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** A file name from the prompt: the first words, safe on Windows. */
export function imageFileName(prompt: string, mime: string, now: Date): string {
  const words = prompt
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join(' ')
    .slice(0, 60)
    .trim();
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${stamp} ${words || 'image'}.${EXT[mime] ?? 'png'}`;
}

export interface LocalAiDeps {
  store: Store;
  db: DatabaseSync;
  history: History;
  log: Logger;
  comfy: Comfy;
  gemini: GeminiImages;
  /** Gemini on the person's Google plan, for when there is no key. */
  plan?: PlanImages;
  /** The chat's own folder (made if missing). */
  chatFolder(chatId: number): string;
  /** The local model ask_local uses: Ollama's default for new chats, else its first model. */
  localModel(): Promise<string | null>;
  /** Where ComfyUI was found when nobody chose a folder. */
  detectComfy(): string | null;
  fetch?: typeof fetch;
  now?(): Date;
}

export class LocalAi {
  constructor(private readonly deps: LocalAiDeps) {}

  private saved(): Saved {
    const v = this.deps.store.getSetting<unknown>(IMAGES_KEY, {});
    return v && typeof v === 'object' ? (v as Saved) : {};
  }

  private save(patch: Partial<Saved>): void {
    this.deps.store.setSetting(IMAGES_KEY, { ...this.saved(), ...patch });
  }

  comfyFolder(): string | null {
    const s = this.saved();
    return s.comfyFolder === undefined ? this.deps.detectComfy() : s.comfyFolder;
  }

  workflowFile(): string | null {
    return this.saved().workflow ?? null;
  }

  geminiModel(): string {
    return this.saved().geminiModel || DEFAULT_GEMINI_IMAGE_MODEL;
  }

  geminiDailyLimit(): number {
    const n = this.saved().geminiDailyLimit;
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : DEFAULT_GEMINI_DAILY_LIMIT;
  }

  /** The image models the saved Gemini key can use. */
  geminiModels(): Promise<string[]> {
    return this.deps.gemini.models();
  }

  setComfyFolder(folder: string | null): void {
    this.save({ comfyFolder: folder });
  }

  setWorkflow(file: string | null): void {
    this.save({ workflow: file });
  }

  setGeminiModel(model: string): void {
    this.save({ geminiModel: model });
  }

  setGeminiDailyLimit(n: number): void {
    this.save({ geminiDailyLimit: n });
  }

  /** Without a key, Gemini's own program makes a chat's pictures, on the plan it is signed in with. */
  private async onPlan(): Promise<PlanImages | null> {
    const { plan, gemini } = this.deps;
    return plan && !gemini.hasKey() && (await plan.there().catch(() => false)) ? plan : null;
  }

  /** The chats' pictures being made on the plan, each with its stop. */
  private readonly making = new Map<AbortController, number>();

  /** The chat was stopped or goes away, or (without one) Nightport quits: what is being made on the plan for it ends. */
  stopPictures(chatId?: number): void {
    for (const [stop, chat] of this.making) if (chatId === undefined || chat === chatId) stop.abort();
  }

  private today(): Date {
    const d = new Date(this.deps.now?.() ?? new Date());
    d.setHours(0, 0, 0, 0);
    return d;
  }

  /** What one picture of the chosen Gemini model costs, in USD: Google's published price. */
  geminiPrice(): number {
    return imagePrice(this.geminiModel());
  }

  /** Gemini images made since local midnight, by anyone: in chats, and for projects from Files and media. */
  geminiToday(): number {
    const today = this.today();
    const forProjects = (
      this.deps.db
        .prepare(
          "SELECT COUNT(*) AS n FROM create_jobs WHERE provider = 'gemini' AND status IN ('running', 'completed') AND created_at >= ?",
        )
        .get(today.getTime()) as { n: number }
    ).n;
    const inChats = (
      this.deps.db
        .prepare(
          "SELECT COUNT(*) AS n FROM usage_events WHERE provider = 'images' AND model LIKE 'gemini%' AND created_at >= ?",
        )
        .get(sqlTime(today)) as { n: number }
    ).n;
    return inChats + forProjects;
  }

  async settings(): Promise<ImageSettings> {
    const comfy = await this.deps.comfy.status();
    return {
      geminiKey: this.deps.gemini.hasKey(),
      geminiPlan: this.deps.plan ? await this.deps.plan.there().catch(() => false) : false,
      geminiModel: this.geminiModel(),
      geminiDailyLimit: this.geminiDailyLimit(),
      geminiToday: this.geminiToday(),
      geminiPriceUsd: this.geminiPrice(),
      comfyFolder: this.comfyFolder(),
      comfyRunning: comfy.running,
      comfyOurs: comfy.ours,
      workflow: this.workflowFile(),
      builtInWorkflow: BUILTIN_WORKFLOW_NAME,
      localModel: await this.deps.localModel().catch(() => null),
    };
  }

  /** Which maker answers when none was named and the plan doesn't: Gemini with a key, else ComfyUI when it's there. */
  defaultMaker(): ImageMaker | null {
    if (this.deps.gemini.hasKey()) return 'gemini';
    return this.comfyFolder() ? 'local' : null;
  }

  /** ask_local: the local model does a quick job. Recorded on the chat as Ollama's usage. */
  async ask(prompt: string, chatId?: number, signal?: AbortSignal): Promise<string> {
    const model = await this.deps.localModel();
    if (!model) throw new UserError('No local AI model is installed yet. Download the free AI in Settings, Your AIs.');
    const a = await askLocal({ model, prompt, signal }, this.deps.fetch);
    if (chatId !== undefined)
      this.deps.history.addUsage({
        chatId,
        provider: 'ollama',
        model,
        inputTokens: a.inputTokens,
        outputTokens: a.outputTokens,
        costUsd: 0,
      });
    this.deps.log.info('ask_local', { chatId: chatId ?? null, model, chars: prompt.length });
    return localAnswerText(a);
  }

  /** A short title for a chat from its first message, by the local model; null when it can't. */
  async title(text: string): Promise<string | null> {
    const model = await this.deps.localModel();
    if (!model) return null;
    const a = await askLocal(
      { model, prompt: `${TITLE_PROMPT}\n\n${text.slice(0, 2000)}`, signal: AbortSignal.timeout(20_000) },
      this.deps.fetch,
    );
    return cleanTitle(a.text);
  }

  /** Whether this picture can be made now, and by whom. Throws in words when it can't. */
  checkPicture(raw: string, asked?: ImageMaker | null): ImageMaker {
    const prompt = raw.trim();
    if (!prompt) throw new UserError('Say what the image should show.');
    if (prompt.length > IMAGE_PROMPT_MAX)
      throw new UserError(`Keep an image description under ${IMAGE_PROMPT_MAX.toLocaleString('en-US')} characters.`);
    const maker = asked ?? this.defaultMaker();
    if (!maker)
      throw new UserError(
        'No image maker is set up. Sign in to Gemini in Settings, Your AIs, or add a Gemini API key or ComfyUI in Settings, Extra tools.',
      );
    if (maker === 'gemini') {
      const limit = this.geminiDailyLimit();
      if (this.geminiToday() >= limit)
        throw new UserError(
          `${limit === 0 ? 'Gemini images are off today' : limit === 1 ? "That's the one Gemini image allowed today" : `That's the ${limit} Gemini images allowed today`}. the user can change the limit in Settings, or use the local maker.`,
        );
    }
    return maker;
  }

  /** The picture itself, saved nowhere yet. */
  async picture(o: { prompt: string; aspect?: Aspect; maker: ImageMaker; signal?: AbortSignal }): Promise<{
    bytes: Buffer;
    mime: string;
    model: string;
    costUsd: number;
  }> {
    const prompt = o.prompt.trim();
    const aspect = o.aspect ?? '1:1';
    if (o.maker === 'gemini') return this.deps.gemini.generate({ prompt, aspect, signal: o.signal });
    const [width, height] = LOCAL_SIZES[aspect];
    const r = await this.deps.comfy.generate({ prompt, width, height, signal: o.signal });
    return { ...r, model: 'comfyui', costUsd: 0 };
  }

  /** make_image and /image: one image, saved in the chat's artifacts folder. */
  async makeImage(o: {
    chatId: number;
    prompt: string;
    aspect?: string | null;
    maker?: ImageMaker | null;
    by: string;
    signal?: AbortSignal;
  }): Promise<MadeImage> {
    const prompt = o.prompt.trim();
    const plan = o.maker === 'local' ? null : await this.onPlan();
    let maker = this.checkPicture(prompt, o.maker ?? (plan ? 'gemini' : null));
    const aspect: Aspect = (ASPECTS as readonly string[]).includes(o.aspect ?? '') ? (o.aspect as Aspect) : '1:1';
    let onPlan = plan !== null;
    let made: Awaited<ReturnType<LocalAi['picture']>>;
    try {
      made = plan
        ? { ...(await this.pictureOnPlan(plan, { ...o, prompt, aspect })), model: PLAN_MODEL, costUsd: 0 }
        : await this.picture({ prompt, aspect, maker, signal: o.signal });
    } catch (e) {
      // Nobody asked for Gemini, and it isn't signed in: this PC makes it, for free, as it does without Gemini.
      const local = !o.maker && e instanceof NoPlanPicture && e.why === 'not-signed-in' && this.comfyFolder();
      if (!local) throw e;
      onPlan = false;
      maker = 'local';
      made = await this.picture({ prompt, aspect, maker, signal: o.signal });
    }
    const now = this.deps.now?.() ?? new Date();
    const dir = artifactsOf(this.deps.chatFolder(o.chatId));
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, imageFileName(prompt, made.mime, now));
    writeFileSync(file, made.bytes);
    this.deps.history.addUsage({
      chatId: o.chatId,
      provider: 'images',
      model: made.model,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: made.costUsd,
    });
    this.deps.log.info('image_made', {
      chatId: o.chatId,
      maker,
      model: made.model,
      by: o.by,
      bytes: made.bytes.length,
    });
    return { path: file, maker, model: made.model, aspect, costUsd: made.costUsd, ...(onPlan ? { onPlan } : {}) };
  }

  private async pictureOnPlan(
    plan: PlanImages,
    o: { chatId: number; prompt: string; aspect: Aspect; signal?: AbortSignal },
  ): Promise<{ bytes: Buffer; mime: string }> {
    const stop = new AbortController();
    this.making.set(stop, o.chatId);
    try {
      const signal = o.signal ? AbortSignal.any([o.signal, stop.signal]) : stop.signal;
      return await plan.generate({ prompt: o.prompt, aspect: o.aspect, signal });
    } finally {
      this.making.delete(stop);
    }
  }
}

/** What a model reads after make_image. */
export const madeImageText = (m: MadeImage) =>
  `Saved ${m.path} (${m.onPlan ? 'Gemini, on your Google plan' : m.maker === 'gemini' ? `Gemini, ${m.model}, about $${m.costUsd.toFixed(3)}` : 'ComfyUI on this PC, free'}, ${m.aspect}). Tell the user the file name.`;
