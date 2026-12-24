// A chat's transcript as an Obsidian note: properties, attachments embedded, artifacts linked.
// Nightport rewrites it after every turn, so it says so at the top and points to notes.md.
import type { Chat, HistoryItem, Project } from '../shared/types';
import { NAMES, renderItems } from '../memory/export';
import {
  embedLink,
  frontMatter,
  fromSqlUtc,
  localIso,
  localStamp,
  modelAuthor,
  noteLink,
  provenance,
  tagSlug,
} from './markdown';
import { VAULT } from './layout';
import { inertLine, inertMarkdown } from './inert';

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;

export interface TranscriptInput {
  chat: Chat;
  /** The chat's folder relative to chats\, with its sidebar folder's directory when it's in one. */
  folder: string;
  project: Project;
  /** The project's index note, relative to the vault. */
  projectIndex: string;
  items: HistoryItem[];
  /** Files in the chat's artifacts folder, relative to the chat folder (artifacts/notes.md). */
  artifacts: string[];
  now: Date;
}

export const transcriptName = (folder: string) => `${folder}.md`;

/** The transcript in parts, so a long one can be written a page at a time: joined, they are the note. */
export function transcriptParts(t: Omit<TranscriptInput, 'items'>): {
  head: string;
  /** Some of the chat's items; `input` when a step's input is JSON text already. */
  items(items: HistoryItem[], input?: (input: unknown) => string): string;
  tail: string;
} {
  const { chat, folder, project } = t;
  const base = `${VAULT.chats}/${folder}`;
  const model = `${NAMES[chat.provider]}${chat.model ? ` (${chat.model})` : ''}`;
  const props = frontMatter({
    ...provenance({
      id: `chat-${chat.id}`,
      ...modelAuthor(chat.provider),
      trust: 'model-authored',
      created: localIso(fromSqlUtc(chat.createdAt)),
    }),
    title: chat.title,
    switchboard: 'transcript',
    generated: true,
    chat_id: chat.id,
    project: noteLink(t.projectIndex, project.name),
    provider: chat.provider,
    model: chat.model ?? undefined,
    branch: chat.branch ?? undefined,
    base: chat.branch ? (chat.baseBranch ?? undefined) : undefined,
    updated: localIso(t.now),
    tags: ['switchboard/chat', `project/${tagSlug(project.name)}`, `model/${chat.provider}`],
  });
  const head = [
    props,
    '> [!note] Written by Nightport',
    `> Nightport rewrites this transcript after every turn, so edits here are lost. Your own notes on this chat go in ${noteLink(`${base}/notes.md`, 'notes')}.`,
    '',
    `# ${inertLine(chat.title)}`,
    '',
    `${model} in ${noteLink(t.projectIndex, project.name)}${chat.branch ? `, on \`${chat.branch}\`` : ''}. Started ${localStamp(fromSqlUtc(chat.createdAt))}.`,
    '',
  ];
  const tail = t.artifacts.length
    ? [
        '## Made in this chat',
        '',
        ...t.artifacts.map((rel) => `- ${noteLink(`${base}/${rel}`, rel.replace(/^artifacts\//, ''))}`),
        '',
      ]
    : [];
  const block = (lines: string[]) => (lines.length ? `${lines.join('\n')}\n` : '');
  return {
    head: block(head),
    items: (items, input) =>
      block(
        renderItems(items, {
          when: (s) => localStamp(fromSqlUtc(s)),
          text: inertMarkdown,
          ...(input ? { input } : {}),
          attachments: (files) =>
            files.map((a) => {
              // A pasted screenshot is deleted after a week: named, not embedded, so the note doesn't break.
              if (a.path.startsWith('temp/')) return `Pasted: ${inertLine(a.name)} (temporary)`;
              const rel = `${base}/${a.path}`;
              return IMAGE.test(a.name) ? embedLink(rel) : `Attached: ${noteLink(rel, a.name)}`;
            }),
        }),
      ),
    tail: block(tail),
  };
}

export function transcriptMarkdown(t: TranscriptInput): string {
  const p = transcriptParts(t);
  return `${`${p.head}${p.items(t.items)}${p.tail}`.trimEnd()}\n`;
}

/** Phase 8 wrote chat.md; it is replaced by the named transcript. Only ever a file Nightport wrote. */
export function isLegacyTranscript(text: string): boolean {
  return /^# .*\n\n- Project: /.test(text) && /\n- (Updated|Exported): /.test(text);
}
