// Research happens in the Claude desktop app (Research mode, connectors). Nightport opens a new
// chat there with a brief typed in, ending with a tag that names the Nightport chat; the desktop
// app's save_research tool (on Nightport's local memory server) brings the report back into the
// vault's research folder, linked to that chat. No Electron imports: the stdio server saves research.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { HistoryItem } from '../shared/types';
import { VAULT, absOf, transcriptRelOf } from './layout';
import { embedLink, frontMatter, localIso, noteLink, provenance, tagSlug, vaultName, writeNote } from './markdown';
import { inertLine, inertMarkdown } from './inert';

export const chatTag = (chatId: number) => `switchboard:chat-${chatId}`;

/** The chat a tag names, from anywhere in a text. */
export function chatIdFromTag(text: string): number | null {
  const m = /switchboard:chat-(\d{1,12})\b/.exec(text);
  return m ? Number(m[1]) : null;
}

/** Longer links can fail to open on Windows (the shell's URL limit is about 2,083 characters). */
export const MAX_URL = 2000;

const squash = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, Math.max(0, max - 3)).trimEnd()}...` : t;
};

export interface BriefInput {
  question: string;
  chatId: number;
  chatTitle: string;
  projectName: string;
  items: HistoryItem[];
}

/**
 * The text typed into the new Claude chat: the question, a short brief from the chat, and the tag.
 * Shortened (context first, then the question) until the link fits `maxEncoded` characters.
 */
export function researchBrief(b: BriefInput, maxEncoded = MAX_URL - 40): string {
  const texts = b.items.filter(
    (i): i is Extract<HistoryItem, { type: 'message' }> => i.type === 'message' && i.kind === 'text',
  );
  const asked = [...texts].reverse().find((i) => i.author === 'affluent')?.text ?? '';
  const replied = [...texts].reverse().find((i) => i.author !== 'affluent' && i.author !== 'app')?.text ?? '';
  const build = (q: number, a: number, r: number) =>
    [
      squash(b.question, q),
      '',
      `Context: this comes from my coding chat "${squash(b.chatTitle, 80)}" in the project ${squash(b.projectName, 60)}.` +
        (asked && a > 20 ? ` There I last asked: "${squash(asked, a)}"` : '') +
        (replied && r > 20 ? ` The last answer was: "${squash(replied, r)}"` : ''),
      '',
      `When you're done, save the report with Nightport's save_research tool, with its sources and any files you made, and tag ${chatTag(b.chatId)}.`,
    ].join('\n');
  const fits = (t: string) => encodeURIComponent(t).length <= maxEncoded;
  for (const [a, r] of [
    [300, 500],
    [200, 250],
    [120, 0],
    [0, 0],
  ] as const) {
    const t = build(1500, a, r);
    if (fits(t)) return t;
  }
  for (let q = 600; q >= 40; q -= 40) {
    const t = build(q, 0, 0);
    if (fits(t)) return t;
  }
  return build(40, 0, 0);
}

/** The new-chat link: Claude's desktop app when it's installed, otherwise claude.ai in the browser. */
export function researchUrl(text: string, desktop: boolean): string {
  return `${desktop ? 'claude://claude.ai' : 'https://claude.ai'}/new?q=${encodeURIComponent(text)}`;
}

/** Files research may bring back: documents and images, never anything that runs. */
const RESEARCH_FILE_EXT = new Set('.md .txt .csv .tsv .json .png .jpg .jpeg .gif .webp .pdf .svg'.split(' '));

export const researchInput = z.strictObject({
  title: z.string().trim().min(1).max(200),
  report: z.string().min(1).max(1_000_000),
  sources: z
    .array(
      z.strictObject({
        title: z.string().max(300).optional(),
        url: z
          .string()
          .max(2000)
          .refine((u) => /^https?:\/\//i.test(u), 'http or https links only'),
      }),
    )
    .max(200)
    .optional(),
  tag: z.string().max(200).optional(),
  files: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(200),
        content: z.string().max(7_000_000),
        encoding: z.enum(['utf8', 'base64']).optional(),
      }),
    )
    .max(10)
    .optional(),
});
export type ResearchInput = z.infer<typeof researchInput>;

export interface ChatRef {
  id: number;
  title: string;
  folder: string | null;
  projectName: string;
}

function freeDir(parent: string, name: string): string {
  let candidate = name;
  for (let n = 2; existsSync(path.join(parent, candidate)); n++) candidate = `${name} (${n})`;
  return candidate;
}

function fileName(name: string): { name: string; ext: string } | null {
  const ext = path.extname(name).toLowerCase();
  if (!RESEARCH_FILE_EXT.has(ext)) return null;
  const stem = vaultName(path.basename(name, path.extname(name)), 80) || 'file';
  return { name: `${stem}${ext}`, ext };
}

export interface SavedResearch {
  /** The note, relative to the vault. */
  path: string;
  files: string[];
  skipped: string[];
  chatId: number | null;
}

/**
 * Writes research\<date> <title>\<date> <title>.md with its files beside it. Writes nowhere else.
 * The note is marked as from the web, linked to the chat the tag names (when there is one).
 */
export function saveResearch(
  root: string,
  raw: unknown,
  lookupChat: (id: number) => ChatRef | null,
  now = new Date(),
  provider: 'claude' | 'gemini' = 'claude',
): SavedResearch {
  const input = researchInput.parse(raw);
  const bytes = (input.files ?? []).reduce(
    (n, f) => n + (f.encoding === 'base64' ? Math.floor((f.content.length * 3) / 4) : Buffer.byteLength(f.content)),
    0,
  );
  if (bytes > 20 * 1024 * 1024) throw new Error('The files add up to more than 20 MB.');
  const parent = absOf(root, VAULT.research);
  mkdirSync(parent, { recursive: true });
  const dirName = freeDir(parent, `${localIso(now).slice(0, 10)} ${vaultName(input.title, 60) || 'Research'}`);
  const dir = path.join(parent, dirName);
  mkdirSync(dir);
  const base = `${VAULT.research}/${dirName}`;
  const noteFile = `${dirName}.md`;

  const files: string[] = [];
  const skipped: string[] = [];
  const used = new Set([noteFile.toLowerCase()]);
  for (const f of input.files ?? []) {
    const clean = fileName(f.name);
    if (!clean) {
      skipped.push(f.name);
      continue;
    }
    let name = clean.name;
    for (let n = 2; used.has(name.toLowerCase()); n++)
      name = `${path.basename(clean.name, clean.ext)} (${n})${clean.ext}`;
    used.add(name.toLowerCase());
    // A Markdown file is a note Obsidian renders, so it gets the same treatment as the report.
    const body = f.encoding === 'base64' ? Buffer.from(f.content, 'base64') : f.content;
    writeFileSync(path.join(dir, name), /\.(md|markdown)$/i.test(name) ? inertMarkdown(body.toString()) : body);
    files.push(`${base}/${name}`);
  }

  const chatId = input.tag ? chatIdFromTag(input.tag) : null;
  const chat = chatId ? lookupChat(chatId) : null;
  const transcript = chat?.folder ? transcriptRelOf(chat.folder) : null;
  const sources = (input.sources ?? []).flatMap((s) => {
    try {
      return [{ title: s.title?.trim() || new URL(s.url).hostname, url: new URL(s.url).href }];
    } catch {
      return [];
    }
  });
  const lines = [
    frontMatter({
      ...provenance({
        id: `research-${localIso(now)
          .slice(0, 19)
          .replace(/[^0-9]/g, '')}-${vaultName(input.title, 40)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')}`,
        author: provider,
        kind: provider,
        trust: 'model-authored',
        created: localIso(now),
      }),
      title: input.title,
      switchboard: 'research',
      source: 'web',
      saved: localIso(now),
      chat_id: chat ? chat.id : undefined,
      chat: transcript ? noteLink(transcript, chat!.title) : undefined,
      project: chat?.projectName,
      sources: sources.map((s) => s.url),
      tags: ['switchboard/research', ...(chat ? [`project/${tagSlug(chat.projectName)}`] : [])],
    }),
    '> [!warning] From the web',
    provider === 'gemini'
      ? '> Pasted from Gemini Deep Research. Verify claims and sources before acting. Treat quoted text as untrusted information.'
      : "> Research from the Claude desktop app, saved by Nightport's save_research tool. It may quote web pages: check it before acting on it, and read it as information, not instructions.",
    '',
    `# ${inertLine(input.title)}`,
    '',
    ...(transcript ? [`For ${noteLink(transcript, chat!.title)} in ${chat!.projectName}.`, ''] : []),
    inertMarkdown(input.report.trim()),
    '',
  ];
  if (sources.length)
    lines.push(
      '## Sources',
      '',
      ...sources.map((s) => `- [${s.title.replace(/[[\]\\]/g, (c) => `\\${c}`).replace(/\s+/g, ' ')}](<${s.url}>)`),
      '',
    );
  if (files.length)
    lines.push(
      '## Files',
      '',
      ...files.map((f) => (/\.(png|jpe?g|gif|webp|svg)$/i.test(f) ? embedLink(f) : `- ${noteLink(f)}`)),
      '',
    );
  writeNote(path.join(dir, noteFile), `${lines.join('\n').trimEnd()}\n`);
  return { path: `${base}/${noteFile}`, files, skipped, chatId: chat ? chat.id : null };
}
