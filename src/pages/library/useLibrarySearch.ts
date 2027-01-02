// One search over all of the Library: what they remember, skills, guides, and the things on the map. Each list is read
// when I first type, and again when I come back to the page.
import { useEffect, useMemo, useState } from 'react';
import type { KnowledgeSearch } from '../../../electron/knowledge/retrieve';
import type { GraphNode, NoteItem, SkillCardUse } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { maskGraph } from '../../brain/maskGraph';
import { useRecording } from '../../recording';
import { isRemote } from '../../remote/bridge';
import { bestOf } from './match';

const WAIT_MS = 180;
/** How many of each kind are shown; the page each belongs to has the rest. */
export const EACH = 4;

export interface LibraryFound {
  /** The words these are the answer to. */
  asked: string;
  facts: { list: NoteItem[]; total: number };
  skills: { list: SkillCardUse[]; total: number };
  guides: { list: KnowledgeSearch['hits']; total: number; unsure: boolean };
  things: { list: GraphNode[]; total: number };
  /** What could not be searched, in words. */
  missed: string[];
}

interface Lists {
  facts: NoteItem[];
  skills: SkillCardUse[];
  things: GraphNode[];
  missed: string[];
}

const top = <T>(list: T[]) => ({ list: list.slice(0, EACH), total: list.length });

export function useLibrarySearch(query: string, projectId: number | null): LibraryFound | null {
  const asked = query.trim();
  const { redactor: rec, version } = useRecording();
  const [lists, setLists] = useState<Lists | null>(null);
  const [guides, setGuides] = useState<{ asked: string; answer: KnowledgeSearch | null } | null>(null);
  const wanted = asked !== '';

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const missed: string[] = [];
    const or = <T>(p: Promise<T>, none: T, what: string) =>
      p.catch(() => {
        missed.push(what);
        return none;
      });
    void Promise.all([
      or(unwrap(api.notes.list({})), [], 'what they remember'),
      or(
        unwrap(api.skills.list()).then((r) => r.cards),
        [],
        'skills',
      ),
      or(
        unwrap(api.graph.snapshot()).then((g) => maskGraph(g, rec)?.nodes ?? []),
        [],
        'the map',
      ),
    ]).then(([notes, skills, nodes]) => {
      if (!live) return;
      setLists({
        facts: notes.filter((n) => n.status !== 'rejected'),
        skills,
        // What they remember is a list of its own here.
        things: nodes.filter((n) => n.type !== 'memory'),
        missed,
      });
    });
    return () => {
      live = false;
    };
    // The masker stands still until recording mode changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, version]);

  useEffect(() => {
    if (!asked) return;
    // The phone has no guides: its page says so.
    if (isRemote) return setGuides({ asked, answer: null });
    let live = true;
    const t = setTimeout(() => {
      unwrap(api.knowledge.search({ projectId, query: asked.slice(0, 500), limit: EACH }))
        .then((answer) => live && setGuides({ asked, answer }))
        .catch(() => live && setGuides({ asked, answer: null }));
    }, WAIT_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [asked, projectId]);

  return useMemo(() => {
    if (!asked || !lists || guides?.asked !== asked) return null;
    const { answer } = guides;
    return {
      asked,
      facts: top(bestOf(lists.facts, asked, (n) => ({ name: rec.text(n.text), rest: n.projectName ?? '' }))),
      skills: top(
        bestOf(lists.skills, asked, (s) => ({ name: `${s.title} ${s.name}`, rest: `${s.description} ${s.group}` })),
      ),
      guides: {
        list: answer && answer.gap?.level !== 'none' ? answer.hits : [],
        total: answer && answer.gap?.level !== 'none' ? answer.total : 0,
        unsure: answer?.gap?.level === 'weak',
      },
      things: top(
        bestOf(lists.things, asked, (n) => ({ name: n.label, rest: `${n.sub ?? ''} ${n.path ?? ''} ${n.gist ?? ''}` })),
      ),
      missed: [...lists.missed, ...(!answer && !isRemote ? ['guides'] : [])],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, lists, guides, version]);
}
