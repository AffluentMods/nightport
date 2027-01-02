// What a project's page shows, read while it is open: who works, what they changed, what waits for me and how the
// folder is. One look at a time at anything that goes through the folder, and none while the window is hidden.
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AndroidStatus,
  Chat,
  Deliverable,
  DiffStat,
  Handoff,
  Project,
  ProjectAssetEntry,
  ProjectFolderState,
  RunningTurn,
  SkillCardUse,
} from '../../../electron/shared/types';
import { EDITOR_PROVIDERS } from '../../../electron/shared/types';
import type { KnowledgeMap } from '../../../electron/knowledge/catalog';
import type { VerifyRun } from '../../../electron/shared/verification';
import { api, unwrap } from '../../api';
import { Rested } from '../../rested';
import { beforeWords, otherCopies, pointsOf, undoCalls, type UndoPoint } from '../../components/changes/undoCalls';
import { lastUsed } from './words';

export interface Change {
  chatId: number;
  provider: string;
  target: string;
  timestamp: number;
}

const POLL_MS = 2500;
/** How often what changes slowly is read again while I look at the page. */
const SLOW_POLL_MS = 30_000;
/** So many chats, the last used first, are asked what their files can go back to. */
const CHATS_READ = 40;

/** What the files of a chat can go back to. */
export interface ProjectPoint {
  chat: Chat;
  at: number;
  label: string;
  /** Before this message, from the saved copies. Null: a saved point of the chat's own copy, by its id. */
  messageId: number | null;
  id: number;
}

async function pointsIn(chat: Chat): Promise<ProjectPoint[]> {
  const store = undoCalls();
  const [turns, copies] = await Promise.all([
    store ? unwrap(store.turns({ chatId: chat.id, limit: 500 })).catch((): UndoPoint[] => []) : [],
    chat.worktreePath && chat.branch ? unwrap(api.git.checkpoints({ chatId: chat.id })).catch(() => []) : [],
  ]);
  return [
    ...pointsOf(turns).map((t) => ({
      chat,
      at: t.at,
      label: beforeWords(t.label),
      messageId: t.messageId,
      id: t.turn,
    })),
    ...otherCopies(copies, turns).map((c) => ({ chat, at: c.id, label: c.label, messageId: null, id: c.id })),
  ];
}

