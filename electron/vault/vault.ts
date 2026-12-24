// The Nightport folder as an Obsidian vault: its folders, index notes, memory, the library, and
// reading notes back for the app. Plain Markdown only; no Obsidian API or plugin. No Electron imports.
import { knowledgeNote } from './knowledge';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { ChatFolders } from '../chat/folders';
import { insideFolder } from '../chat/inside';
import type { Logger } from '../log';
import { type SmallFiles, writtenHere } from '../small-files';
import { approvedNotes } from '../memory/tools';
import type { Store } from '../store/repo';
import { UserError } from '../store/repo';
import { PROVIDER_NAMES, type Chat, type Handoff, type SkillInfo, type VaultNote } from '../shared/types';
import { homeMarkdown, projectIndexMarkdown, projectIndexRel } from './indexes';
import { MEMORY_FILES, VAULT, absOf, classify, cleanRel, isHiddenRel, isMarkdownRel, transcriptRelOf } from './layout';
import { ensureMemoryFiles, memoryPreamble, readMemory, skillsNote, writeMemoryNotes } from './memory';
import {
  MY_AUTHOR,
  embedLink,
  frontMatter,
  fromSqlUtc,
  localIso,
  modelAuthor,
  noteLink,
  parseFrontMatter,
  prop,
  provenance,
  tagSlug,
  vaultName,
  writeAtomic,
  writeNote,
  encodeLinkPath,
} from './markdown';
import type { ChatRef } from './research';
import { claudeOwnSkills, listSkills } from './skills';
import { inertFile, inertLine, inertMarkdown } from './inert';

const READ_MAX = 2 * 1024 * 1024;

function freeName(dir: string, name: string): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = name;
  for (let n = 2; existsSync(path.join(dir, candidate)) || existsSync(path.join(dir, `${candidate}.md`)); n++)
    candidate = `${stem} (${n})${ext}`;
  return candidate;
}

/**
 * Sent handoffs link to both chats' transcripts by path: after a chat's folder is renamed, those
 * links take the new name (as wikilinks, and as the encoded Markdown links used for odd names).
 * from and to are relative to chats\ and may hold a sidebar folder's directory; the transcript
 * inside is named after the last part only.
 */
function handoffLinks(from: string, to: string): (text: string) => string {
  const fromLeaf = from.split('/').pop()!;
  const toLeaf = to.split('/').pop()!;
  const pairs: [string, string][] = [
    [`${VAULT.chats}/${from}/`, `${VAULT.chats}/${to}/`],
    [encodeLinkPath(`${VAULT.chats}/${from}/`), encodeLinkPath(`${VAULT.chats}/${to}/`)],
    ...((fromLeaf === toLeaf
      ? []
      : [
          [`/${fromLeaf}.md`, `/${toLeaf}.md`],
          [`/${fromLeaf}|`, `/${toLeaf}|`],
          [`/${fromLeaf}]]`, `/${toLeaf}]]`],
          [`/${encodeLinkPath(fromLeaf)}.md`, `/${encodeLinkPath(toLeaf)}.md`],
        ]) as [string, string][]),
  ];
  return (text) =>
    text.includes(from) || text.includes(encodeLinkPath(from))
      ? pairs.reduce((t, [a, b]) => t.split(a).join(b), text)
      : text;
}

/** A note that names another one by its path, and how its text changes. */
interface Relink {
  file: string;
  change: (text: string) => string;
}
/** What changes in which notes for one renamed chat folder: in every handoff, and in its own. */
interface Renamed {
  handoffs: Relink['change'] | null;
  linked: Relink[];
}

export class Vault {
  private readonly files: SmallFiles;
  /** Renamed chat folders the notes don't all follow yet; the first one is being seen to. */
  private readonly renamed: Renamed[] = [];
  private relinking: Promise<void> | null = null;

  constructor(
    private readonly deps: {
      root: string;
      store: Store;
      db: DatabaseSync;
      log: Logger;
      folders: ChatFolders;
      /** Who writes the index notes: a thread of its own in the app. */
      files?: SmallFiles;
    },
  ) {
    this.files = deps.files ?? writtenHere;
  }

  get root(): string {
    return this.deps.root;
  }

