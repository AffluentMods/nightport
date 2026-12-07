import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { sanitizeMermaidSvg } from './mermaidSanitize';

type MermaidModule = (typeof import('mermaid'))['default'];

let mermaidPromise: Promise<MermaidModule> | null = null;

function loadMermaid(): Promise<MermaidModule> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => {
      const m = mod.default;
      m.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        flowchart: { htmlLabels: false },
        suppressErrorRendering: true,
        theme: 'dark',
        themeVariables: {
          darkMode: true,
          background: '#191919',
          primaryColor: '#262626',
          primaryTextColor: '#ececec',
          primaryBorderColor: '#404040',
          lineColor: '#8e8e8e',
          secondaryColor: '#212121',
          tertiaryColor: '#1f1f1f',
          edgeLabelBackground: '#1e1e1e',
          fontFamily: 'Geist, system-ui, -apple-system, sans-serif',
          fontSize: '13px',
        },
        fontFamily: 'Geist, system-ui, -apple-system, sans-serif',
      });
      return m;
    });
  }
  return mermaidPromise;
}

/** Removes any temporary error element Mermaid may have appended to document.body. */
function cleanupMermaidTemp(renderId: string): void {
  document.getElementById(renderId)?.remove();
  document.getElementById(`d${renderId}`)?.remove();
}

/**
 * Sandboxed offline Mermaid renderer. Renders sanitized SVG into a blob: URL inside an <img>
 * element so scripts, event handlers, and network fetches are blocked at the browser layer as well
 * as by Mermaid's strict mode and Nightport's CSP. Falls back to the code block on any parse or
 * render error.
 */
export function MermaidDiagram({ code, fallback, onSave }: { code: string; fallback: ReactNode; onSave?: () => void }) {
  const reactId = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const urlRef = useRef<string | null>(null);

  const replaceUrl = (next: string | null) => {
    if (urlRef.current && urlRef.current !== next) URL.revokeObjectURL(urlRef.current);
    urlRef.current = next;
    setBlobUrl(next);
  };

  useEffect(
    () => () => {
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const trimmed = code.trim();
    if (!trimmed) {
      setFailed(true);
      replaceUrl(null);
      return;
    }

    // Brief debounce so streaming chat turns do not thrash Mermaid on every token.
    const timer = window.setTimeout(() => {
      const renderId = `np-mermaid-${reactId}-${Date.now()}`;
      void loadMermaid()
        .then(async (m) => {
          const valid = await m.parse(trimmed, { suppressErrors: true });
          if (!valid) throw new Error('Invalid Mermaid syntax');
          const result = await m.render(renderId, trimmed);
          const clean = sanitizeMermaidSvg(result.svg);
          if (!clean) throw new Error('Sanitized Mermaid SVG was empty');
          return clean;
        })
        .then((cleanSvg) => {
          const nextUrl = URL.createObjectURL(new Blob([cleanSvg], { type: 'image/svg+xml;charset=utf-8' }));
          if (cancelled) {
            URL.revokeObjectURL(nextUrl);
            return;
          }
          setFailed(false);
          replaceUrl(nextUrl);
        })
        .catch(() => {
          if (cancelled) return;
          setFailed(true);
          replaceUrl(null);
        })
        .finally(() => {
          cleanupMermaidTemp(renderId);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code, reactId]);

  // Fall back directly to the regular code block if Mermaid failed or hasn't rendered yet.
  if (failed || !blobUrl || showCode) {
    if (!failed && blobUrl && showCode) {
      return (
        <div className="mermaid-code-wrap" data-testid="mermaid-code-view">
          <div className="mermaid-switch-bar">
            <button
              type="button"
              className="ghost small"
              onClick={() => setShowCode(false)}
              data-testid="mermaid-toggle-diagram"
            >
              <Icon name="eye" size={14} />
              Show diagram
            </button>
          </div>
          {fallback}
        </div>
      );
    }
    return <>{fallback}</>;
  }

  const copy = () => {
    void navigator.clipboard.writeText(code.replace(/\n$/, '')).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="code-block mermaid-block" data-testid="mermaid-diagram">
      <div className="code-head">
        <span className="code-lang">mermaid</span>
        <div className="code-actions">
          <button
            type="button"
            className="ghost small"
            onClick={() => setShowCode(true)}
            data-testid="mermaid-toggle-code"
          >
            <Icon name="terminal" size={14} />
            Code
          </button>
          {onSave && (
            <button
              type="button"
              className="ghost small"
              title="Save this block as a file in the chat's artifacts folder"
              onClick={onSave}
            >
              <Icon name="file" size={14} />
              Save as file
            </button>
          )}
          <button type="button" className="ghost small copy" onClick={copy}>
            <Icon name={copied ? 'check' : 'copy'} size={14} />
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <div className="mermaid-stage">
        <img src={blobUrl} alt="Mermaid diagram" className="mermaid-img" draggable={false} />
      </div>
    </div>
  );
}
