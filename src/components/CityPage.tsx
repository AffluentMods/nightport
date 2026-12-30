// The Brain: the neural core, the one view. The
// project the prompt bar is locked to is remembered.
import { Assistant } from '../brain/Assistant';
import { BrainView } from '../brain/BrainView';
import { KnowledgePane } from '../brain/KnowledgePane';
import type { Project } from '../../electron/shared/types';
import '../brain/brain.css';
import { useState } from 'react';

const SCOPE_KEY = 'nightport.brain.scope';

/** The project (or the playbooks) the Brain is locked to; null: everything. */
export interface BrainScope {
  scope: string;
  name: string;
  includePlaybooks: boolean;
}

function savedScope(): BrainScope | null {
  try {
    const s = JSON.parse(localStorage.getItem(SCOPE_KEY) ?? 'null') as BrainScope | null;
    return s && typeof s.scope === 'string' && typeof s.name === 'string' ? s : null;
  } catch {
    return null;
  }
}

interface Props {
  busyChatIds: number[];
  waitingChatIds: number[];
  onOpenChat(chatId: number): void;
  onOpenNote(path: string): void;
  onOpenNotes(): void;
  onOpenApprovals(): void;
  onError(message: string): void;
  /** Changes when my folders do (names, colors, order). */
  foldersKey?: string;
  /** The project in front, whose kinds of work come first in Knowledge. */
  project?: Project | null;
  /** Knowledge is open instead of the picture. */
  knowledge?: boolean;
  /** Opens or closes it. Left out on the phone's page, which has no Knowledge. */
  onKnowledge?(open: boolean): void;
  /** The project's workspace setup, where its kinds of work are chosen. */
  onSetUpProject?(projectId: number): void;
}

export default function CityPage(props: Props) {
  const [scope, setScopeState] = useState<BrainScope | null>(savedScope);
  const setScope = (next: BrainScope | null) => {
    if (next) localStorage.setItem(SCOPE_KEY, JSON.stringify(next));
    else localStorage.removeItem(SCOPE_KEY);
    setScopeState(next);
  };
  if (props.knowledge && props.onKnowledge) {
    const { project, onKnowledge, onSetUpProject } = props;
    return (
      <KnowledgePane
        // Another project starts anew: nothing of the last one's stays on screen.
        key={project?.id ?? 'none'}
        project={project ?? null}
        onClose={() => onKnowledge(false)}
        onSetUp={project && onSetUpProject ? () => onSetUpProject(project.id) : undefined}
      />
    );
  }
  return (
    <BrainView
      busyChatIds={props.busyChatIds}
      waitingChatIds={props.waitingChatIds}
      onOpenChat={props.onOpenChat}
      onOpenNote={props.onOpenNote}
      onOpenNotes={props.onOpenNotes}
      onError={props.onError}
      onOpenKnowledge={props.onKnowledge && (() => props.onKnowledge?.(true))}
      assistant={<Assistant onError={props.onError} scope={scope} onScope={setScope} />}
    />
  );
}
