// The Brain's voice: ask what's going on, get a short answer read aloud. It answers from a live
// snapshot of Nightport on my Claude API key (Haiku by default, Sonnet when I pick it), and never
// acts. Talking to it uses Windows' own voice typing (Win+H) in the box; answers use the system's
// speech voices, on this PC.
import { arrowPick } from './keys';
import { ScopePill } from './ScopePill';
import './cards.css';
import { useEffect, useRef, useState } from 'react';
import { api, unwrap } from '../api';
import { Icon } from '../components/Icon';
import { HERE } from '../systemWords';

type Turn = { role: 'user' | 'assistant'; text: string };
type Model = 'haiku' | 'sonnet';
const MODELS: readonly Model[] = ['haiku', 'sonnet'];

const MODEL_KEY = 'nightport.brain.model';
const VOICE_KEY = 'nightport.brain.voice';
/** A choice saved under the page's old name (nightport.jarvis.*) still counts until it's saved again. */
const saved = (key: string) => localStorage.getItem(key) ?? localStorage.getItem(key.replace('.brain.', '.jarvis.'));
const QUICK = ["What's going on?", 'What needs me?', "Who's working on what?", 'What changed today?'];

/** A voice for it: a British English male voice if Windows has one, else any English voice. */
function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const en = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  return (
    en.find((v) => /en-gb/i.test(v.lang) && /ryan|george|thomas|daniel|male/i.test(v.name)) ??
    en.find((v) => /en-gb/i.test(v.lang)) ??
    en.find((v) => /guy|davis|mark|male/i.test(v.name)) ??
    en[0] ??
    null
  );
}

