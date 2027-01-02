// Where I was in the guides, for each project, while the app is open: a guide opens on a page of its own, and Back
// finds the question, the subject and the row again. Never written down.
import { useEffect, useState } from 'react';
import type { WorkspaceId } from '../../../electron/shared/workspace';
import { api } from '../../api';

export interface GuidePlace {
  query: string;
  /** Undefined until I pick or close one: then it is the project's own kind of work. */
  subject: WorkspaceId | null | undefined;
  topic: string | null;
  /** The guide that was opened from here: its row gets the keyboard again. */
  from: string | null;
}

const NOWHERE: GuidePlace = { query: '', subject: undefined, topic: null, from: null };
const places = new Map<number | null, GuidePlace>();

export const placeOf = (projectId: number | null): GuidePlace => places.get(projectId) ?? NOWHERE;
export const keepPlace = (projectId: number | null, place: GuidePlace): void => void places.set(projectId, place);

/** Counts the times what this project may see could have changed: a game's Roblox guides come and go. */
export function useGuidesChanged(projectId: number | null): [number, () => void] {
  const [n, setN] = useState(0);
  useEffect(() => {
    const more = () => setN((x) => x + 1);
    const mine = (id: number) => {
      if (id === projectId) more();
    };
    window.addEventListener('focus', more);
    const offs = [api.games.onChanged(mine), api.gameStudio.onChanged(mine)];
    return () => {
      window.removeEventListener('focus', more);
      offs.forEach((off) => off());
    };
  }, [projectId]);
  return [n, () => setN((x) => x + 1)];
}

export const wordsOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
