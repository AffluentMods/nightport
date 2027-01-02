// Local images through ComfyUI on this PC (the portable Windows build). Nightport talks to it over
// http://127.0.0.1 only: it queues an API-format workflow,
// waits for the result and downloads the image. When ComfyUI isn't running, Nightport starts the
// portable build itself, bound to 127.0.0.1, and stops the copy it started after ten idle minutes
// (it holds the graphics card's memory) and when Nightport quits. A ComfyUI that was already
// running is left alone. No Electron imports.
//
// A workflow is a ComfyUI "Export (API)" file whose nodes carry these titles:
// POSITIVE (the prompt, required), NEGATIVE (optional), SIZE (width and height;
// otherwise any node with both) and SEED (otherwise every seed input).
import { spawn, type ChildProcess } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../log';
import { appFamily, endTree } from '../process-tree';
import { UserError } from '../store/repo';

export const COMFY_PORT = 8188;
export const COMFY_URL = `http://127.0.0.1:${COMFY_PORT}`;
/** How long a started ComfyUI may take to answer. The first start loads Python and the nodes. */
const START_TIMEOUT_MS = 180_000;
/** One image, models loading included. */
const RUN_TIMEOUT_MS = 10 * 60_000;
/** A ComfyUI Nightport started is stopped after this long without a job. */
export const IDLE_STOP_MS = 10 * 60_000;

type Node = { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } };
export type Workflow = Record<string, Node>;

/** Where the portable build usually lives. The first folder with ComfyUI's launcher in it wins. */
export function findComfy(candidates: string[]): string | null {
  for (const c of candidates) {
    for (const dir of [c, path.join(c, 'ComfyUI_windows_portable')]) {
      if (isComfyFolder(dir)) return dir;
    }
  }
  return null;
}

export function isComfyFolder(dir: string): boolean {
  return existsSync(path.join(dir, 'python_embeded', 'python.exe')) && existsSync(path.join(dir, 'ComfyUI', 'main.py'));
}

const titled = (wf: Workflow, title: string) =>
  Object.keys(wf).filter(
    (id) =>
      String(wf[id]!._meta?.title ?? '')
        .trim()
        .toUpperCase() === title,
  );

function textKey(node: Node): string | null {
  for (const k of ['text', 'prompt', 'positive', 'string']) if (typeof node.inputs[k] === 'string') return k;
  return null;
}

function sizeNodes(wf: Workflow): string[] {
  const t = titled(wf, 'SIZE');
  if (t.length) return t;
  return Object.keys(wf).filter(
    (id) => Number.isInteger(wf[id]!.inputs.width) && Number.isInteger(wf[id]!.inputs.height),
  );
}

/** Checks a workflow's shape and titles. Returns it, or throws a UserError saying what to fix. */
export function checkWorkflow(raw: unknown): Workflow {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    !Object.values(raw).every((n) => n && typeof n === 'object' && typeof (n as Node).class_type === 'string')
  )
    throw new UserError("That isn't an API-format workflow. In ComfyUI use Workflow, Export (API).");
  const wf = raw as Workflow;
  for (const n of Object.values(wf)) n.inputs ??= {};
  const pos = titled(wf, 'POSITIVE');
  if (pos.length !== 1 || !textKey(wf[pos[0]!]!))
    throw new UserError('Give exactly one prompt node the title POSITIVE in ComfyUI, then export the workflow again.');
  if (!sizeNodes(wf).length) throw new UserError('The workflow has no node with a width and height. Title one SIZE.');
  if (!Object.values(wf).some((n) => n.class_type === 'SaveImage'))
    throw new UserError('The workflow has no Save Image node, so it would make nothing to fetch.');
  return wf;
}

