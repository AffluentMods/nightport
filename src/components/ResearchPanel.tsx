import { useEffect, useState } from 'react';
import type { ResearchBrief } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isRemote } from '../remote/bridge';
import { useRedactor } from '../recording';
import { Icon } from './Icon';

interface Props {
  chatId: number;
  onError(message: string): void;
  onClose(): void;
}

/**
 * Research happens in the Claude desktop app. This opens a new chat there (or claude.ai in the
 * browser) with the question and a short brief typed in; I press send there. The tag at the end
 * lets save_research bring the report back to this chat.
 */
export function ResearchPanel({ chatId, onError, onClose }: Props) {
  const [question, setQuestion] = useState('');
  const [brief, setBrief] = useState<ResearchBrief | null>(null);
  const [opened, setOpened] = useState<ResearchBrief['target'] | null>(null);

  // The preview follows the question, a moment after typing stops.
  useEffect(() => {
    setOpened(null);
    if (!question.trim()) {
      setBrief(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      unwrap(api.research.brief({ chatId, question }))
        .then((b) => live && setBrief(b))
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [chatId, question]);

  const open = async () => {
    try {
      const b = await unwrap(api.research.open({ chatId, question }));
      setBrief(b);
      setOpened(b.target);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="ask-panel research-panel" data-testid="research-panel">
      <Icon name="search" />
      <input
        className="text-input ask-question"
        value={question}
        maxLength={2000}
        autoFocus
        placeholder="What should Claude research?"
        aria-label="Research question"
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && question.trim()) void open();
        }}
        data-testid="research-question"
      />
      <button type="button" onClick={() => void open()} disabled={!question.trim()} data-testid="research-open">
        <Icon name="external" size={14} />
        {brief?.target === 'browser' ? 'Open claude.ai' : 'Open in Claude'}
      </button>
      {!isRemote && <GeminiImport key={chatId} chatId={chatId} onError={onError} />}
      <span className="spacer" />
      <button type="button" className="ghost small" onClick={onClose}>
        <Icon name="x" size={14} />
        Close
      </button>
      {opened ? (
        <span className="small-label" data-testid="research-opened">
          Typed in. Press send in {opened === 'desktop' ? 'the Claude app' : 'claude.ai'}. When the report is done, its
          save_research tool brings it back here, under Research in Files.
        </span>
      ) : (
        <span className="small-label">
          {brief?.target === 'browser'
            ? "The Claude desktop app isn't installed, so this opens claude.ai in your browser. "
            : 'Opens a new chat in the Claude desktop app. '}
          Nothing is sent until you press send there.
        </span>
      )}
      {brief && (
        <details className="research-brief">
          <summary>What Claude gets</summary>
          <pre className="tool-io" data-testid="research-brief">
            {brief.text}
          </pre>
        </details>
      )}
    </div>
  );
}

function GeminiImport({ chatId, onError }: Pick<Props, 'chatId' | 'onError'>) {
  const [show, setShow] = useState(false);
  const [title, setTitle] = useState('');
  const [report, setReport] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const recording = useRedactor().on;
  const cut =
    report.includes('The page goes on: this is where read stops.') || report.includes('[Nightport continuation');
  const problem =
    report.length > 900000
      ? 'Over 900,000 characters. Split the report into sections.'
      : cut
        ? 'This browser extract is incomplete. Copy the report from Gemini instead.'
        : /^https?:\/\/\S+$/i.test(report.trim())
          ? 'Paste the contents instead of a share link.'
          : '';
  async function save() {
    if (busy || problem || !title.trim() || !report.trim()) return;
    setBusy(true);
    try {
      await unwrap(api.research.importGemini({ chatId, title, report }));
      setSaved(true);
      setReport('');
      setTitle('');
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (recording) return null;
  return (
    <>
      <button type="button" className="ghost small" aria-expanded={show} onClick={() => setShow(!show)}>
        Import Gemini report
      </button>
      {show && (
        <div
          style={{ flexBasis: '100%', order: 12, display: 'grid', gap: 6, minWidth: 0 }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <span>
            In Gemini Deep Research choose Share ? Copy contents. Paste below and check the last paragraph against the
            original.
          </span>
          <input
            className="text-input"
            placeholder="Report title"
            aria-label="Report title"
            maxLength={200}
            value={title}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            className="text-input"
            style={{ resize: 'vertical', height: 'min(14vh,120px)' }}
            placeholder="Paste the report here"
            aria-label="Gemini report"
            value={report}
            disabled={busy}
            onPaste={(e) => {
              e.stopPropagation();
              const md = e.clipboardData.getData('text/markdown');
              if (md) {
                e.preventDefault();
                setReport(md);
                setSaved(false);
              }
            }}
            onChange={(e) => {
              setReport(e.target.value);
              setSaved(false);
            }}
          />
          {report && (
            <div role="status">
              {report.length.toLocaleString()} characters ? {report.match(/^#{1,6}\s/gm)?.length ?? 0} Markdown headings
              ? {report.match(/https?:\/\//gi)?.length ?? 0} links
              <div style={{ overflowWrap: 'anywhere' }}>Ending ? {report.trimEnd().slice(-150)}</div>
            </div>
          )}
          {problem && <div role="alert">{problem}</div>}
          <div>
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || !!problem || !title.trim() || !report.trim()}
            >
              Save to Research
            </button>
          </div>
          <span role="status">
            {saved
              ? 'Saved as Markdown in Files ? Research.'
              : 'Saved reports are searchable in your NightPort vault. Only paste material you want available there.'}
          </span>
        </div>
      )}
    </>
  );
}