  /** Folders, my memory files (only if missing), and the generated notes. Never throws. */
  init(): void {
    try {
      for (const dir of [VAULT.chats, VAULT.library, VAULT.research, VAULT.projects, VAULT.skills])
        mkdirSync(absOf(this.root, dir), { recursive: true });
      ensureMemoryFiles(this.root);
      writeMemoryNotes(this.root, this.deps.db);
      for (const p of this.deps.store.listProjects()) this.writeProjectIndex(p.id);
      this.writeHome();
    } catch (e) {
      this.deps.log.error('vault_init_failed', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  skills(): SkillInfo[] {
    return listSkills(this.root);
  }

  projectIndex(projectId: number): string {
    return projectIndexRel(this.deps.db, projectId);
  }

  private quietly(what: string, fn: () => void): void {
    try {
      fn();
    } catch (e) {
      this.deps.log.warn('vault_write_failed', { what, error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** A note I generate, written when it says something else than the one there. */
  private generated(what: string, file: string, raw: string): void {
    const failed = (error: string) => this.deps.log.warn('vault_write_failed', { what, error });
    this.files.replace(file, inertFile(raw), failed, true);
  }

  writeHome(): void {
    this.quietly('home', () =>
      this.generated('home', absOf(this.root, VAULT.home), homeMarkdown(this.deps.db, this.skills())),
    );
  }

  writeProjectIndex(projectId: number): void {
    this.quietly('project index', () => {
      const md = projectIndexMarkdown(this.deps.db, projectId);
      if (md) this.generated('project index', absOf(this.root, this.projectIndex(projectId)), md);
    });
  }

  writeMemoryNotes(): void {
    this.quietly('memory notes', () => writeMemoryNotes(this.root, this.deps.db));
  }

  /** What every model is told at the start of a chat in this project. */
  preamble(projectId: number): string {
    return memoryPreamble(readMemory(this.root), approvedNotes(this.deps.db, projectId));
  }

  /** What every chat is told about the vault's knowledge base ('' when there is none). */
  knowledgeNote(): string {
    return knowledgeNote(this.root);
  }

  /** The skills list for Codex and Gemini, which read a SKILL.md when a task matches. */
  /** The skills list for Codex and Gemini: mine, and Claude Code's own (from these config folders). */
  skillsNote(claudeConfigDirs: readonly string[] = []): string {
    return skillsNote(this.root, this.skills(), claudeOwnSkills(claudeConfigDirs, this.root));
  }

  memoryFile(file: 'about-me' | 'rules'): string {
    ensureMemoryFiles(this.root);
    return absOf(this.root, file === 'about-me' ? MEMORY_FILES.aboutMe : MEMORY_FILES.rules);
  }

  /** A chat as research and imports need it: its title, folder and project. */
  chatRef(chatId: number): ChatRef | null {
    const row = this.deps.db
      .prepare(
        'SELECT c.id, c.title, c.folder, p.name AS projectName FROM chats c JOIN projects p ON p.id = c.project_id WHERE c.id = ?',
      )
      .get(chatId) as ChatRef | undefined;
    return row ?? null;
  }

  /** A chat's transcript, relative to the vault. */
  private transcriptRel(chatId: number): string {
    const folder = this.deps.folders.folderRel(chatId);
    return `${folder}/${path.posix.basename(folder)}.md`;
  }

  /**
   * After a chat's folder took a new name: the project's index, and the chat link in library,
   * research and imported notes that point back to it. Only that one property line changes. In the
   * background: every handoff note ever sent is read for it.
   */
  chatRenamed(chatId: number, from?: string, to?: string): void {
    try {
      const chat = this.deps.store.getChat(chatId);
      this.writeProjectIndex(chat.projectId);
      // Worked out now: by the time its turn comes the chat may be archived.
      this.renamed.push(this.relinksOf(chat, from, to));
    } catch {
      return;
    }
    this.follow();
  }

  private follow(): void {
    this.relinking ??= this.relinkAll().finally(() => {
      this.relinking = null;
      if (this.renamed.length) this.follow();
    });
  }

  /** Resolves when the notes follow every folder renamed so far. */
  async settled(): Promise<void> {
    while (this.relinking) await this.relinking;
  }

  /** On the way out, before the database closes: what the background had not got to is done now. */
  finish(): void {
    for (const r of this.renamed.splice(0))
      this.quietly('relink', () => {
        const { handoffs, linked } = r;
        const dir = absOf(this.root, VAULT.handoffs);
        if (handoffs && existsSync(dir))
          for (const name of readdirSync(dir))
            if (/\.md$/i.test(name)) this.relink({ file: path.join(dir, name), change: handoffs });
        for (const l of linked) this.relink(l);
      });
  }

  /** One rename after the other, in the order they came. */
  private async relinkAll(): Promise<void> {
    for (let r; (r = this.renamed[0]); this.renamed.shift())
      try {
        const { handoffs, linked } = r;
        const dir = absOf(this.root, VAULT.handoffs);
        const names = handoffs ? await readdir(dir).catch(() => []) : [];
        const all = [
          ...names.filter((n) => /\.md$/i.test(n)).map((n) => ({ file: path.join(dir, n), change: handoffs! })),
          ...linked,
        ];
        for (const l of all) {
          const text = await readFile(l.file, 'utf8').catch(() => null);
          // finish() has done them all.
          if (this.renamed[0] !== r) return;
          // Read again and written in one step, so nothing that was written in between is lost.
          if (text !== null && l.change(text) !== text) this.relink(l);
        }
      } catch (e) {
        this.deps.log.warn('vault_write_failed', { what: 'relink', error: e instanceof Error ? e.message : String(e) });
      }
  }

  private relink({ file, change }: Relink): void {
    this.quietly('relink', () => {
      const text = readFileSync(file, 'utf8');
      const next = change(text);
      if (next !== text) writeAtomic(file, next);
    });
  }

  private relinksOf(chat: Chat, from?: string, to?: string): Renamed {
    const link = noteLink(chat.folder ? transcriptRelOf(chat.folder) : this.transcriptRel(chat.id), chat.title);
    const rows = this.deps.db
      .prepare("SELECT path FROM vault_files WHERE chat_id = ? AND kind IN ('library', 'research', 'claude-ai')")
      .all(chat.id) as { path: string }[];
    const change = (text: string) => {
      const parsed = parseFrontMatter(text);
      if (!parsed.hasProps || !('chat' in parsed.props)) return text;
      return text.replace(/^chat:.*$/m, () => `chat: ${JSON.stringify(link)}`);
    };
    return {
      handoffs: from && to ? handoffLinks(from, to) : null,
      linked: rows.map(({ path: rel }) => ({ file: absOf(this.root, rel), change })),
    };
  }

  /**
   * "Move to library": copies an artifact into library\ with properties linking back to its chat.
   * A Markdown file gets the properties itself; anything else gets a note beside it that embeds it.
   * Returns the library note, relative to the vault.
   */
  moveToLibrary(chatId: number, rel: string, now = new Date()): string {
    if (!/^artifacts[\\/]/.test(rel)) throw new UserError('Only files a model made (artifacts) go to the library.');
    const src = this.deps.folders.resolve(chatId, rel);
    let size: number;
    try {
      const st = statSync(src);
      if (!st.isFile()) throw new Error('not a file');
      size = st.size;
    } catch {
      throw new UserError('That file is gone.');
    }
    if (size > 20 * 1024 * 1024) throw new UserError('That file is over 20 MB, too big for the library.');
    const chat = this.deps.store.getChat(chatId);
    const project = this.deps.store.getProject(chat.projectId);
    const lib = absOf(this.root, VAULT.library);
    mkdirSync(lib, { recursive: true });
    const ext = path
      .extname(src)
      .toLowerCase()
      .replace(/[^a-z0-9.]/g, '');
    const stem = vaultName(path.basename(src, path.extname(src))) || 'artifact';
    const name = freeName(lib, `${stem}${ext}`);
    // Last in every properties block below, so the artifact's own front matter can't claim another
    // author or trust.
    const prov = provenance({
      id: `library-${randomUUID()}`,
      ...modelAuthor(chat.provider),
      trust: 'model-authored',
      created: localIso(now),
    });
    const props = {
      title: stem,
      switchboard: 'library',
      chat_id: chat.id,
      chat: noteLink(this.transcriptRel(chatId), chat.title),
      project: project.name,
      from: `${this.deps.folders.folderRel(chatId)}/${rel.replace(/\\/g, '/')}`,
      moved: localIso(now),
      tags: ['switchboard/library', `project/${tagSlug(project.name)}`],
    };
    if (isMarkdownRel(name)) {
      const parsed = parseFrontMatter(readFileSync(src, 'utf8'));
      // The body is model-written: made inert, like everything Nightport writes from a model.
      writeNote(
        path.join(lib, name),
        `${frontMatter({ ...parsed.props, ...props, ...prov })}${inertMarkdown(parsed.body.replace(/^\n+/, ''))}`,
      );
      return `${VAULT.library}/${name}`;
    }
    copyFileSync(src, path.join(lib, name));
    const fileRel = `${VAULT.library}/${name}`;
    const embed = /\.(png|jpe?g|gif|webp|svg|pdf)$/i.test(name) ? embedLink(fileRel) : `- ${noteLink(fileRel, name)}`;
    writeNote(
      path.join(lib, `${name}.md`),
      `${frontMatter({ ...props, title: name, file: noteLink(fileRel, name), ...prov })}# ${name}\n\n${embed}\n`,
    );
    return `${fileRel}.md`;
  }

  /**
   * A handoff I sent (Phase 10.6), in handoffs\: my final text, then the model's draft below a
   * divider. Operator-approved: I read it and sent it as mine.
   */
  writeHandoff(h: Handoff, target: Chat): string {
    const dir = absOf(this.root, VAULT.handoffs);
    mkdirSync(dir, { recursive: true });
    const when = fromSqlUtc(h.decidedAt ?? h.createdAt);
    const project = this.deps.store.getProject(h.projectId);
    const rel = `${VAULT.handoffs}/${localIso(when).slice(0, 10)} ${vaultName(h.summary, 60) || 'Handoff'} (${h.id}).md`;
    const proposer = PROVIDER_NAMES[h.proposer];
    const lines = [
      frontMatter({
        title: h.summary,
        switchboard: 'handoff',
        handoff_id: h.id,
        proposer: h.proposer,
        from_tier: h.fromTier,
        to_tier: h.targetTier,
        from_chat: noteLink(this.transcriptRel(h.chatId), h.chatTitle),
        to_chat: noteLink(this.transcriptRel(target.id), target.title),
        project: project.name,
        confirmed: h.confirmed,
        tags: ['switchboard/handoff', `project/${tagSlug(project.name)}`],
        ...provenance({ id: `handoff-${h.id}`, ...MY_AUTHOR, trust: 'operator-approved', created: localIso(when) }),
      }),
      '> [!note] A handoff you sent',
      `> ${proposer} proposed it in ${noteLink(this.transcriptRel(h.chatId), h.chatTitle)}; you read it and sent it to ${noteLink(this.transcriptRel(target.id), target.title)} as your message. Your text first, ${proposer}'s draft below.`,
      '',
      `# ${inertLine(h.summary)}`,
      '',
      inertMarkdown(h.finalText ?? ''),
      '',
      '---',
      '',
      `## ${proposer}'s draft`,
      '',
      inertMarkdown(h.draft),
      '',
    ];
    writeNote(path.join(this.root, ...rel.split('/')), lines.join('\n'));
    return rel;
  }

  /** A vault path from the page, checked: inside the vault (links resolved), no dot folders. */
  resolve(input: string): { rel: string; abs: string } {
    const rel = cleanRel(input);
    if (!rel || isHiddenRel(rel)) throw new UserError("That isn't a note in the Nightport folder.");
    const abs = absOf(this.root, rel);
    if (!insideFolder(this.root, abs)) throw new UserError("That isn't a note in the Nightport folder.");
    return { rel, abs };
  }

  /** A note for the app's read-only view. */
  read(input: string): VaultNote {
    const { rel, abs } = this.resolve(input);
    if (!isMarkdownRel(rel)) throw new UserError('Only Markdown notes open here.');
    let st;
    try {
      st = statSync(abs);
    } catch {
      throw new UserError('That note is gone.');
    }
    if (!st.isFile()) throw new UserError('That is a folder.');
    if (st.size > READ_MAX) throw new UserError('That note is too large to show here. Open it in Obsidian.');
    const parsed = parseFrontMatter(readFileSync(abs, 'utf8'));
    const where = classify(rel);
    const linked = Number(prop(parsed.props, 'chat_id'));
    const url = prop(parsed.props, 'url');
    return {
      path: rel,
      kind: where.kind,
      // A skill's SKILL.md is titled by the skill's name, not by its file name.
      title:
        prop(parsed.props, 'title') ??
        (/(^|\/)SKILL\.md$/i.test(rel) ? prop(parsed.props, 'name') : undefined) ??
        path.posix.basename(rel).replace(/\.(md|markdown)$/i, ''),
      props: parsed.props,
      body: parsed.body,
      chatId: where.chatId ?? (Number.isInteger(linked) && linked > 0 ? linked : null),
      url: url?.startsWith('https://claude.ai/') ? url : null,
      size: st.size,
      modifiedAt: st.mtime.toISOString(),
      fromWeb: where.kind === 'research' || where.kind === 'claude-ai',
    };
  }
}
