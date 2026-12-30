import { useMemo, useState, type ReactNode } from 'react';
import { Markdown } from './Markdown';
import type { FilePreview } from '../../electron/shared/types';
import './document-preview.css';

// Validate with the parser, format lexical tokens to preserve duplicate keys, 64-bit IDs and exponent notation.
export function colorJson(raw: string, lines: boolean): ReactNode[] | string {
  if (raw.length > 160000) return 'Large document. Showing the original text.';
  const out: ReactNode[] = [];
  try {
    for (const line of lines ? raw.split(/\r?\n/).filter((x) => x.trim()) : [raw]) {
      JSON.parse(line);
      let indent = 0,
        prev = '';
      const nl = () => '\n' + '  '.repeat(indent);
      for (const m of line.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g)) {
        const t = m[0];
        if (out.length > 24000 || indent > 64) return 'Complex document. Showing the original text.';
        const closing = t === ']' || t === '}';
        const opened = prev === '[' || prev === '{';
        if (closing) indent--;
        if ((opened && !closing) || (!opened && closing) || prev === ',') out.push(nl());
        if (t === '[' || t === '{') indent++;
        if (t.startsWith('"') || /^[a-z0-9-]/i.test(t)) {
          const kind = t.startsWith('"')
            ? /^\s*:/.test(line.slice(m.index + t.length))
              ? 'key'
              : 'string'
            : /^[a-z]/.test(t)
              ? 'literal'
              : 'number';
          out.push(
            <span key={out.length} className={'json-' + kind}>
              {t}
            </span>,
          );
        } else out.push(t === ':' ? ': ' : t);
        prev = t;
      }
      if (lines) out.push('\n');
    }
    return out.length ? out : 'Empty document.';
  } catch {
    return 'Invalid JSON. Showing the original text.';
  }
}
export function DocumentPreview({
  text,
  name,
  markdown,
  full = false,
}: {
  text: string;
  name: string;
  markdown: boolean;
  full?: boolean;
}) {
  const [raw, setRaw] = useState(false);
  const json = !markdown && /\.jsonl?$/i.test(name);
  const tokens = useMemo(
    () => (json && !raw ? colorJson(text, /\.jsonl$/i.test(name)) : null),
    [json, raw, text, name],
  );
  const display = markdown ? 'Rendered' : 'Formatted';
  return (
    <>
      {(markdown || json) && (
        <div className="document-switch" role="group" aria-label="Document view">
          {[display, 'Source'].map((label, i) => (
            <button
              type="button"
              key={label}
              aria-pressed={raw === !!i}
              onClick={() => setRaw(!!i)}
              className="ghost small"
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {typeof tokens === 'string' && <p className="small-label">{tokens}</p>}
      {markdown && !raw ? (
        <Markdown text={text} />
      ) : (
        <pre className={full ? 'fullview-doc fullview-text' : 'tool-io preview-text'}>
          {Array.isArray(tokens) ? tokens : text}
        </pre>
      )}
    </>
  );
}

export function MediaPlayer({
  media,
  name,
  covered,
  position,
}: {
  media: Extract<FilePreview, { kind: 'media' }>;
  name: string;
  covered: boolean;
  position?: { current: { url: string; time: number } | null };
}) {
  const [failed, setFailed] = useState(false);
  const Player = media.video ? 'video' : 'audio';
  return (
    <div className="document-media">
      {covered ? (
        <p>Playback hidden while recording.</p>
      ) : failed ? (
        <p>This format or codec could not play. Try opening it in its app.</p>
      ) : (
        <Player
          controls
          onTimeUpdate={(e) => {
            if (position) position.current = { url: media.dataUrl, time: e.currentTarget.currentTime };
          }}
          onLoadedMetadata={(e) => {
            if (position?.current?.url === media.dataUrl) e.currentTarget.currentTime = position.current.time;
          }}
          playsInline
          preload="metadata"
          aria-label={name}
          src={media.dataUrl}
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}