/** The workflow with this prompt, size and seed, saving under Nightport's own prefix. */
export function patchWorkflow(
  wf: Workflow,
  o: { prompt: string; width: number; height: number; seed: number; prefix: string },
): Workflow {
  const out = structuredClone(wf);
  const pos = titled(out, 'POSITIVE')[0]!;
  out[pos]!.inputs[textKey(out[pos]!)!] = o.prompt;
  for (const id of titled(out, 'NEGATIVE')) {
    const k = textKey(out[id]!);
    if (k) out[id]!.inputs[k] = '';
  }
  for (const id of sizeNodes(out)) {
    out[id]!.inputs.width = o.width;
    out[id]!.inputs.height = o.height;
  }
  const seeds = titled(out, 'SEED');
  for (const id of seeds.length ? seeds : Object.keys(out))
    for (const k of ['seed', 'noise_seed']) if (Number.isInteger(out[id]!.inputs[k])) out[id]!.inputs[k] = o.seed;
  for (const n of Object.values(out)) if (n.class_type === 'SaveImage') n.inputs.filename_prefix = o.prefix;
  return out;
}

export interface ComfyConfig {
  /** The portable build's folder, or null when there isn't one. */
  folder: string | null;
  /** An API-format workflow file of the user's, or null for the built-in one. */
  workflow: string | null;
}

export interface ComfyDeps {
  config(): ComfyConfig;
  /** The workflow Nightport ships: Qwen-Image 2.1 with the turbo LoRA, as installed on this PC. */
  builtIn: Workflow;
  log: Logger;
  url?: string;
  fetch?: typeof fetch;
  spawn?: typeof spawn;
  idleStopMs?: number;
}

export interface ComfyStatus {
  folder: string | null;
  running: boolean;
  /** Nightport started the running copy, and will stop it. */
  ours: boolean;
  workflow: string | null;
}

export class Comfy {
  private child: ChildProcess | null = null;
  private starting: Promise<void> | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private jobs = 0;

  constructor(private readonly deps: ComfyDeps) {}

  private get url() {
    return this.deps.url ?? COMFY_URL;
  }

  private get fetch() {
    return this.deps.fetch ?? fetch;
  }

  async running(): Promise<boolean> {
    try {
      const r = await this.fetch(`${this.url}/system_stats`, { signal: AbortSignal.timeout(1500) });
      return r.ok;
    } catch {
      return false;
    }
  }

  async status(): Promise<ComfyStatus> {
    const c = this.deps.config();
    return { folder: c.folder, running: await this.running(), ours: this.child !== null, workflow: c.workflow };
  }

