// An AI drafting a skill: it is asked, followed until it is done, and a draft nobody waits for any more is thrown
// away. Nothing is saved here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../../api';
import { isRemote } from '../../remote/bridge';

/** How often a running draft is asked how it's going. */
const DRAFT_POLL_MS = 700;

export type Draft =
  | { state: 'idle' }
  | { state: 'writing'; chatId: number; modelName: string }
  | { state: 'done'; text: string; modelName: string }
  | { state: 'failed'; message: string };

/** Asks a model for a draft and follows it until it is written; a draft left running is thrown away. */
export function useSkillDraft(onError: (m: string) => void) {
  const [draft, setDraft] = useState<Draft>({ state: 'idle' });
  const chatRef = useRef<number | null>(null);
  // Bumped by every stop, discard, new ask or leaving the page: a draft whose chat is made after
  // that is ended at once instead of running on unseen.
  const gen = useRef(0);
  const end = useCallback(() => {
    gen.current++;
    const id = chatRef.current;
    chatRef.current = null;
    if (id !== null) void unwrap(api.skills.draftEnd({ chatId: id })).catch(() => undefined);
  }, []);
  useEffect(() => end, [end]);

  useEffect(() => {
    // -1: asked, and its chat not made yet.
    if (draft.state !== 'writing' || draft.chatId < 0) return;
    const { chatId, modelName } = draft;
    let live = true;
    const tick = () => {
      // Nothing to show while Nightport is out of sight: ask again when it's back.
      if (document.hidden) {
        timer = window.setTimeout(tick, DRAFT_POLL_MS);
        return;
      }
      void unwrap(api.skills.draftStatus({ chatId }))
        .then((s) => {
          if (!live || chatRef.current !== chatId) return;
          if (s.busy) {
            timer = window.setTimeout(tick, DRAFT_POLL_MS);
            return;
          }
          end();
          setDraft(
            s.text
              ? { state: 'done', text: s.text, modelName }
              : { state: 'failed', message: s.failed ?? 'The model stopped without a draft.' },
          );
        })
        .catch((e: unknown) => {
          if (!live) return;
          end();
          setDraft({ state: 'failed', message: e instanceof Error ? e.message : String(e) });
        });
    };
    let timer = window.setTimeout(tick, DRAFT_POLL_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [draft, end]);

  const start = useCallback(
    (input: { name: string | null; request: string; current: string | null }) => {
      end();
      const mine = gen.current;
      setDraft({ state: 'writing', chatId: -1, modelName: '' });
      unwrap(api.skills.draft(input))
        .then((r) => {
          if (gen.current !== mine) {
            void unwrap(api.skills.draftEnd({ chatId: r.chatId })).catch(() => undefined);
            return;
          }
          chatRef.current = r.chatId;
          setDraft({ state: 'writing', chatId: r.chatId, modelName: r.modelName });
        })
        .catch((e: unknown) => {
          if (gen.current !== mine) return;
          setDraft({ state: 'idle' });
          onError(e instanceof Error ? e.message : String(e));
        });
    },
    [end, onError],
  );
  const reset = useCallback(() => {
    end();
    setDraft({ state: 'idle' });
  }, [end]);
  return { draft, start, reset };
}

/** The model that drafts, as Ask Nightport uses it. */
export function useWriterName(): string {
  const [name, setName] = useState('');
  useEffect(() => {
    // A phone's page has no drafting, and the PC doesn't tell it this.
    if (isRemote) return;
    let live = true;
    void unwrap(api.assistant.get())
      .then((s) => live && setName(s.modelName))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return name;
}
