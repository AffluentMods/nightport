// Renderer hook for the stored Simple view setting (synced between sidebar More/Show less and Settings).
import { useCallback, useEffect, useState } from 'react';
import { api, unwrap } from './api';
import { keepAnswer, keptAnswer } from './keptAnswer';

const SIMPLE_VIEW_EVENT = 'nightport:simple-view';
const KEPT = 'nightport:last-simple-view';

export function useSimpleView(): [boolean, (enabled: boolean) => Promise<void>, boolean] {
  // Drawn as it was last time until the setting is read, so the sidebar doesn't jump at every start.
  // The first time there is nothing to go by: Simple view, which is what a new install has.
  const [simpleView, setSimpleViewState] = useState(() => keptAnswer(KEPT) ?? true);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void unwrap(api.settings.get())
      .then((s) => {
        if (!alive) return;
        setSimpleViewState(Boolean(s.simpleView));
        keepAnswer(KEPT, Boolean(s.simpleView));
        setLoaded(true);
      })
      .catch(() => {
        if (alive) setLoaded(true);
      });

    const onSync = (e: Event) => {
      const next = (e as CustomEvent<boolean>).detail;
      if (typeof next === 'boolean') setSimpleViewState(next);
    };
    window.addEventListener(SIMPLE_VIEW_EVENT, onSync);
    return () => {
      alive = false;
      window.removeEventListener(SIMPLE_VIEW_EVENT, onSync);
    };
  }, []);

  const setSimpleView = useCallback(async (enabled: boolean) => {
    setSimpleViewState(enabled);
    window.dispatchEvent(new CustomEvent(SIMPLE_VIEW_EVENT, { detail: enabled }));
    try {
      const res = await unwrap(api.settings.setSimpleView({ enabled }));
      setSimpleViewState(res.simpleView);
      keepAnswer(KEPT, res.simpleView);
      window.dispatchEvent(new CustomEvent(SIMPLE_VIEW_EVENT, { detail: res.simpleView }));
    } catch {
      // Keep local state if saving fails transiently; next settings load reconciles.
    }
  }, []);

  return [simpleView, setSimpleView, loaded];
}
