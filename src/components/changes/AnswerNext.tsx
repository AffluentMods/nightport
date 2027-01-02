// Under the last finished answer: the next steps that fit it, as buttons. What has no function isn't there.
import { useMemo, useState } from 'react';
import { extractQuestionChoices, nextSteps, toEarlier } from '../../nextSteps';
import { useRedactor } from '../../recording';
import { Button, Card } from '../../ui';
import { type AnswerCopies, answerNotes, changedWords, isPage } from './answerCopies';
import './changes.css';

export interface AnswerNextProps {
  text: string;
  /** Sends a message of mine, word for word. Left out where I can't write. */
  onSend?: ((text: string) => void) | undefined;
  /** The same question for another AI. */
  onAskOther?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  /** Files changed: how many, and where to see them. */
  changed?: number | undefined;
  onShowChanges?: (() => void) | undefined;
  /** In a folder without Git: what the saved copies know of this answer. */
  copies?: AnswerCopies | null | undefined;
  /** Opens "Undo to an earlier point" at the message this answers. */
  onUndo?: (() => void) | undefined;
  onSeeLarge?: (() => void) | undefined;
  /** The answer names a page that runs on this computer. */
  onPreview?: (() => void) | undefined;
  onReport?: (() => void) | undefined;
  /** True for read-only AIs (Private AI / key AIs): offers switching to an AI that can save files. */
  readOnly?: boolean | undefined;
  onSwitchEditor?: (() => void) | undefined;
  /** No longer the last answer, but I haven't answered it: only what it asks, and each button says what it is for. */
  earlier?: boolean | undefined;
}