export function useProjectData({
  project,
  chats,
  phone,
  ownChecks,
  guides,
  setUp,
}: {
  project: Project;
  chats: Chat[];
  /** A phone app: look for a phone. */
  phone: boolean;
  /** Ordinary checks (no game's) on this computer. */
  ownChecks: boolean;
  guides: boolean;
  /** Another set-up: what follows from it is read again. */
  setUp: unknown;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [turns, setTurns] = useState<RunningTurn[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [assets, setAssets] = useState<ProjectAssetEntry[] | null>(null);
  const [picture, setPicture] = useState<{ url: string; name: string } | null>(null);
  /** undefined: not read yet; null: no Git history to compare with. */
  const [diff, setDiff] = useState<DiffStat | null | undefined>(undefined);
  const [folder, setFolder] = useState<ProjectFolderState | undefined>(undefined);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [android, setAndroid] = useState<AndroidStatus | null | 'failed'>(null);
  const [points, setPoints] = useState<ProjectPoint[]>([]);
  const [skills, setSkills] = useState<SkillCardUse[]>([]);
  const [knowledge, setKnowledge] = useState<KnowledgeMap | null>(null);
  const [runs, setRuns] = useState<VerifyRun[] | null>(null);

  const ids = useMemo(() => new Set(chats.map((c) => c.id)), [chats]);

  /** Counts the times a turn here ended: only then can there be new files. */
  const [ended, setEnded] = useState(0);
  const running = useRef<RunningTurn[]>([]);

  // What's live: running turns and the files they changed, read every few seconds while visible.
  useEffect(() => {
    let alive = true;
    // An answer that fails is asked for again at the next tick.
    const live = new Rested(async () => {
      const [t, w] = await Promise.all([unwrap(api.tasks.list()), unwrap(api.graph.watchActivity())]);
      if (!alive) return;
      const mine = t.turns.filter((x) => ids.has(x.chatId));
      const on = (x: RunningTurn) => mine.some((y) => y.chatId === x.chatId && y.startedAt === x.startedAt);
      if (running.current.some((x) => !on(x))) setEnded((n) => n + 1);
      running.current = mine;
      setTurns(mine);
      setChanges(
        w
          .filter((e) => e.kind === 'write' && e.projectId === project.id)
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 8),
      );
    }, POLL_MS);
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setNow(Date.now());
      live.soon();
    };
    const onVisibility = () => tick();
    tick();
    const t = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      live.stop();
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ids, project.id]);

  // Another project: nothing of the last one's stays on screen.
  useEffect(() => {
    setAssets(null);
    setPicture(null);
    setDiff(undefined);
    setFolder(undefined);
    setKnowledge(null);
    setRuns(null);
    running.current = [];
  }, [project.id]);

  // What changes slowly: read when the page opens, when I come back to the window, now and then, and as
  // agents work (below).
  const [again, setAgain] = useState(0);
  const working = turns.length;
  const projectNow = useRef(project.id);
  projectNow.current = project.id;
  useEffect(() => {
    const more = () => {
      if (!document.hidden) setAgain((n) => n + 1);
    };
    const t = window.setInterval(more, SLOW_POLL_MS);
    window.addEventListener('focus', more);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('focus', more);
    };
  }, []);
  // These go through the project's folder, seconds on a busy PC: one reading of each at a time.
  const looks = useMemo(() => {
    const projectId = project.id;
    const same = () => projectNow.current === projectId;
    return [
      new Rested(
        () =>
          unwrap(api.artworkVault.listProjectAssets({ projectId }))
            .then((list) => same() && setAssets([...list].sort((a, b) => b.mtimeMs - a.mtimeMs)))
            .catch(() => same() && setAssets((cur) => cur ?? [])),
        POLL_MS,
      ),
      new Rested(
        () =>
          unwrap(api.git.projectDiffStat({ projectId }))
            .then((d) => same() && setDiff(d))
            .catch(() => same() && setDiff(null)),
        POLL_MS,
      ),
    ];
  }, [project.id]);
  useEffect(() => () => looks.forEach((f) => f.stop()), [looks]);
  useEffect(() => looks.forEach((f) => f.soon()), [looks, again]);
  // Once an agent finished; what the last one left shows at once.
  useEffect(() => {
    if (!ended) return;
    for (const f of looks)
      if (running.current.length) f.soon();
      else void f.now();
  }, [ended]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    void unwrap(api.projects.folders())
      .then((all) => alive && setFolder(all.find((f) => f.projectId === project.id)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [project.id, again]);
  useEffect(() => {
    let alive = true;
    void unwrap(api.deliverables.list({ projectId: project.id, status: 'pending' }))
      .then((d) => alive && setDeliverables(d))
      .catch(() => alive && setDeliverables([]));
    void unwrap(api.handoffs.list({ status: 'draft' }))
      .then((h) => alive && setHandoffs(h.filter((x) => x.projectId === project.id)))
      .catch(() => alive && setHandoffs([]));
    return () => {
      alive = false;
    };
  }, [project.id, working, again]);
  useEffect(() => {
    let alive = true;
    void unwrap(api.skills.list())
      .then((s) => alive && setSkills(s.cards))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  // Its kinds of work can change in the set-up, and Roblox support in Checks: read again with the rest.
  useEffect(() => {
    if (!guides) return;
    let alive = true;
    void unwrap(api.knowledge.map({ projectId: project.id }))
      .then((m) => alive && setKnowledge(m))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [guides, project.id, setUp, again]);
  useEffect(() => {
    if (!ownChecks) return;
    let asked = 0;
    const read = () => {
      const mine = ++asked;
      void unwrap(api.verification.runs({ projectId: project.id }))
        .then((list) => mine === asked && setRuns(list))
        .catch(() => mine === asked && setRuns((was) => was ?? []));
    };
    read();
    const off = api.verification.onChanged((id) => id === project.id && read());
    return () => {
      asked = -1;
      off();
    };
  }, [ownChecks, project.id, again]);
  // What the files of its chats can go back to, one chat after the other.
  const readable = chats
    .filter((c) => c.worktreePath || (EDITOR_PROVIDERS as readonly string[]).includes(c.provider))
    .sort((x, y) => (lastUsed(y) ?? 0) - (lastUsed(x) ?? 0))
    .slice(0, CHATS_READ);
  const copyKey = readable.map((c) => c.id).join(',');
  const [restored, setRestored] = useState(0);
  useEffect(() => undoCalls()?.onChanged(() => setRestored((n) => n + 1)), []);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const all: ProjectPoint[] = [];
      for (const chat of readable) {
        all.push(...(await pointsIn(chat)));
        if (!alive) return;
      }
      setPoints(all.sort((x, y) => y.at - x.at));
    })();
    return () => {
      alive = false;
    };
  }, [copyKey, ended, restored]); // eslint-disable-line react-hooks/exhaustive-deps
  // Asked for here: nothing else has looked for a phone since Nightport started, or since it was unplugged.
  useEffect(() => {
    if (!phone) return;
    let alive = true;
    void unwrap(api.android.refresh())
      .then((s) => alive && setAndroid(s))
      .catch(() => alive && setAndroid('failed'));
    return () => {
      alive = false;
    };
  }, [phone, again]);

  // The newest picture in the project's assets, for the page when there's no phone.
  const newestImage = assets?.find((a) => a.kind === 'image') ?? null;
  useEffect(() => {
    if (!newestImage) return;
    let alive = true;
    void unwrap(api.artworkVault.projectMedia({ projectId: newestImage.projectId, relPath: newestImage.relPath }))
      .then((url) => alive && url && setPicture({ url, name: newestImage.name }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [newestImage?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    now,
    turns,
    changes,
    assets,
    picture,
    diff,
    folder,
    deliverables,
    handoffs,
    android,
    points,
    skills,
    knowledge,
    runs,
    lookAgain: () => setAgain((n) => n + 1),
    wentBack: () => setRestored((n) => n + 1),
  };
}
