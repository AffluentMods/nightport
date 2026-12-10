// The Brain: the neural core, the flat map and the cards (my Markdown notes as a table), one click
// apart. Which one I last used is remembered, and so is the project the prompt bar is locked to.
import { Assistant } from '../brain/Assistant';
import { BrainView } from '../brain/BrainView';
import '../brain/brain.css';
import { CardsView } from '../brain/CardsView';
import { api, unwrap } from '../api';
import type { WatchEvent } from '../../electron/graph/watch';
import { useEffect, useState } from 'react';
import { GraphView } from '../graph/GraphView';

const MODE_KEY = 'nightport.brain.mode';
/** Saved under the page's old name before it was the Brain. */
const OLD_MODE_KEY = 'nightport.jarvis.mode';
type Mode = 'core' | 'graph' | 'cards';
const SCOPE_KEY = 'nightport.brain.scope';

/** The project (or the playbooks) the Brain is locked to; null: everything. */
export interface BrainScope {
  scope: string;
  name: string;
  includePlaybooks: boolean;
}

function savedScope(): BrainScope | null {
  try {
    const s = JSON.parse(localStorage.getItem(SCOPE_KEY) ?? 'null') as BrainScope | null;
    return s && typeof s.scope === 'string' && typeof s.name === 'string' ? s : null;
  } catch {
    return null;
  }
}

interface Props {
  busyChatIds: number[];
  waitingChatIds: number[];
  onOpenChat(chatId: number): void;
  onOpenNote(path: string): void;
  onOpenApprovals(): void;
  onError(message: string): void;
  /** Changes when my folders do (names, colors, order), so the map redraws its lobes. */
  foldersKey?: string;
}

export default function CityPage(props: Props) {
  const [mode, setMode] = useState<Mode>(() => {
    const m = localStorage.getItem(MODE_KEY) ?? localStorage.getItem(OLD_MODE_KEY);
    return m === 'graph' || m === 'cards' ? m : 'core';
  });
  const [watching, setWatching] = useState(false);
  const [events, setEvents] = useState<WatchEvent[]>([]);
  useEffect(() => {
    if (!watching || mode !== 'graph') return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const recent = await unwrap(api.graph.watchActivity());
        if (live) setEvents(recent);
      } catch {
        if (live) setEvents([]);
      }
      if (live) timer = setTimeout(() => void poll(), 2000);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [watching, mode]);
  const go = (m: Mode) => {
    localStorage.setItem(MODE_KEY, m);
    setMode(m);
  };
  const [scope, setScopeState] = useState<BrainScope | null>(savedScope);
  const setScope = (next: BrainScope | null) => {
    if (next) localStorage.setItem(SCOPE_KEY, JSON.stringify(next));
    else localStorage.removeItem(SCOPE_KEY);
    setScopeState(next);
  };
  const assistant = (
    <Assistant onError={props.onError} scope={scope} onScope={setScope} onPickScope={() => go('cards')} />
  );
  if (mode === 'cards')
    return (
      <section className="settings cards-page" data-testid="cards-page" aria-label="Brain: cards">
        <div className="page cards-page-inner">
          <div className="core-tabs cards-page-tabs" role="tablist" aria-label="View">
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={() => go('core')}
              data-testid="cards-show-core"
            >
              Core
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={() => go('graph')}
              data-testid="cards-show-map"
            >
              Map
            </button>
            <button type="button" role="tab" aria-selected="true" className="on">
              Cards
            </button>
          </div>
          <CardsView
            initialScope={scope?.scope ?? ''}
            initialIncludePlaybooks={scope?.includePlaybooks ?? true}
            onScopeChange={(s, name, includePlaybooks) => setScope(s ? { scope: s, name, includePlaybooks } : null)}
          />
        </div>
      </section>
    );
  if (mode === 'core')
    return (
      <BrainView
        busyChatIds={props.busyChatIds}
        waitingChatIds={props.waitingChatIds}
        onOpenChat={props.onOpenChat}
        onOpenNote={props.onOpenNote}
        onError={props.onError}
        onShowMap={() => go('graph')}
        onShowCards={() => go('cards')}
        assistant={assistant}
      />
    );
  return (
    <GraphView
      watching={watching}
      activity={watching ? events : []}
      onToggleWatch={() => {
        setEvents([]);
        setWatching((v) => !v);
      }}
      onOpenCore={() => go('core')}
      onOpenCards={() => go('cards')}
      busyChatIds={props.busyChatIds}
      waitingChatIds={props.waitingChatIds}
      onOpenChat={props.onOpenChat}
      onOpenNote={props.onOpenNote}
      onError={props.onError}
      foldersKey={props.foldersKey}
    />
  );
}