export function AnswerNext({
  text,
  onSend,
  onAskOther,
  onRetry,
  changed = 0,
  onShowChanges,
  copies,
  onUndo,
  onSeeLarge,
  onPreview,
  onReport,
  readOnly = false,
  onSwitchEditor,
  earlier = false,
}: AnswerNextProps) {
  const questionChoices = useMemo(() => (onSend ? extractQuestionChoices(text) : null), [text, onSend]);
  const steps = useMemo(() => (onSend && !questionChoices ? nextSteps(text) : []), [text, onSend, questionChoices]);
  const [copied, setCopied] = useState(false);
  /** One press sends one message. */
  const [sent, setSent] = useState(false);
  const say = (send: string, question: string) => {
    setSent(true);
    onSend!(earlier ? toEarlier(send, question) : send);
  };
  const stepButtons = (main: boolean) =>
    steps.map((s, i) => (
      <Button
        key={s.id}
        kind={i === 0 && main ? 'main' : 'plain'}
        size="sm"
        disabled={sent}
        title={`Sends: ${earlier ? toEarlier(s.send, s.question) : s.send}`}
        onClick={() => say(s.send, s.question)}
        testId={`next-${s.id}`}
      >
        {s.label}
      </Button>
    ));
  const show = changed > 0 && onShowChanges;
  const stands = copies && copies.files.length > 0 ? copies : null;
  const large = stands && onSeeLarge && (onPreview || stands.files.some(isPage)) ? onSeeLarge : null;
  const offerEditorAi = Boolean(readOnly && changed === 0 && onSwitchEditor && /```|<!doctype html/i.test(text));
  const choiceCard = questionChoices && (
    <Card padded className="answer-question-card" testId="answer-question-card">
      <strong>{questionChoices.question}</strong>
      <p className="muted" style={{ margin: '4px 0 12px' }}>
        Pick one, or write your own answer below.
      </p>
      <div className="answer-question-choices">
        {questionChoices.choices.map((c, idx) => (
          <Button
            key={idx}
            kind="plain"
            size="sm"
            disabled={sent}
            onClick={() => say(c.send, questionChoices.question)}
            testId={`answer-choice-${idx}`}
          >
            {c.label}
          </Button>
        ))}
        <Button
          kind="quiet"
          size="sm"
          disabled={sent}
          onClick={() => say('You decide.', questionChoices.question)}
          testId="answer-choice-decide"
        >
          You decide
        </Button>
      </div>
    </Card>
  );
  if (earlier)
    return questionChoices || steps.length > 0 ? (
      <div className="answer-next-wrap" data-testid="answer-open">
        {choiceCard}
        {steps.length > 0 && (
          <div className="answer-next" role="group" aria-label="Answer this question">
            {stepButtons(true)}
          </div>
        )}
      </div>
    ) : null;
  return (
    <div className="answer-next-wrap">
      {choiceCard}
      {stands && <AnswerChanged copies={stands} onUndo={onUndo} onSeeLarge={large} onShowChanges={onShowChanges} />}
      {copies?.justKept && (
        <p className="answer-copies-note" role="status" data-testid="next-kept">
          Kept as it is now.
          {copies.canUndo && ' Undo to an earlier point, in the menu at the top right, can still take it back.'}
        </p>
      )}
      {copies?.none && (
        <p className="answer-copies-note" data-testid="next-no-copies">
          Nothing was saved from before this answer, so Undo can&apos;t take it back.
        </p>
      )}
      <div className="answer-next" role="group" aria-label="Next steps" data-testid="answer-next">
        {stepButtons(!stands)}
        {show && (
          <Button size="sm" onClick={onShowChanges} testId="next-changes">
            {changed === 1 ? 'See what changed in 1 file' : `See what changed in ${changed} files`}
          </Button>
        )}
        {onPreview && !large && (
          <Button size="sm" onClick={onPreview} testId="next-preview">
            See it running
          </Button>
        )}
        {offerEditorAi && (
          <Button size="sm" onClick={onSwitchEditor} testId="next-editor-ai">
            Use an AI that can save it
          </Button>
        )}
        {onAskOther && (
          <Button size="sm" onClick={onAskOther} testId="next-other">
            Ask another AI too
          </Button>
        )}
        {onRetry && (
          <Button kind="quiet" size="sm" onClick={onRetry} testId="retry">
            Try again
          </Button>
        )}
        <Button
          kind="quiet"
          size="sm"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
          testId="copy-reply"
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
        {onReport && (
          <Button kind="quiet" size="sm" onClick={onReport} testId="next-report">
            Report
          </Button>
        )}
      </div>
    </div>
  );
}

/** The choice after an answer changed files in a folder without Git. Keep is only "I have looked". */
function AnswerChanged({
  copies,
  onUndo,
  onSeeLarge,
  onShowChanges,
}: {
  copies: AnswerCopies;
  onUndo?: (() => void) | undefined;
  onSeeLarge: (() => void) | null;
  onShowChanges?: (() => void) | undefined;
}) {
  const rec = useRedactor();
  const { files } = copies;
  return (
    <div className="answer-copies" role="group" aria-label="What this answer changed" data-testid="answer-copies">
      <div className="answer-copies-row">
        <Button
          kind="main"
          icon="check"
          title="You have looked at it. Your files stay as they are now."
          onClick={copies.keep}
          testId="next-keep"
        >
          Keep changes
        </Button>
        {onUndo && copies.canUndo && (
          <Button icon="undo" title="Shows what goes back before anything changes" onClick={onUndo} testId="next-undo">
            Undo
          </Button>
        )}
        {onSeeLarge && (
          <Button kind="quiet" onClick={onSeeLarge} testId="next-large">
            See it large
          </Button>
        )}
        {onShowChanges && (
          <Button kind="quiet" onClick={onShowChanges} testId="next-changes">
            {changedWords(files.length)}
          </Button>
        )}
      </div>
      {answerNotes(
        files,
        (n) => rec.path(n, true),
        (n) => rec.name(n),
      ).map((words) => (
        <p key={words} className="answer-copies-note">
          {words}
        </p>
      ))}
    </div>
  );
}
