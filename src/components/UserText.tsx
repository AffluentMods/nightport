// What I wrote, in my own message bubble. Plain text keeps its line breaks and chat links as
// before; text written as Markdown (headings, lists, bold, code) renders as Markdown, so a pasted
// handoff prompt doesn't spill raw asterisks and hashes. A long message shows its start with a
// "Show all" to open the rest. Messages from other chats show as who said what and when.
import { useContext, useMemo, useState } from 'react';
import { isMarkdown } from '../../electron/shared/find-text';
import { useRevealed } from '../chat/find';
import { useRedactor } from '../recording';
import { type Relayed, relayedMessages } from '../relayed';
import { InlineHotlinkText } from './ChatHotlink';
import { MODEL_NAMES, ModelIcon, type ModelId } from './Icon';
import { Markdown } from './Markdown';
import { ChatHotlinkContext } from './snippetContext';

/** Longer than this, it starts folded. */
const LONG_CHARS = 1400;
const LONG_LINES = 18;

const Words = ({ text }: { text: string }) =>
  // Chat links ([@Title](chat:id)) render as chips either way: Markdown knows them too.
  isMarkdown(text) ? <Markdown text={text} /> : <InlineHotlinkText text={text} />;

const modelOf = (name: string | null) =>
  (Object.keys(MODEL_NAMES) as ModelId[]).find((k) => MODEL_NAMES[k] === name) ?? null;

/** The chat a message came from; a click goes there. */
function Sender({ m }: { m: Relayed }) {
  const r = useRedactor();
  const links = useContext(ChatHotlinkContext);
  const chat = links?.lookup(m.chatId) ?? null;
  const name = m.title === null ? 'A closed chat' : r.name(m.title);
  if (!links || !chat) return <span className="queue-from-name">{name}</span>;
  return (
    <button
      type="button"
      className="queue-from-name relayed-open"
      title="Open that chat"
      onClick={() => links.open(chat)}
      data-testid={`relayed-open-${m.chatId}`}
    >
      {name}
    </button>
  );
}

function RelayedText({ messages }: { messages: Relayed[] }) {
  return (
    <div className="relayed" data-testid="relayed">
      {messages.length > 1 && <span className="relayed-count">{messages.length} messages from other chats</span>}
      {messages.map((m, i) => {
        const model = modelOf(m.model);
        return (
          <div key={i} className="relayed-one">
            <span className="queue-from">
              {model && <ModelIcon provider={model} size={12} />}
              <Sender m={m} />
              {m.answerTo !== null && (
                <span className="queue-topic" title={m.answerTo || undefined}>
                  {m.answerTo ? `answers "${m.answerTo}"` : 'answers you'}
                </span>
              )}
              {m.priority !== 'normal' && (
                <span className={`queue-priority ${m.priority}`}>
                  {m.priority === 'now' ? 'Read now' : 'Read later'}
                </span>
              )}
              {m.topic && <span className="queue-topic">{m.topic}</span>}
              {m.at && <span>{m.at}</span>}
              {m.goAhead && <span title="What you told that chat went along with it.">with your go-ahead</span>}
            </span>
            <Words text={m.text} />
          </div>
        );
      })}
    </div>
  );
}

export function UserText({ text, messageId }: { text: string; messageId: number }) {
  const relayed = useMemo(() => relayedMessages(text), [text]);
  const shown = relayed ? relayed.map((m) => m.text).join('\n\n\n') : text;
  const long = shown.length > LONG_CHARS || shown.split('\n').length > LONG_LINES;
  const [open, setOpen] = useState(false);
  useRevealed(
    (key) => key === `m:${messageId}`,
    () => setOpen(true),
  );
  return (
    <div className={`user-text${long && !open ? ' is-folded' : ''}`} data-testid="user-text">
      <div className="user-text-body">{relayed ? <RelayedText messages={relayed} /> : <Words text={text} />}</div>
      {long && (
        <button
          type="button"
          className="ghost small user-text-more"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          data-testid="user-text-more"
        >
          {open ? 'Show less' : 'Show all'}
        </button>
      )}
    </div>
  );
}
