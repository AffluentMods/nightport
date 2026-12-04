// A code or text file a message linked to, shown in Nightport: Windows might run a script it opened.
import { useEffect } from 'react';
import { Icon } from './Icon';
import { Markdown } from './Markdown';

const LANG: Record<string, string> = {
  tsx: 'tsx',
  ts: 'typescript',
  mts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  py: 'python',
  ps1: 'powershell',
  sh: 'bash',
  yml: 'yaml',
};

export function TextViewer({ path, text, onClose }: { path: string; text: string; onClose(): void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const name = path.split(/[\\/]/).pop() ?? path;
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  // A fence longer than any run of backticks in the file.
  const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((r) => r.length + 1)));
  return (
    <div className="dialog-scrim" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="text-viewer" role="dialog" aria-modal="true" aria-label={name} data-testid="text-viewer">
        <header>
          <Icon name="file" size={15} />
          <h2 title={path}>{name}</h2>
          <span className="muted mono path">{path}</span>
          <span className="spacer" />
          <button type="button" className="ghost small icon-only" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </header>
        <div className="text-viewer-body">
          <Markdown text={`${fence}${LANG[ext] ?? ext}\n${text.replace(/\n$/, '')}\n${fence}`} />
        </div>
      </section>
    </div>
  );
}
