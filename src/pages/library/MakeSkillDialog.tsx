// Make a skill (d-pop-skill): say what it should know, an AI drafts it, and I read it before it counts. Or I write
// it myself. Nothing is saved until I keep it.
import { useEffect, useId, useState } from 'react';
import { api, unwrap } from '../../api';
import { Markdown } from '../../components/Markdown';
import { isRemote } from '../../remote/bridge';
import { parseSkill, serializeSkill } from '../../skills/skillDoc';
import { Button, Dialog, Field, Notice, StateMark, TextArea, TextInput } from '../../ui';
import { dropFresh, freshSkill, keepFresh, slugOf } from './freshSkill';
import { useSkillDraft, useWriterName } from './skillDraft';
import './library.css';

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function MakeSkillDialog({
  onClose,
  onMade,
}: {
  onClose(): void;
  /** Its file and its folder, in the Nightport folder. */
  onMade(path: string, folder: string): void;
}) {
  const id = useId();
  const [fresh, setFresh] = useState(freshSkill);
  useEffect(() => keepFresh(fresh), [fresh]);
  const started = Boolean(fresh.request.trim() || fresh.name.trim() || fresh.description.trim());
  const [myself, setMyself] = useState(started && !fresh.request.trim());
  const [failed, setFailed] = useState('');
  const [saving, setSaving] = useState(false);
  const writer = useWriterName();
  const { draft, start, reset } = useSkillDraft(setFailed);
  const who = (draft.state === 'writing' || draft.state === 'done' ? draft.modelName : '') || writer || 'An AI';

  // The draft's own name and words, for me to change before I keep it.
  useEffect(() => {
    if (draft.state !== 'done') return;
    const doc = parseSkill(draft.text);
    setFresh((f) => ({
      ...f,
      name: f.name.trim() ? f.name : doc.name,
      description: f.description.trim() ? f.description : doc.description.trim(),
    }));
  }, [draft]);

  const close = () => {
    dropFresh();
    onClose();
  };
  const slug = slugOf(fresh.name);
  const ready = Boolean(slug && fresh.description.trim());
  const ask = () => {
    const request = fresh.request.trim();
    if (!request || draft.state === 'writing') return;
    setFailed('');
    const when = fresh.description.trim();
    start({ name: slug || null, request: when ? `${request}\n\nWhen to use it: ${when}` : request, current: null });
  };
  /** Makes the skill's folder, then writes the whole draft in it when there is one. */
  const make = async (full: string | null) => {
    if (!ready || saving) return;
    setSaving(true);
    setFailed('');
    const description = fresh.description.trim();
    try {
      const r = await unwrap(api.skills.create({ name: slug, description }));
      if (full)
        await unwrap(
          api.vault.save({ path: r.path, text: serializeSkill({ ...parseSkill(full), name: slug, description }) }),
        );
      dropFresh();
      onMade(r.path, r.path.replace(/\/SKILL\.md$/, ''));
    } catch (e) {
      setFailed(said(e));
    } finally {
      setSaving(false);
    }
  };

  const title = 'Make a skill';
  if (isRemote)
    return (
      <Dialog
        title={title}
        onClose={onClose}
        testId="new-skill-on-pc"
        footer={
          <Button onClick={onClose} data-cancel>
            Close
          </Button>
        }
      >
        <p className="lib-line" role="note" data-testid="skill-on-pc">
          Skills are made on your computer. Open Skills in Nightport there. This phone can use one as soon as it is
          saved.
        </p>
      </Dialog>
    );

  const problem = failed || (draft.state === 'failed' ? draft.message : '');
  const names = (
    <>
      <Field
        label="Name"
        htmlFor={`${id}-name`}
        hint={fresh.name.trim() && slug !== fresh.name.trim() ? `Saved as ${slug || '(nothing yet)'}` : undefined}
      >
        <TextInput
          id={`${id}-name`}
          value={fresh.name}
          maxLength={64}
          placeholder="weekly-report"
          onChange={(e) => setFresh({ ...fresh, name: e.target.value })}
          testId="new-skill-name"
        />
      </Field>
      <Field label="When should an AI use it?" htmlFor={`${id}-when`}>
        <TextInput
          id={`${id}-when`}
          value={fresh.description}
          maxLength={500}
          placeholder="Writes my Friday report: wins, risks and next steps"
          onChange={(e) => setFresh({ ...fresh, description: e.target.value })}
          testId="new-skill-description"
        />
      </Field>
    </>
  );

  return (
    <Dialog
      title={title}
      subtitle={
        draft.state === 'done'
          ? `${who} wrote this. Read it, and change the name or the words if you like.`
          : 'Tell an AI how you like one job done. It writes the skill, you read it before it counts.'
      }
      wide={draft.state === 'done'}
      onClose={close}
      dirty={started || draft.state === 'writing' || draft.state === 'done'}
      testId="new-skill-form"
      footer={
        draft.state === 'done' ? (
          <>
            <Button kind="quiet" className="lib-foot-left" onClick={reset} testId="skill-draft-discard">
              Ask again
            </Button>
            <Button kind="quiet" onClick={close} data-cancel>
              Cancel
            </Button>
            <Button
              kind="main"
              disabled={!ready || saving}
              onClick={() => void make(draft.text)}
              testId="skill-draft-use"
            >
              {saving ? 'Saving' : 'Keep this skill'}
            </Button>
          </>
        ) : draft.state === 'writing' ? (
          <Button onClick={reset} testId="skill-draft-stop">
            Stop
          </Button>
        ) : (
          <>
            <Button
              kind="quiet"
              className="lib-foot-left"
              onClick={() => {
                setFailed('');
                setMyself(!myself);
              }}
              testId="new-skill-other"
            >
              {myself ? 'Let an AI draft it' : 'Write it myself'}
            </Button>
            <Button kind="quiet" onClick={close} data-cancel>
              Cancel
            </Button>
            {myself ? (
              <Button kind="main" disabled={!ready || saving} onClick={() => void make(null)} testId="new-skill-save">
                {saving ? 'Saving' : 'Make it and write'}
              </Button>
            ) : (
              <Button kind="main" disabled={!fresh.request.trim()} onClick={ask} testId="new-skill-ai-go">
                Draft it for me
              </Button>
            )}
          </>
        )
      }
    >
      {problem && <Notice tone="danger" message={problem} testId="skill-draft-failed" />}
      {draft.state === 'done' ? (
        <>
          {names}
          <div className="lib-draft" tabIndex={0} role="region" aria-label="The draft" data-testid="new-skill-draft">
            <Markdown text={parseSkill(draft.text).body} />
          </div>
        </>
      ) : draft.state === 'writing' ? (
        <div className="lib-writing" role="status" data-testid="new-skill-writing">
          <StateMark state="working" label="Writing" />
          <p className="lib-line">{who} is writing the draft. Nothing is saved yet.</p>
        </div>
      ) : myself ? (
        names
      ) : (
        <Field
          label="What should it know how to do?"
          htmlFor={`${id}-what`}
          hint={`${who} writes it: the one you picked for Ask Nightport.`}
        >
          <TextArea
            id={`${id}-what`}
            rows={3}
            value={fresh.request}
            placeholder="For example: write release notes the way I like them"
            onChange={(e) => setFresh({ ...fresh, request: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                ask();
              }
            }}
            testId="new-skill-ai-input"
          />
        </Field>
      )}
    </Dialog>
  );
}
