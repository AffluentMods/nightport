// What a phone reads of the PC's library since 2.0 (docs/contracts.md, section 3): the built-in guides, what the AIs
// remember, and how far a team is. Each through the window's own checked call, and made safe for a phone here.
// Roblox guides need a project with its support on, so a phone, which asks for no project, never gets them.
import type { KnowledgeCard, KnowledgeMap, KnowledgeTopics } from '../knowledge/catalog';
import type { KnowledgeRead, KnowledgeSearch } from '../knowledge/retrieve';
import type { NoteItem, Team } from '../shared/types';
import { LinkError, invalid, notFound } from './core';
import { phoneLabel, phoneText } from './phone-safe';

type Run = <T>(channel: string, input?: unknown) => Promise<T>;

/** The longest a remembered fact is on a phone. A longer one can't be read whole, so it is decided on the PC. */
const NOTE_CHARS = 4000;
const NOTES = 300;
const GUIDE_REF = /^[a-z0-9/-]{1,160}(?:#[^\s#@]{1,80})?(?:@\d{1,9})?$/;
const SLUG = /^[a-z0-9-]{1,80}$/;

const cardOf = (c: KnowledgeCard) => ({
  id: c.id,
  title: c.title,
  summary: c.summary,
  evidence: c.evidence,
  reviewed: c.reviewed,
  freshness: c.freshness,
});

const noteOf = (n: NoteItem) => {
  const text = phoneText(n.text, NOTE_CHARS);
  return {
    id: String(n.id),
    text,
    project: n.projectName ? phoneLabel(n.projectName, 80) : null,
    chat: n.chatTitle ? phoneLabel(n.chatTitle, 120) : null,
    ...(text.length > NOTE_CHARS ? { answerOnPc: true } : {}),
  };
};

export function phoneLibrary(run: Run) {
  const notes = (status: NoteItem['status']) => run<NoteItem[]>('notes:list', { status });
  return {
    guides: async () => {
      const m = await run<KnowledgeMap>('knowledge:map', { projectId: null });
      return {
        entries: m.entries,
        workspaces: m.workspaces
          .filter((w) => w.entries > 0)
          .map((w) => ({ id: w.id, title: w.title, entries: w.entries })),
      };
    },
    guideTopics: async (workspace: string, topic: string | null, offset: number) => {
      if (!SLUG.test(workspace) || (topic !== null && !SLUG.test(topic))) throw invalid();
      const t = await run<KnowledgeTopics>('knowledge:topics', {
        projectId: null,
        workspace,
        ...(topic === null ? {} : { topic }),
        offset,
      });
      return {
        topics: t.topics,
        entries: t.entries.map(cardOf),
        total: t.total,
        next: t.next,
      };
    },
    guideSearch: async (query: string) => {
      const asked = query.trim();
      if (!asked || asked.length > 500) throw invalid('Write 1 to 500 characters.');
      const s = await run<KnowledgeSearch>('knowledge:search', {
        projectId: null,
        query: asked,
        limit: 10,
      });
      return {
        entries: s.hits.map(cardOf),
        total: s.total,
        gap: s.gap ? s.gap.level : null,
      };
    },
    guide: async (ref: string) => {
      if (!GUIDE_REF.test(ref)) throw invalid();
      const e = (
        await run<KnowledgeRead>('knowledge:read', {
          projectId: null,
          ids: [ref],
        })
      ).entries[0];
      if (!e) throw notFound('That guide is no longer on your computer.');
      return {
        ...cardOf({ ...e, summary: '', chars: 0 }),
        when: e.when,
        body: e.body,
        next: e.next,
        sources: e.sources,
      };
    },
    memory: async () => {
      const [pending, known] = await Promise.all([notes('pending'), notes('approved')]);
      return {
        pending: pending.slice(0, NOTES).map(noteOf),
        known: known.slice(0, NOTES).map(noteOf),
        more: Math.max(0, known.length - NOTES),
      };
    },
    memoryDecide: async (id: string, raw: unknown) => {
      const keep = (raw as { keep?: unknown } | null)?.keep;
      if (typeof keep !== 'boolean') throw invalid();
      const note = (await notes('pending')).find((n) => String(n.id) === id);
      if (keep) {
        // Only what still waits: one I turned down on the PC meanwhile doesn't come back by a press here.
        if (!note) throw new LinkError(409, 'changed', 'That was answered on your computer already.');
        if (noteOf(note).answerOnPc)
          throw new LinkError(403, 'forbidden', 'That is too long to read here. Answer on your computer.');
      } else if (!note && !(await notes('approved')).some((n) => String(n.id) === id))
        throw notFound('That is no longer on your computer.');
      await run('notes:decide', { id: Number(id), approve: keep });
      return null;
    },
    teams: async () =>
      (await run<Team[]>('teams:list')).map((t) => ({
        id: String(t.id),
        projectId: String(t.projectId),
        leadChatId: t.leadChatId === null ? null : String(t.leadChatId),
        builders: t.builders.map(String),
        jobs: Object.fromEntries(Object.entries(t.jobs).map(([id, j]) => [id, phoneLabel(j.name, 60)])),
        paused: t.paused,
        // Titles only: what a task says in full, its files and its report stay in the chats they are in.
        tasks: t.tasks
          .filter((x) => x.state !== 'dropped')
          .map((x) => ({
            n: x.n,
            title: phoneText(x.title, 200),
            state: x.state,
            chatId: x.chatId === null ? null : String(x.chatId),
          })),
      })),
  };
}
