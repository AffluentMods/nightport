import { isValidElement, memo, useContext, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Icon } from './Icon';
import { OpenLinkContext, SaveSnippetContext } from './snippetContext';

/** A web page (or mail): the browser, after main asks. Anything else is a file or folder. */
const isWeb = (href: string) => /^(https?|mailto):/i.test(href);

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    return textOf((node as { props: { children?: ReactNode } }).props.children);
  }
  return '';
}

/** The language rehype-highlight put on the <code> child, like "language-html". */
function langOf(children: ReactNode): string | undefined {
  const child = Array.isArray(children) ? children[0] : children;
  if (!isValidElement(child)) return undefined;
  const cls = (child.props as { className?: string }).className ?? '';
  return /language-([\w+#-]+)/.exec(cls)?.[1];
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const save = useContext(SaveSnippetContext);
  const copy = () => {
    void navigator.clipboard.writeText(textOf(children).replace(/\n$/, '')).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  const lang = langOf(children);
  // Its own header, so the buttons never sit on top of a long line of code.
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{lang ?? 'text'}</span>
        <div className="code-actions">
          {save && (
            <button
              type="button"
              className="ghost small"
              title="Save this block as a file in the chat's artifacts folder"
              onClick={() => save(lang, textOf(children).replace(/\n$/, ''))}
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
      <pre>{children}</pre>
    </div>
  );
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const openLink = useContext(OpenLinkContext);
  return (
    <a
      href={href}
      title={href}
      onClick={(e) => {
        e.preventDefault();
        if (!href || href.startsWith('#')) return;
        if (isWeb(href) || !openLink) window.open(href, '_blank');
        else openLink(href);
      }}
    >
      {children}
    </a>
  );
}

// Defined once, outside any render: new functions here on each render would make React throw away
// every code block and table and build them again, which loses their scroll position (and any
// text selected in them) whenever the chat re-renders.
const COMPONENTS: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  img: ({ alt }) => <span className="muted">[image: {alt || 'no description'}]</span>,
};
const REMARK = [remarkGfm];
const REHYPE: Options['rehypePlugins'] = [[rehypeHighlight, { detect: false, ignoreMissing: true }]];
// file: links stay (main checks where they point before opening anything); javascript: and the like
// are still dropped.
const urlTransform = (url: string) => (/^file:/i.test(url) ? url : defaultUrlTransform(url));

/**
 * Model output as Markdown. Raw HTML is never rendered (react-markdown escapes it), remote images
 * are shown as their alt text, and links open in the browser only after the main process confirms.
 * Memoized: the same text renders once, however often the chat around it re-renders.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={REMARK} urlTransform={urlTransform} rehypePlugins={REHYPE} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