export function Assistant({
  onError,
  scope = null,
  onScope,
  onPickScope,
}: {
  onError(message: string): void;
  /** The project (or the playbooks) the prompt bar is locked to: only its cards go with a question. */
  scope?: { scope: string; name: string; includePlaybooks: boolean } | null;
  onScope?(next: { scope: string; name: string; includePlaybooks: boolean } | null): void;
  /** Opens the cards, where a project is picked. */
  onPickScope?(): void;
}) {
  const [info, setInfo] = useState<{ hasKey: boolean; spent: number; cap: number | null } | null>(null);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [last, setLast] = useState<{ model: string; cost: number } | null>(null);
  const [model, setModel] = useState<Model>(() => (saved(MODEL_KEY) === 'sonnet' ? 'sonnet' : 'haiku'));
  const [voice, setVoice] = useState(() => saved(VOICE_KEY) !== 'off');
  const [key, setKey] = useState('');
  // No key yet: a quiet line under the brain; the key box opens only when I ask for it.
  const [addingKey, setAddingKey] = useState(false);
  const [micTip, setMicTip] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  const loadInfo = () =>
    void unwrap(api.graph.assistantInfo())
      .then(setInfo)
      .catch(() => setInfo({ hasKey: false, spent: 0, cap: null }));
  useEffect(loadInfo, []);
  useEffect(() => localStorage.setItem(MODEL_KEY, model), [model]);
  useEffect(() => {
    localStorage.setItem(VOICE_KEY, voice ? 'on' : 'off');
    if (!voice) window.speechSynthesis?.cancel();
  }, [voice]);
  // Voices load late in Chromium; asking once warms the list.
  useEffect(() => {
    window.speechSynthesis?.getVoices();
    return () => window.speechSynthesis?.cancel();
  }, []);

  const speak = (text: string) => {
    const synth = window.speechSynthesis;
    if (!synth || !voice) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = 1.04;
    u.pitch = 0.95;
    u.onstart = () => setSpeaking(true);
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    synth.speak(u);
  };

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    window.speechSynthesis?.cancel();
    setBusy(true);
    setQuestion('');
    const history = turns.slice(-8);
    setTurns([...history, { role: 'user', text }]);
    try {
      const a = await unwrap(
        api.graph.ask({
          question: text,
          history,
          model,
          ...(scope ? { scope: scope.scope, includePlaybooks: scope.includePlaybooks } : {}),
        }),
      );
      setTurns((t) => [...t, { role: 'assistant', text: a.text }]);
      setLast({ model: a.model, cost: a.costUsd });
      setInfo((i) => (i ? { ...i, spent: a.spentThisMonth } : i));
      speak(a.text);
    } catch (e) {
      setTurns((t) => t.slice(0, -1));
      setQuestion(text);
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveKey = () =>
    void unwrap(api.settings.setApiKey({ name: 'tier2', key: key.trim() }))
      .then(() => {
        setKey('');
        loadInfo();
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));

  const answer = [...turns].reverse().find((t) => t.role === 'assistant');
  const asked = [...turns].reverse().find((t) => t.role === 'user');
  const state = busy ? 'thinking' : speaking ? 'speaking' : 'idle';

  // Do not show a bottom API-key nag bar when no Claude API key is set: Ask Nightport already
  // sits at top-center, so the Brain canvas stays clean unless the user configured a voice key.
  if (!info || (!info.hasKey && !addingKey)) return null;

  return (
    <div className="jv" data-testid="brain-assistant">
      {(busy || answer) && (
        <div className="jv-reply" role="status" aria-live="polite" data-testid="brain-reply">
          {asked && <p className="jv-asked">{asked.text}</p>}
          {busy ? (
            <p className="jv-thinking">
              <span className="jv-scan" aria-hidden="true" />
              Checking what's going on…
            </p>
          ) : (
            answer && <p className="jv-answer">{answer.text}</p>
          )}
          {!busy && last && info && (
            <p className="jv-cost">
              {last.model.includes('sonnet') ? 'Sonnet' : 'Haiku'} · ${last.cost.toFixed(4)} · ${info.spent.toFixed(2)}{' '}
              this month{info.cap !== null ? ` of $${info.cap.toFixed(2)}` : ''}
            </p>
          )}
        </div>
      )}

      {info && !info.hasKey ? (
        <div className="jv-bar jv-setup">
          <span className={`jv-orb ${state}`} aria-hidden="true" />
          <span className="jv-setup-text">The Brain answers on your Claude API key (console.anthropic.com).</span>
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="sk-ant-…"
            aria-label="Claude API key"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && key.trim()) saveKey();
              if (e.key === 'Escape') setAddingKey(false);
            }}
            autoFocus
            data-testid="brain-key"
          />
          <button type="button" className="jv-go" onClick={saveKey} disabled={!key.trim()}>
            Save
          </button>
        </div>
      ) : (
        <>
          {turns.length === 0 && (
            <div className="jv-quick">
              {QUICK.map((q) => (
                <button key={q} type="button" onClick={() => void ask(q)} disabled={busy}>
                  {q}
                </button>
              ))}
            </div>
          )}
          <div className="jv-bar">
            <span className={`jv-orb ${state}`} aria-hidden="true" />
            {(scope || onPickScope) && (
              <ScopePill
                scope={scope?.scope ?? null}
                scopeName={scope?.name ?? ''}
                includePlaybooks={scope?.includePlaybooks ?? true}
                onPick={onPickScope}
                onTogglePlaybooks={
                  scope && onScope ? (next) => onScope({ ...scope, includePlaybooks: next }) : undefined
                }
                onClear={scope && onScope ? () => onScope(null) : undefined}
              />
            )}
            <input
              ref={box}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void ask(question);
                if (e.key === 'Escape') window.speechSynthesis?.cancel();
              }}
              placeholder="Ask the Brain what's going on"
              aria-label="Ask the Brain"
              data-testid="brain-input"
            />
            {HERE.voiceTyping && (
              <button
                type="button"
                className={`jv-icon ${micTip ? 'on' : ''}`}
                title={HERE.voiceTyping.title}
                aria-label="Talk"
                onClick={() => {
                  box.current?.focus();
                  setMicTip(true);
                  setTimeout(() => setMicTip(false), 4000);
                }}
              >
                <Icon name="opinion" size={15} />
              </button>
            )}
            <div className="jv-models" role="radiogroup" aria-label="Model">
              {MODELS.map((m, i) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={model === m}
                  tabIndex={model === m ? 0 : -1}
                  className={model === m ? 'on' : ''}
                  onClick={() => setModel(m)}
                  onKeyDown={(e) => arrowPick(e, i, MODELS, setModel)}
                >
                  {m === 'haiku' ? 'Haiku' : 'Sonnet'}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`jv-icon ${voice ? 'on' : ''}`}
              aria-pressed={voice}
              aria-label={voice ? 'Spoken answers on' : 'Spoken answers off'}
              title={voice ? 'Answers are read aloud (click to mute)' : 'Answers are silent (click to read them aloud)'}
              onClick={() => setVoice((v) => !v)}
            >
              <Icon name={voice ? 'activity' : 'pause'} size={15} />
            </button>
            <button
              type="button"
              className="jv-go"
              onClick={() => void ask(question)}
              disabled={!question.trim() || busy}
              aria-label="Ask"
              data-testid="brain-ask"
            >
              <Icon name="send" size={15} />
            </button>
          </div>
          {micTip && HERE.voiceTyping && <p className="jv-tip">{HERE.voiceTyping.tip}</p>}
        </>
      )}
    </div>
  );
}