  /** The workflow in use: the user's file, checked, or the built-in one. */
  workflow(): Workflow {
    const file = this.deps.config().workflow;
    if (!file) return this.deps.builtIn;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new UserError(
        `Nightport couldn't read the workflow file ${path.basename(file)}. Choose it again in Settings.`,
      );
    }
    return checkWorkflow(raw);
  }

  /** Makes sure ComfyUI answers, starting the portable build if it doesn't. */
  private async ensure(): Promise<void> {
    if (await this.running()) return;
    this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    await this.starting;
  }

  private async start(): Promise<void> {
    const folder = this.deps.config().folder;
    if (!folder || !isComfyFolder(folder))
      throw new UserError(
        "ComfyUI isn't running and Nightport doesn't know where it is. Choose its folder in Settings, Extra tools.",
      );
    const python = path.join(folder, 'python_embeded', 'python.exe');
    // As the portable build's own .bat files start it, but on 127.0.0.1 only, no browser, some memory
    // left for the rest of the PC.
    const args = [
      '-s',
      path.join('ComfyUI', 'main.py'),
      '--windows-standalone-build',
      '--listen',
      '127.0.0.1',
      '--port',
      String(COMFY_PORT),
      '--disable-auto-launch',
      '--reserve-vram',
      '3',
    ];
    this.deps.log.info('comfy_starting', { folder });
    const child = (this.deps.spawn ?? spawn)(python, args, { cwd: folder, windowsHide: true, stdio: 'ignore' });
    this.child = child;
    appFamily.add(child);
    child.on('exit', (code) => {
      if (this.child === child) this.child = null;
      this.deps.log.info('comfy_exited', { code });
    });
    child.on('error', (e) => this.deps.log.warn('comfy_spawn_failed', { error: String(e) }));
    const until = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < until) {
      if (await this.running()) {
        this.deps.log.info('comfy_ready', {});
        return;
      }
      if (this.child !== child) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    this.stop();
    throw new UserError("ComfyUI didn't start within three minutes. Try starting it yourself, then ask again.");
  }

  /** Stops the ComfyUI Nightport started. One it didn't start is never touched. */
  stop(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) {
      endTree(child);
      this.deps.log.info('comfy_stopped', {});
    }
  }

  private armIdle(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if (!this.child || this.jobs > 0) return;
    this.idle = setTimeout(() => this.stop(), this.deps.idleStopMs ?? IDLE_STOP_MS);
    this.idle.unref?.();
  }

  /** One image from a prompt. Returns its bytes and type. */
  async generate(o: { prompt: string; width: number; height: number; signal?: AbortSignal }): Promise<{
    bytes: Buffer;
    mime: string;
  }> {
    const wf = patchWorkflow(this.workflow(), {
      prompt: o.prompt,
      width: o.width,
      height: o.height,
      seed: randomInt(0, 2 ** 31),
      prefix: 'nightport/image',
    });
    this.jobs++;
    if (this.idle) clearTimeout(this.idle);
    try {
      await this.ensure();
      const queued = await this.json<{ prompt_id?: string; error?: unknown; node_errors?: unknown }>('/prompt', {
        prompt: wf,
        client_id: randomUUID(),
      });
      const id = queued.prompt_id;
      if (!id)
        throw new UserError(`ComfyUI didn't queue the job: ${JSON.stringify(queued.error ?? queued).slice(0, 300)}`);
      const until = Date.now() + RUN_TIMEOUT_MS;
      for (;;) {
        if (o.signal?.aborted) throw new UserError('Stopped.');
        if (Date.now() > until)
          throw new UserError('ComfyUI took longer than ten minutes, so Nightport stopped waiting.');
        const history = await this.json<Record<string, HistoryEntry>>(`/history/${encodeURIComponent(id)}`);
        const entry = history[id];
        if (entry) {
          if (entry.status?.status_str === 'error') {
            const m = entry.status.messages?.find((x) => x?.[0] === 'execution_error')?.[1] as
              | { exception_message?: string }
              | undefined;
            throw new UserError(`ComfyUI failed: ${String(m?.exception_message ?? 'see its window').slice(0, 300)}`);
          }
          if (entry.status?.completed !== false) {
            const img = firstImage(entry);
            const q = new URLSearchParams({
              filename: img.filename,
              subfolder: img.subfolder ?? '',
              type: img.type ?? 'output',
            });
            const r = await this.fetch(`${this.url}/view?${q}`, { signal: AbortSignal.timeout(120_000) });
            if (!r.ok) throw new UserError(`ComfyUI made the image but wouldn't hand it over (${r.status}).`);
            const bytes = Buffer.from(await r.arrayBuffer());
            return { bytes, mime: r.headers.get('content-type')?.split(';')[0] || 'image/png' };
          }
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    } finally {
      this.jobs--;
      this.armIdle();
    }
  }

  private async json<T>(route: string, body?: unknown): Promise<T> {
    const r = await this.fetch(`${this.url}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await r.text();
    if (!r.ok) throw new UserError(`ComfyUI refused the job (${r.status}): ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  }
}

interface HistoryEntry {
  status?: { status_str?: string; completed?: boolean; messages?: [string, unknown][] };
  outputs?: Record<string, { images?: { filename: string; subfolder?: string; type?: string }[] }>;
}

function firstImage(entry: HistoryEntry) {
  const all = Object.values(entry.outputs ?? {}).flatMap((o) => o.images ?? []);
  const img = all.find((i) => i.type === 'output') ?? all[0];
  if (!img) throw new UserError('ComfyUI finished but returned no image.');
  return img;
}
