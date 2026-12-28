// Imports claude.ai's own data export (Settings, Privacy, Export data): every conversation becomes a
// read-only note in the vault's claude.ai folder, so local search and the vault tools find it. A
// conversation that carries a Nightport tag (started from a chat's Research button) links back to
// that chat, which then offers "Open in Claude". Importing again rewrites the notes. No Electron.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ImportSummary } from '../shared/types';
import { redactText } from '../store/redact';
import { VAULT, absOf, transcriptRelOf } from './layout';
import { frontMatter, localIso, localStamp, noteLink, provenance, vaultName, writeIfChanged } from './markdown';
import { type ChatRef, chatIdFromTag } from './research';
import { inertLine, inertMarkdown } from './inert';
import { readZipEntry } from './zip';

const MAX_JSON = 512 * 1024 * 1024;

const block = z.looseObject({ type: z.string().optional(), text: z.string().optional() });
const message = z.looseObject({
  sender: z.string().optional(),
  text: z.string().optional(),
  content: z.array(block).optional(),
  created_at: z.string().optional(),
  attachments: z.array(z.looseObject({ file_name: z.string().optional() })).optional(),
  files: z.array(z.looseObject({ file_name: z.string().optional() })).optional(),
});
const conversation = z.looseObject({
  uuid: z.string().regex(/^[0-9a-zA-Z-]{8,64}$/),
  name: z.string().optional().nullable(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  chat_messages: z.array(message).optional(),
});
type Conversation = z.infer<typeof conversation>;

export class ExportError extends Error {
  override name = 'ExportError';
}

/** conversations.json from the export: the .zip itself, or the file already unzipped. */
export function readExport(file: string): unknown[] {
  let text: string;
  if (/\.zip$/i.test(file)) {
    const entry = readZipEntry(file, (n) => /(^|\/)conversations\.json$/i.test(n), MAX_JSON);
    if (!entry) throw new ExportError('That zip has no conversations.json. Pick the export claude.ai emailed you.');
    text = entry.data.toString('utf8');
  } else {
    if (statSync(file).size > MAX_JSON) throw new ExportError('That file is too large to import.');
    text = readFileSync(file, 'utf8');
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new ExportError("conversations.json isn't valid JSON.");
  }
  if (!Array.isArray(data)) throw new ExportError("conversations.json doesn't hold a list of conversations.");
  return data;
}

const toDate = (s: string | undefined) => {
  const d = s ? new Date(s) : new Date(NaN);
  return Number.isNaN(d.getTime()) ? null : d;
};

function messageText(m: z.infer<typeof message>): string {
  const blocks = (m.content ?? []).filter((b) => b.type === 'text' && b.text).map((b) => b.text!);
  return (blocks.length ? blocks.join('\n\n') : (m.text ?? '')).trim();
}

/** The note for one conversation. Text is redacted, like everything Nightport stores. */
export function conversationMarkdown(c: Conversation, chat: ChatRef | null): string {
  const url = `https://claude.ai/chat/${c.uuid}`;
  const title = (c.name ?? '').trim() || 'Untitled conversation';
  const created = toDate(c.created_at);
  const updated = toDate(c.updated_at);
  const transcript = chat?.folder ? transcriptRelOf(chat.folder) : null;
  const lines = [
    frontMatter({
      ...provenance({
        id: `claude-ai-${c.uuid}`,
        author: 'claude',
        kind: 'claude',
        trust: 'model-authored',
        created: created ? localIso(created) : '1970-01-01T00:00:00',
      }),
      title,
      switchboard: 'claude-ai',
      generated: true,
      url,
      updated: updated ? localIso(updated) : undefined,
      chat_id: chat ? chat.id : undefined,
      chat: transcript ? noteLink(transcript, chat!.title) : undefined,
      tags: ['switchboard/claude-ai'],
    }),
    '> [!note] Imported from claude.ai',
    `> From your claude.ai data export. Importing again rewrites this note, so edits here are lost. [Open in Claude](${url})`,
    '',
    `# ${inertLine(title)}`,
    '',
  ];
  for (const m of c.chat_messages ?? []) {
    const text = messageText(m);
    const names = [...(m.attachments ?? []), ...(m.files ?? [])].map((f) => f.file_name).filter(Boolean);
    if (!text && !names.length) continue;
    const when = toDate(m.created_at);
    const who = m.sender === 'human' ? 'the user' : 'Claude'; // shown: the heading above a message
    lines.push(`## ${who}`, '');
    if (when) lines.push(`*${localStamp(when)}*`, '');
    if (text) lines.push(inertMarkdown(redactText(text).value), '');
    if (names.length) lines.push(`*Attached: ${names.join(', ')}*`, '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** The tag in the conversation's own messages (the brief ends with it), if any. */
function taggedChat(c: Conversation): number | null {
  for (const m of c.chat_messages ?? []) {
    if (m.sender !== 'human') continue;
    const id = chatIdFromTag(messageText(m));
    if (id) return id;
  }
  return null;
}

/** How long the app may be kept waiting at a time: an export can hold thousands of conversations. */
const SLICE_MS = 12;

/**
 * Writes one note per conversation into claude.ai\, a few at a time so the app keeps answering.
 * Returns what was imported and linked. `written` hears of each note as it lands.
 */
export async function importConversations(
  root: string,
  list: unknown[],
  lookupChat: (id: number) => ChatRef | null,
  written: (rel: string) => void = () => undefined,
): Promise<ImportSummary & { skipped: number }> {
  const dir = absOf(root, VAULT.claudeAi);
  mkdirSync(dir, { recursive: true });
  // A conversation renamed on claude.ai gets a new file name; the old one goes.
  const byUuid = new Map<string, string>();
  for (const name of readdirSync(dir)) {
    const m = /\(([0-9a-zA-Z]{8})\)\.md$/.exec(name);
    if (m) byUuid.set(m[1]!.toLowerCase(), name);
  }
  let conversations = 0;
  let linked = 0;
  let skipped = 0;
  let since = performance.now();
  for (const raw of list) {
    if (performance.now() - since >= SLICE_MS) {
      await new Promise<void>((done) => setImmediate(done));
      since = performance.now();
    }
    const parsed = conversation.safeParse(raw);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const c = parsed.data;
    const short = c.uuid.replace(/-/g, '').slice(0, 8).toLowerCase();
    const date = toDate(c.created_at);
    const name = `${date ? localIso(date).slice(0, 10) : 'undated'} ${vaultName(c.name ?? '', 60) || 'Untitled'} (${short}).md`;
    const chatId = taggedChat(c);
    const chat = chatId ? lookupChat(chatId) : null;
    const old = byUuid.get(short);
    if (old && old !== name) rmSync(path.join(dir, old), { force: true });
    writeIfChanged(path.join(dir, name), conversationMarkdown(c, chat));
    written(`${VAULT.claudeAi}/${name}`);
    conversations++;
    if (chat) linked++;
  }
  return { conversations, linked, skipped };
}
