// The tour: a minute on the real window. Each stop rings the thing it talks about and says what it is for.
// A stop whose part isn't on the screen is left out. Seen once, it is only offered from Help.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GuideWords } from './GuideWords';
import './help.css';

const SEEN_KEY = 'nightport.tour.seen';
export const tourSeen = (): boolean => {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return true;
  }
};
export const markTourSeen = (): void => {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Without storage it is offered again: no harm.
  }
};

interface Stop {
  /** The part's data-testid. */
  at: string;
  title: string;
  text: string;
}

const STOPS: Stop[] = [
  {
    at: 'home-start',
    title: 'Everything starts here',
    text: 'Write what you want, pick the folder it is about and who answers, and press **Start**. The AI works in that folder and shows you each step.',
  },
  {
    at: 'nav-new-chat',
    title: 'New chat, from anywhere',
    text: 'The same thing without going back to Home. **Ctrl+N** does it too.',
  },
  {
    at: 'needs-you-button',
    title: 'What waits for you',
    text: 'When an AI has a question or wants your yes, **Needs you** shows a number. It waits until you answer.',
  },
  {
    at: 'sidebar-more-toggle',
    title: 'There is more, when you want it',
    text: 'This shows or hides the rest: **Team up** for several AIs on one job, **Schedules** for work that repeats, and **Files and media** for pictures, sounds and 3D models.',
  },
  {
    at: 'assistant-button',
    title: "Don't know how? Ask",
    text: '**Ask** opens Ask Nightport. It sets things up for you and explains how anything here works. Try "How do I pair my phone?" The box beside it finds any chat, page or setting.',
  },
  {
    at: 'settings-button',
    title: 'Your AIs and your settings',
    text: 'Connect Claude, ChatGPT or Gemini here, or set up the free AI that runs on this computer. Your phone and backups are here too.',
  },
  {
    at: 'help-button',
    title: 'The guide is always here',
    text: 'How to do things, step by step, with a button that takes you to the right page.',
  },
];

const find = (at: string): HTMLElement | null => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${at}"]`);
  const r = el?.getBoundingClientRect();
  return el && r && r.width > 0 && r.height > 0 ? el : null;
};

const CARD_W = 340;
const GAP = 14;

export function Tour({ onEnd }: { onEnd(): void }) {
  const [stops, setStops] = useState<Stop[] | null>(null);
  const [i, setI] = useState(0);
  const [ring, setRing] = useState<DOMRect | null>(null);
  const [cardH, setCardH] = useState(200);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  const end = useCallback(() => {
    markTourSeen();
    onEnd();
  }, [onEnd]);

  // The page under it has just changed to Home: look for the parts once that is drawn.
  useEffect(() => {
    const t = setTimeout(() => setStops(STOPS.filter((s) => find(s.at))), 250);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (stops && !stops.length) end();
  }, [stops, end]);

  const stop = stops?.[i] ?? null;
  useLayoutEffect(() => {
    if (!stop) return;
    const place = () => {
      const r = find(stop.at)?.getBoundingClientRect() ?? null;
      setRing((was) =>
        was && r && was.x === r.x && was.y === r.y && was.width === r.width && was.height === r.height ? was : r,
      );
      if (card.current) setCardH(card.current.offsetHeight);
    };
    find(stop.at)?.scrollIntoView({ block: 'nearest' });
    place();
    next.current?.focus();
    window.addEventListener('resize', place);
    // The page can still move under it: cards on Home load after it is drawn.
    const t = setInterval(place, 400);
    return () => {
      window.removeEventListener('resize', place);
      clearInterval(t);
    };
  }, [stop]);

  const last = stops !== null && i === stops.length - 1;
  const go = useCallback(
    (by: number) => {
      if (by > 0 && last) return end();
      setI((n) => Math.max(0, n + by));
    },
    [last, end],
  );
  useEffect(() => {
    // Before the app's own shortcuts: under the tour they would act on what it covers.
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === ' ') return;
      e.preventDefault();
      if (e.key === 'Escape') end();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Tab') {
        const all = [...(card.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        const at = all.indexOf(document.activeElement as HTMLElement);
        all[(at + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, end]);

  if (!stop) return null;
  const w = window.innerWidth;
  const h = window.innerHeight;
  // Beside it where there is room (the sidebar), else under it, else over it.
  let left = (w - CARD_W) / 2;
  let top = (h - cardH) / 2;
  if (ring) {
    if (ring.right + GAP + CARD_W + 16 < w && ring.width < w / 3 && ring.left < w / 4) {
      left = ring.right + GAP;
      top = ring.top;
    } else {
      left = ring.left + ring.width / 2 - CARD_W / 2;
      top = ring.bottom + GAP + cardH < h ? ring.bottom + GAP : ring.top - GAP - cardH;
    }
    left = Math.min(Math.max(16, left), w - CARD_W - 16);
    top = Math.min(Math.max(16, top), h - cardH - 16);
  }
  return (
    <div className="tour" data-testid="tour">
      <div
        className="tour-ring"
        aria-hidden="true"
        style={
          ring
            ? { left: ring.left - 5, top: ring.top - 5, width: ring.width + 10, height: ring.height + 10 }
            : { left: w / 2, top: h / 2, width: 0, height: 0 }
        }
      />
      <div
        ref={card}
        className="tour-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        style={{ left, top, width: CARD_W }}
      >
        <h2 id="tour-title" data-testid="tour-title">
          {stop.title}
        </h2>
        <p id="tour-text">
          <GuideWords text={stop.text} />
        </p>
        <div className="tour-foot">
          <span className="tour-count">
            {i + 1} of {stops!.length}
          </span>
          {!last && (
            <button type="button" className="ghost small" onClick={end} data-testid="tour-skip">
              End tour
            </button>
          )}
          {i > 0 && (
            <button type="button" className="secondary small" onClick={() => go(-1)} data-testid="tour-back">
              Back
            </button>
          )}
          <button ref={next} type="button" className="primary small" onClick={() => go(1)} data-testid="tour-next">
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
