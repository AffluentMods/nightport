// One guide (d-guide): its short answer first, then whether this is my problem, what to do, how to check, and what if
// it did not help. Every line of the guide is here (guides/guideParts.ts), its sources at the end.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KnowledgeText } from '../../electron/knowledge/retrieve';
import { api, unwrap } from '../api';
import { isTyping } from '../brain/keys';
import { evidenceMark, freshnessMark, sourceOf, subjectTitle, topicTitle } from '../brain/knowledge-words';
import { Markdown } from '../components/Markdown';
import { isRemote } from '../remote/bridge';
import { Button, EmptyState, FailedState, Icon, Page, Tag } from '../ui';
import { guideParts } from './guides/guideParts';
import { useGuidesChanged, wordsOf } from './guides/guideState';
import './GuideDetailPage.css';

export interface GuideDetailPageProps {
  guideId: string;
  projectId: number | null;
  onBack(): void;
  /** Starts a chat with the guide named in its box: nothing is sent. */
  onUse?(guide: { id: string; title: string }): void;
}

/** A long guide comes in pages, cut between lines: read to its end. Null when it isn't there (any more). */
async function readWhole(projectId: number | null, id: string): Promise<KnowledgeText | null> {
  const pages: KnowledgeText[] = [];
  for (let ref: string | null = id; ref !== null; ) {
    const page: KnowledgeText | undefined = (await unwrap(api.knowledge.read({ projectId, ids: [ref] }))).entries[0];
    if (!page) return null;
    pages.push(page);
    ref = page.next;
  }
  // A page ends where a paragraph does, and the blank line after it is trimmed.
  return { ...pages[0]!, body: pages.map((p) => p.body).join('\n\n') };
}

const BACK = 'Guides';

export function GuideDetailPage({ guideId, projectId, onBack, onUse }: GuideDetailPageProps) {
  const [text, setText] = useState<KnowledgeText | null>(null);
  const [failed, setFailed] = useState<{ gone: boolean; words: string } | null>(null);
  const [again, askAgain] = useGuidesChanged(projectId);
  const top = useRef<HTMLSpanElement>(null);
  const shownOnce = useRef(false);
  const back = useRef(onBack);
  back.current = onBack;
  const goBack = useCallback(() => back.current(), []);

  useEffect(() => {
    if (isRemote) return;
    let alive = true;
    readWhole(projectId, guideId)
      .then((got) => {
        if (!alive) return;
        // It was here and isn't any more: Roblox support went off for the game it belongs to.
        if (!got && shownOnce.current) return goBack();
        shownOnce.current = got !== null;
        setFailed(got ? null : { gone: true, words: 'There is no such guide for this project.' });
        setText(got);
      })
      .catch((e: unknown) => alive && setFailed({ gone: false, words: wordsOf(e) }));
    return () => {
      alive = false;
    };
  }, [projectId, guideId, again, goBack]);

  const shown = text !== null;
  useEffect(() => {
    if (shown) top.current?.focus();
  }, [shown]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTyping(e.target)) return;
      if (document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      e.preventDefault();
      goBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goBack]);

  const { intro, parts } = useMemo(() => guideParts(text?.body ?? ''), [text]);
  const sources = (text?.sources ?? []).map(sourceOf).filter((s) => s !== null);
  const evidence = text && evidenceMark(text.evidence);
  const fresh = text && freshnessMark(text.freshness, text.reviewed);

  return (
    <Page
      title={
        <span ref={top} tabIndex={-1} className="gdd-title" data-testid="knowledge-guide-title">
          {text?.title ?? 'Guide'}
        </span>
      }
      subtitle={text ? `Short answer: ${text.summary}` : undefined}
      back={{ label: BACK, onClick: onBack, testId: 'knowledge-back' }}
      testId="guide-detail-page"
    >
      <article
        className="gdd"
        aria-label={text?.title ?? 'Guide'}
        data-testid="knowledge-guide"
        data-id={guideId}
        aria-busy={!isRemote && !text && !failed}
      >
        {isRemote ? (
          <EmptyState icon="book" title="Guides are on your computer" body="Open Nightport there to read this one." />
        ) : failed ? (
          failed.gone ? (
            <EmptyState
              icon="book"
              title={failed.words}
              action={
                <Button size="sm" onClick={onBack}>
                  Back to Guides
                </Button>
              }
            />
          ) : (
            <FailedState title="This guide could not be read" body={failed.words} onRetry={askAgain} />
          )
        ) : null}
        {text && !failed && (
          <>
            <div className="gdd-bar" data-testid="knowledge-guide-marks">
              {onUse && (
                <Button
                  kind="main"
                  onClick={() => onUse({ id: text.id, title: text.title })}
                  title="Starts a chat with this guide named in the box. You send it."
                  testId="guide-use"
                >
                  Use this in a chat
                </Button>
              )}
              <Tag tone={evidence!.careful ? 'warn' : text.evidence === 'tested' ? 'ok' : 'neutral'}>
                {evidence!.text}
              </Tag>
              <Tag tone={fresh!.careful ? 'warn' : 'neutral'}>{fresh!.text}</Tag>
              <Tag tone={sources.length ? 'neutral' : 'warn'}>
                {sources.length === 0 ? 'No sources' : sources.length === 1 ? '1 source' : `${sources.length} sources`}
              </Tag>
            </div>
            {text.when && (
              <section aria-labelledby="gdd-when">
                <h2 id="gdd-when">Is this your problem?</h2>
                <p>{text.when}</p>
              </section>
            )}
            {intro && <Markdown text={intro} />}
            {parts.map((p) => (
              <section key={p.id} aria-labelledby={`gdd-${p.id}`} data-testid={`guide-part-${p.id}`}>
                <h2 id={`gdd-${p.id}`}>{p.title}</h2>
                {p.sections.map((s, i) => (
                  <div key={i}>
                    {s.title && <h3>{s.title}</h3>}
                    <Markdown text={s.text} />
                  </div>
                ))}
              </section>
            ))}
            <section aria-labelledby="gdd-sources" data-testid="knowledge-sources">
              <h2 id="gdd-sources">Sources</h2>
              {sources.length === 0 ? (
                <p>It names none, so look it up before you rely on it.</p>
              ) : (
                <ul className="gdd-sources">
                  {sources.map((s) => (
                    <li key={s.href}>
                      <a
                        href={s.href}
                        title={s.href}
                        onClick={(e) => {
                          e.preventDefault();
                          // The main process opens it in the browser; this window never goes there.
                          window.open(s.href, '_blank');
                        }}
                      >
                        {s.label}
                        <Icon name="external" size={12} />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <p className="lib-line">
              {subjectTitle(text.workspace)}, {topicTitle(text.topic)}. Your AIs know it as{' '}
              <span className="mono">{text.id}</span>.
            </p>
          </>
        )}
      </article>
    </Page>
  );
}
