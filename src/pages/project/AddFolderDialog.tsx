// Add a folder: one I have, a new empty one, or one from GitHub.
import { useEffect, useId, useRef, useState } from 'react';
import type { Project } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { useRedactor } from '../../recording';
import { Button, ChoiceCard, Dialog, Field, Fold, Notice, TextInput } from '../../ui';
import { say } from './words';
import './dialogs.css';

type Way = 'pick' | 'make' | 'get';

export function AddFolderDialog({ onAdded, onClose }: { onAdded(project: Project): void; onClose(): void }) {
  const r = useRedactor();
  const nameId = useId();
  const urlId = useId();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [place, setPlace] = useState<string | null>(null);
  const [busy, setBusy] = useState<Way | null>(null);
  const [error, setError] = useState<{ at: Way; words: string } | null>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  useEffect(() => {
    void unwrap(api.projects.place())
      .then(setPlace)
      .catch(() => undefined);
  }, []);

  const act = async (at: Way, what: () => Promise<Project | null>) => {
    setBusy(at);
    setError(null);
    try {
      const made = await what();
      if (made) onAdded(made);
    } catch (e) {
      if (open.current) setError({ at, words: say(e) });
    } finally {
      if (open.current) setBusy(null);
    }
  };
  const pick = () =>
    act('pick', async () => {
      const dir = await unwrap(api.projects.pickFolder());
      return dir ? unwrap(api.projects.add({ path: dir })) : null;
    });
  const changePlace = () =>
    void unwrap(api.projects.pickPlace())
      .then(setPlace)
      .catch((e: unknown) => setError({ at: 'make', words: say(e) }));
  const close = () => {
    if (busy === 'get') void api.projects.stopClone();
    onClose();
  };
  const where = (
    <p className="pd-place">
      <span>It goes in {place ? r.path(place) : '...'}</span>
      <Button kind="quiet" size="sm" disabled={busy !== null} onClick={changePlace} testId="add-place">
        Change
      </Button>
    </p>
  );
  const wrong = (at: Way) =>
    error?.at === at ? <Notice tone="danger" message={r.text(error.words)} testId="add-error" /> : null;

  return (
    <Dialog
      title="Add a folder"
      subtitle="A project is a folder. Your files stay where they are."
      onClose={close}
      dirty={busy === 'get'}
      testId="add-folder"
      footer={<Button onClick={close}>Cancel</Button>}
    >
      <div className="pd-stack">
        <ChoiceCard
          icon="folder"
          title="Pick a folder I have"
          subtitle="Nightport looks at what is in it and suggests a set-up"
          disabled={busy !== null}
          onClick={() => void pick()}
          testId="add-pick"
        />
        {wrong('pick')}
        <ChoiceCard
          icon="plus"
          title="Make a new, empty one"
          subtitle="For something you are about to start"
          disabled={busy !== null}
          selected={naming}
          onClick={() => setNaming((v) => !v)}
          testId="add-new"
        />
        {naming && (
          <form
            className="pd-stack pd-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) void act('make', () => unwrap(api.projects.create({ name })));
            }}
          >
            <Field label="What is it called?" htmlFor={nameId}>
              <span className="pd-line">
                <TextInput
                  id={nameId}
                  value={name}
                  maxLength={80}
                  autoFocus
                  disabled={busy !== null}
                  onChange={(e) => setName(e.target.value)}
                  testId="add-name"
                />
                <Button type="submit" kind="main" disabled={busy !== null || !name.trim()} testId="add-make">
                  Make it
                </Button>
              </span>
            </Field>
            {where}
            {wrong('make')}
          </form>
        )}
      </div>
      <Fold summary="Get one from GitHub" testId="add-github">
        <form
          className="pd-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (address.trim()) void act('get', () => unwrap(api.projects.clone({ address })));
          }}
        >
          <Field label="Its address on GitHub" htmlFor={urlId}>
            <span className="pd-line">
              <TextInput
                id={urlId}
                value={address}
                maxLength={500}
                placeholder="Paste its address"
                disabled={busy !== null}
                onChange={(e) => setAddress(e.target.value)}
                testId="add-address"
              />
              {busy === 'get' ? (
                <Button onClick={() => void api.projects.stopClone()} testId="add-stop">
                  Stop
                </Button>
              ) : (
                <Button type="submit" disabled={busy !== null || !address.trim()} testId="add-get">
                  Get it
                </Button>
              )}
            </span>
          </Field>
          {busy === 'get' && (
            <p className="pd-note" role="status">
              Downloading it. A large one takes a few minutes.
            </p>
          )}
          {!naming && where}
          {wrong('get')}
        </form>
      </Fold>
      <p className="pd-note">An AI works in the folder you pick. ChatGPT can also read files outside it.</p>
    </Dialog>
  );
}
