// About you (d-pop-aboutme) and Your rules (d-pop-rules): one box each, for the part of the file the AIs read. The
// file's properties and hint stay as they are, and a change made elsewhere meanwhile is never written over unasked.
import { useEffect, useId, useState } from 'react';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { isRemote } from '../../remote/bridge';
import { Button, Dialog, Notice, TextArea } from '../../ui';
import { ABOUT_ME, MEMORY_MAX, MY_RULES, joinMemory, openMemory, splitMemory } from './memoryText';
import './library.css';

export type MemoryFile = 'about' | 'rules';

const WORDS: Record<
  MemoryFile,
  { path: string; title: string; subtitle: string; box: string; example: string; foot: string; saved: string }
> = {
  about: {
    path: ABOUT_ME,
    title: 'About you',
    subtitle: 'Every AI reads this at the start of a chat. Keep it short.',
    box: 'About you',
    example: 'For example: I build small apps by myself. Use plain words, and say the answer first.',
    foot: 'It goes to the AI that answers, and to nobody else.',
    saved: 'Saved. New chats begin with it.',
  },
  rules: {
    path: MY_RULES,
    title: 'Your rules',
    subtitle: 'What every AI must always or never do, in your own words.',
    box: 'Your rules, one on each line',
    example: 'One on each line. For example:\nNever push to main.\nAsk before you add a library.',
    foot: 'An AI tries to follow these. To make sure it asks, use "Asks first" in the chat.',
    saved: 'Saved for every chat.',
  },
};

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function MemoryTextDialog({
  file,
  onClose,
  onSaved,
  onOpenFile,
}: {
  file: MemoryFile;
  onClose(): void;
  onSaved(words: string): void;
  onOpenFile(): void;
}) {
  const w = WORDS[file];
  const rec = useRedactor();
  const id = useId();
  /** The file as it was read: what I change is measured against it. */
  const [raw, setRaw] = useState<string | null>(null);
  const [text, setText] = useState('');
  /** What the box held before I typed: closing asks only about what I changed. */
  const [first, setFirst] = useState('');
  const [moved, setMoved] = useState(false);
  const [editable, setEditable] = useState(true);
  const [failed, setFailed] = useState('');
  const [saving, setSaving] = useState(false);
  /** The file's newer words, when it changed under my hands. */
  const [newer, setNewer] = useState<string | null>(null);

  const show = (now: string) => {
    const file = openMemory(now);
    setRaw(now);
    setText(file.text.trimEnd());
    setFirst(file.text.trimEnd());
    setMoved(file.moved);
  };
  useEffect(() => {
    let live = true;
    unwrap(api.vault.source({ path: w.path }))
      .then((s) => {
        if (!live) return;
        show(s.text);
        setEditable(s.editable);
      })
      .catch((e: unknown) => live && setFailed(said(e)));
    return () => {
      live = false;
    };
  }, [w.path]);

  // What is in it is mine and private: nothing of it is on a recording, so there it can't be changed either.
  const locked = rec.on || isRemote || !editable || raw === null;
  const dirty = raw !== null && text.trimEnd() !== first;
  const canSave = raw !== null && text.trimEnd() !== splitMemory(raw).text.trimEnd();
  const save = async (over = false) => {
    if (raw === null || saving) return;
    setSaving(true);
    setFailed('');
    try {
      const now = (await unwrap(api.vault.source({ path: w.path }))).text;
      if (now !== raw && !over) {
        setNewer(now);
        return;
      }
      await unwrap(api.vault.save({ path: w.path, text: joinMemory(openMemory(now).head, text) }));
      onSaved(w.saved);
    } catch (e) {
      setFailed(said(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={w.title}
      subtitle={w.subtitle}
      onClose={onClose}
      dirty={dirty}
      testId={`memory-${file}`}
      footer={
        <>
          <Button
            kind="quiet"
            className="lib-foot-left"
            // What is typed here and not saved isn't in the file yet.
            disabled={dirty}
            title={dirty ? 'Save or cancel first' : undefined}
            onClick={onOpenFile}
            testId="memory-open-file"
          >
            Open the file
          </Button>
          <Button kind="quiet" onClick={onClose} data-cancel testId="memory-cancel">
            {locked ? 'Close' : 'Cancel'}
          </Button>
          {!locked && (
            <Button
              kind="main"
              disabled={!(dirty || canSave) || saving}
              onClick={() => void save()}
              testId="memory-save"
            >
              {saving ? 'Saving' : 'Save'}
            </Button>
          )}
        </>
      }
    >
      {failed && <Notice tone="danger" message={rec.text(failed)} testId="memory-failed" />}
      {newer !== null && (
        <div className="lib-newer" role="alert" data-testid="memory-newer">
          <p>This file was changed somewhere else since you opened it. Nothing is saved yet.</p>
          <div>
            <Button
              size="sm"
              onClick={() => {
                show(newer);
                setNewer(null);
              }}
            >
              Show the newer one
            </Button>
            <Button size="sm" onClick={() => void save(true)}>
              Save mine
            </Button>
          </div>
        </div>
      )}
      <TextArea
        id={id}
        aria-label={w.box}
        aria-describedby={`${id}-foot`}
        rows={8}
        value={rec.on ? '' : text}
        readOnly={locked}
        placeholder={rec.on ? 'Hidden while you record' : raw === null ? '' : w.example}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            if (!locked && (dirty || canSave)) void save();
          }
        }}
        testId="memory-text"
      />
      {moved && !rec.on && (
        <p className="lib-line lib-warn" data-testid="memory-moved">
          Some of this stood in the file&apos;s hint, where no AI reads it.{' '}
          {!locked && 'Press Save, and every AI gets it.'}
        </p>
      )}
      {text.length > MEMORY_MAX && (
        <p className="lib-line lib-warn" role="status">
          An AI gets the first {MEMORY_MAX.toLocaleString('en-US')} characters. This has{' '}
          {text.length.toLocaleString('en-US')}.
        </p>
      )}
      <p className="lib-line" id={`${id}-foot`}>
        {rec.on
          ? 'Recording mode is on, so this is hidden. Turn it off to change it.'
          : isRemote
            ? 'You can read it here. To change it, open Nightport on your computer.'
            : w.foot}
      </p>
    </Dialog>
  );
}
