// The Nightport folder as an Obsidian vault: its folders, index notes, memory, the library, and
// reading notes back for the app. Plain Markdown only; no Obsidian API or plugin. No Electron imports.
import { knowledgeNote } from './knowledge';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { ChatFolders } from '../chat/folders';
import { insideFolder } from '../chat/inside';
import type { Logger } from '../log';
import { approvedNotes } from '../memory/tools';
import type { Store } from '../store/repo';
import { UserError } from '../store/repo';
import { PROVIDER_NAMES, type Chat, type Handoff, type SkillInfo, type VaultNote } from '../shared/types';
import { homeMarkdown, projectIndexMarkdown, projectIndexRel } from './indexes';
import { MEMORY_FILES, VAULT, absOf, classify, cleanRel, isHiddenRel, isMarkdownRel } from './layout';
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
  writeIfChanged,
  writeNote,
  encodeLinkPath,
} from './markdown';
import type { ChatRef } from './research';
import { claudeOwnSkills, listSkills } from './skills';
import { inertLine, inertMarkdown } from './inert';

const READ_MAX = 2 * 1024 * 1024;

function freeName(dir: string, name: string): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = name;
  for (let n = 2; existsSync(path.join(dir, candidate)) || existsSync(path.join(dir, `${candidate}.md`)); n++)
    candidate = `${stem} (${n})${ext}`;
  return candidate;
}

export class Vault {
  constructor(
    private readonly deps: { root: string; store: Store; db: DatabaseSync; log: Logger; folders: ChatFolders },
  ) {}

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

  writeHome(): void {
    this.quietly('home', () => writeIfChanged(absOf(this.root, VAULT.home), homeMarkdown(this.deps.db, this.skills())));
  }

  writeProjectIndex(projectId: number): void {
    this.quietly('project index', () => {
      mkdirSync(absOf(this.root, VAULT.projects), { recursive: true });
      const md = projectIndexMarkdown(this.deps.db, projectId);
      if (md) writeIfChanged(absOf(this.root, this.projectIndex(projectId)), md);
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
    return skillsNote(this.root, this.skills(), claudeOwnSkills(claudeConfigDirs));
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
   * research and imported notes that point back to it. Only that one property line changes.
   */
  chatRenamed(chatId: number, from?: string, to?: string): void {
    let chat;
    try {
      chat = this.deps.store.getChat(chatId);
    } catch {
      return;
    }
    if (from && to) this.relinkHandoffs(from, to);
    this.writeProjectIndex(chat.projectId);
    const link = noteLink(this.transcriptRel(chatId), chat.title);
    const rows = this.deps.db
      .prepare("SELECT path FROM vault_files WHERE chat_id = ? AND kind IN ('library', 'research', 'claude-ai')")
      .all(chatId) as { path: string }[];
    for (const { path: rel } of rows) {
      this.quietly('relink', () => {
        const file = absOf(this.root, rel);
        const text = readFileSync(file, 'utf8');
        const parsed = parseFrontMatter(text);
        if (!parsed.hasProps || !('chat' in parsed.props)) return;
        const next = text.replace(/^chat:.*$/m, `chat: ${JSON.stringify(link)}`);
        if (next !== text) writeAtomic(file, next);
      });
    }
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
   * Sent handoffs link to both chats' transcripts by path: after a chat's folder is renamed, those
   * links take the new name (as wikilinks, and as the encoded Markdown links used for odd names).
   */
  private relinkHandoffs(from: string, to: string): void {
    const dir = absOf(this.root, VAULT.handoffs);
    let names: string[];
    try {
      names = readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.md'));
    } catch {
      return;
    }
    // from and to are relative to chats\ and may hold a sidebar folder's directory; the transcript
    // inside is named after the last part only.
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
    for (const name of names)
      this.quietly('relink', () => {
        const file = path.join(dir, name);
        const text = readFileSync(file, 'utf8');
        if (!text.includes(from) && !text.includes(encodeLinkPath(from))) return;
        let next = text;
        for (const [a, b] of pairs) next = next.split(a).join(b);
        if (next !== text) writeAtomic(file, next);
      });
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
