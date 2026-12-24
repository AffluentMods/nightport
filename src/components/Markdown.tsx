import { isValidElement, memo, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { parseChatHotlinkHref } from '../../electron/shared/chat-resolver';
import { ChatHotlinkChip } from './ChatHotlink';
import { Icon } from './Icon';
import { MermaidDiagram } from './MermaidDiagram';
import { type FrontMatter, metaPills, splitFrontMatter } from '../frontmatter';
import './markdown-meta.css';
import {
  LinkChatContext,
  LinkFromContext,
  LinkMenuContext,
  OpenLinkContext,
  SaveSnippetContext,
} from './snippetContext';
import { headingFor, remarkFileLinks, safeHref } from './markdownLinks';

/** A web page (or mail): opens in the browser. Anything else is a file or folder. */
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
  const rawCode = textOf(children).replace(/\n$/, '');
  // Its own header, so the buttons never sit on top of a long line of code.
  const block = (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{lang ?? 'text'}</span>
        <div className="code-actions">
          {save && (
            <button
              type="button"
              className="ghost small"
              title="Save this block as a file in the chat's artifacts folder"
              onClick={() => save(lang, rawCode)}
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
  if (lang?.toLowerCase() === 'mermaid') {
    return <MermaidDiagram code={rawCode} fallback={block} onSave={save ? () => save('mmd', rawCode) : undefined} />;
  }
  return block;
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const openLink = useContext(OpenLinkContext);
  const linkMenu = useContext(LinkMenuContext);
  const from = useContext(LinkFromContext);
  const chatId = useContext(LinkChatContext);
  const hotlinkId = parseChatHotlinkHref(href);
  if (hotlinkId !== null) {
    return <ChatHotlinkChip chatId={hotlinkId} fallbackLabel={textOf(children)} />;
  }
  // An address that was dropped (javascript: and the like) isn't shown as a link: blue means it opens.
  if (!href) return <span>{children}</span>;
  return (
    <a
      href={href}
      title={href}
      onContextMenu={(e) => {
        if (!href.startsWith('#') && !isWeb(href) && linkMenu) linkMenu(e, href, { from, chatId });
      }}
      onClick={(e) => {
        e.preventDefault();
        if (href.startsWith('#')) headingFor(e.currentTarget, href)?.scrollIntoView({ block: 'start' });
        else if (isWeb(href) || !openLink) window.open(href, '_blank');
        else openLink(href, { from, chatId });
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
/** Where the last block of a text begins (a paragraph, a list, a table): everything before it is finished. */
export interface LastBlock {
  at: number;
}
type Tree = { children: { position?: { start: { offset?: number; column: number } } }[] };
/** Its line's start: the spaces before a list say how the lines after it are read. */
const noteLastBlock = (last: LastBlock) => (tree: Tree) => {
  const start = tree.children.at(-1)?.position?.start;
  last.at = start ? (start.offset ?? 0) - (start.column - 1) : 0;
};
const REMARK = [remarkGfm, remarkFileLinks];
type HighlightOptions = Parameters<typeof rehypeHighlight>[0];
let sharedHighlight: ReturnType<typeof rehypeHighlight> | undefined;
/**
 * rehype-highlight, made once. Each call to rehypeHighlight builds a new highlighter (every common
 * grammar registered again, the one in use compiled from scratch), and react-markdown calls it on
 * every render, so a long chat paid that once per reply each time it opened or streamed. The
 * options are the same on every render here, so the first highlighter serves them all.
 */
export function highlightOnce(options: HighlightOptions): ReturnType<typeof rehypeHighlight> {
  return (sharedHighlight ??= rehypeHighlight(options));
}
const REHYPE: Options['rehypePlugins'] = [[highlightOnce, { detect: false }]];
// file: links, explicit chat:<id> hotlinks, and Windows paths (C:/...) stay (main checks where
// files point before opening anything); javascript: and the like are still dropped.
const urlTransform = (url: string) => (safeHref(url) ? url : defaultUrlTransform(url));

/** The blocks of a text, without the box around them. `last` is told where the last one begins. */
export const Blocks = memo(function Blocks({ text, last }: { text: string; last?: LastBlock }) {
  return (
    <ReactMarkdown
      remarkPlugins={last ? [[noteLastBlock, last], ...REMARK] : REMARK}
      urlTransform={urlTransform}
      rehypePlugins={REHYPE}
      components={COMPONENTS}
    >
      {text}
    </ReactMarkdown>
  );
});

/** A note's (or a reply's) front matter as labels, every key of it, not as a mashed paragraph. */
function FrontLabels({ meta: all }: { meta: FrontMatter['meta'] }) {
  const meta = metaPills(all);
  return (
    <>
      {(meta.pills.length > 0 || meta.tags.length > 0) && (
        <div className="md-meta" data-testid="md-meta">
          {meta.pills.map((p) => (
            <span key={p.key} className={`md-meta-pill md-meta-${p.key}${p.main ? '' : ' muted'}`}>
              <span className="md-meta-key">{p.key}</span>
              {p.value}
            </span>
          ))}
          {meta.more > 0 && <span className="md-meta-pill muted">+{meta.more} more</span>}
          {meta.tags.map((t) => (
            <span key={`tag-${t}`} className="md-meta-tag">
              #{t}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Model output as Markdown. Raw HTML is never rendered (react-markdown escapes it), remote images
 * are shown as their alt text, and links open in the browser only after the main process confirms.
 * Memoized: the same text renders once, however often the chat around it re-renders.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const front = splitFrontMatter(text);
  return (
    <div className="markdown">
      {front && <FrontLabels meta={front.meta} />}
      <Blocks text={front ? front.body : text} />
    </div>
  );
});

/** The part of a growing text that doesn't change any more, in pieces that each end where a block does. */
export interface Finished {
  pieces: readonly string[];
  /** All of them in one. */
  text: string;
}
const NOTHING: Finished = { pieces: [], text: '' };
/** A piece has at least so many characters: fewer pieces to go through each time. */
const PIECE = 400;
/** The last block has at least so many before what is above it counts as finished: "2" may still become "2. two". */
const SURE = 12;

/** What is finished once `rest`, the text after it, was read and its last block found to begin at `at`. */
export function finish(done: Finished, rest: string, at: number): Finished {
  if (at < PIECE || rest.length - at < SURE) return done;
  const piece = rest.slice(0, at);
  return { pieces: [...done.pieces, piece], text: done.text + piece };
}

/** A growing text as it is now: its front matter, what of the finished part still holds, and what comes after it. */
export function grown(text: string, kept: Finished = NOTHING) {
  const front = splitFrontMatter(text);
  const body = front ? front.body : text;
  // Another text than before: from its beginning.
  const done = body.startsWith(kept.text) ? kept : NOTHING;
  // Its first line may be the start of front matter that isn't there in full yet.
  const open = !front && /^\uFEFF?---\r?\n/.test(text);
  return { front, done, rest: body.slice(done.text.length), open };
}

/**
 * The same for a reply that is still being written. Only what comes after the last finished block is read again
 * with each word: with the whole of it, a long reply held up the page for longer each time, and my typing with it.
 * A link or footnote explained further down shows as text until the reply is there in full.
 */
export const GrowingMarkdown = memo(function GrowingMarkdown({ text }: { text: string }) {
  const [kept, setKept] = useState(NOTHING);
  const { front, done, rest, open } = grown(text, kept);
  const last = useRef<LastBlock>({ at: 0 }).current;
  useEffect(() => {
    if (!open) setKept(finish(done, rest, last.at));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the others follow from the text
  }, [text]);
  return (
    <div className="markdown">
      {front && <FrontLabels meta={front.meta} />}
      {/* The rest has the place its piece will have: a table in it stays scrolled, and marked text marked. */}
      {[...done.pieces, rest].map((piece, i) => (
        <Blocks key={i} text={piece} last={i === done.pieces.length ? last : undefined} />
      ))}
    </div>
  );
});
