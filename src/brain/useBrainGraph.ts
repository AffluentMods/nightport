// The Brain's graph, for its first page and its map alike: read when the Brain opens, after a chat did
// something, and when the window gets the focus back.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KnowledgeGraph } from '../../electron/shared/types';
import { api, unwrap } from '../api';

/** Lightweight structural fingerprint so unchanged graph snapshots skip layout re-settling. */
function graphFingerprint(g: KnowledgeGraph): string {
  let h1 = 2166136261;
  let h2 = 2166136261;
  const mix = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h1 ^= s.charCodeAt(i);
      h1 = Math.imul(h1, 16777619);
    }
  };
  for (const n of g.nodes) {
    mix(n.id);
    mix(n.label);
    h2 = Math.imul(h2 ^ (n.size | 0) ^ (n.folder ?? 0), 16777619);
    if (n.color) mix(n.color);
  }
  for (const e of g.edges) {
    mix(e.from);
    mix(e.to);
    h2 = Math.imul(h2 ^ e.kind.charCodeAt(0) ^ (e.weight | 0), 16777619);
  }
  return `${g.nodes.length}:${g.edges.length}:${h1 >>> 0}:${h2 >>> 0}`;
}

export function useBrainGraph(): {
  graph: KnowledgeGraph | null;
  /** Each project's last 14 days. */
  activity: Record<number, number[]>;
  /** Why the last read failed; empty when it didn't. */
  failed: string;
  reload(): void;
} {
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [activity, setActivity] = useState<Record<number, number[]>>({});
  const [failed, setFailed] = useState('');
  const lastSig = useRef('');

  const load = useCallback(() => {
    void unwrap(api.graph.snapshot())
      .then((next) => {
        setFailed('');
        const sig = graphFingerprint(next);
        if (sig === lastSig.current) return;
        lastSig.current = sig;
        setGraph(next);
      })
      .catch((e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
    void unwrap(api.graph.activity())
      .then(setActivity)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = api.chats.onEvent(({ event }) => {
      if (event.kind === 'busy' || event.kind === 'chat' || event.kind === 'handoffs') {
        if (timer) clearTimeout(timer);
        timer = setTimeout(load, 2600);
      }
    });
    window.addEventListener('focus', load);
    return () => {
      off();
      window.removeEventListener('focus', load);
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  return { graph, activity, failed, reload: load };
}
