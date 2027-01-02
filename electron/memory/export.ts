import { PROVIDER_NAMES, type AttachmentInfo, type Chat, type HistoryItem, type Project } from '../shared/types';

export const NAMES: Record<string, string> = {
  affluent: 'the user', // shown: the name on my messages in a transcript
  claude: 'Claude',
  codex: PROVIDER_NAMES.codex,
  gemini: 'Gemini',
  ollama: 'Ollama',
  app: 'Nightport',
};

export interface RenderOptions {
  /** How a message's time is written. */
  when(createdAt: string): string;
  /** Lines for the files attached to a message. */
  attachments(files: AttachmentInfo[]): string[];
  /** A message's text as written (the vault transcript neutralizes stray tags and links). */
  text?(text: string): string;
  /** A step's input as JSON text (made from its input when not given). */
  input?(input: unknown): string;
}

/** How much of a step's input is written out. */
export const STEP_INPUT_CHARS = 300;

/** A chat's messages and tool calls as Markdown lines. Text is already redacted in the database. */
export function renderItems(items: HistoryItem[], o: RenderOptions): string[] {
  const lines: string[] = [];
  for (const i of items) {
    if (i.type === 'tool') {
      const status =
        i.decision === 'rule_denied'
          ? 'blocked by rule'
          : i.decision === 'denied'
            ? 'denied'
            : i.ok === false
              ? 'failed'
              : 'ran';
      lines.push(
        `> Tool **${i.tool}** (${status}): \`${(o.input?.(i.input) ?? JSON.stringify(i.input)).slice(0, STEP_INPUT_CHARS).replace(/`/g, "'")}\``,
        '',
      );
      continue;
    }
    const who = `${NAMES[i.author] ?? i.author}${i.model ? ` (${i.model})` : ''}`;
    const label =
      i.kind === 'review'
        ? `${who}, second opinion`
        : i.kind === 'error'
          ? `${who}, error`
          : i.kind === 'note'
            ? 'Note'
            : who;
    lines.push(`## ${label}`, '', `*${o.when(i.createdAt)}*`, '', o.text ? o.text(i.text) : i.text, '');
    if (i.attachments?.length) lines.push(...o.attachments(i.attachments), '');
  }
  return lines;
}

/** A chat as a Markdown document, for "Export". */
export function chatToMarkdown(
  chat: Chat,
  project: Project,
  items: HistoryItem[],
  exportedAt = new Date(),
  stampLabel: 'Exported' | 'Updated' = 'Exported',
): string {
  const lines = [
    `# ${chat.title}`,
    '',
    `- Project: ${project.name} (${project.path})`,
    `- Model: ${NAMES[chat.provider]}${chat.model ? ` (${chat.model})` : ''}`,
    ...(chat.branch ? [`- Branch: ${chat.branch} (from ${chat.baseBranch ?? 'unknown'})`] : []),
    `- Started: ${chat.createdAt} UTC`,
    `- ${stampLabel}: ${exportedAt.toISOString()}`,
    '',
    ...renderItems(items, {
      when: (t) => `${t} UTC`,
      attachments: (files) => [`Attached: ${files.map((a) => `\`${a.path}\``).join(', ')}`],
    }),
  ];
  return `${lines.join('\n').trimEnd()}\n`;
}

export function safeFileName(title: string): string {
  const base = title
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');
  return base || 'chat';
}
