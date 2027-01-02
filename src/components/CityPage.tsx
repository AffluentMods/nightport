// The Brain: the neural core, the one view. The
// project the prompt bar is locked to is remembered.
import { Assistant } from '../brain/Assistant';
import { BrainView } from '../brain/BrainView';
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
  /** Opens the guides. Left out on the phone's page, which has none. */
  onOpenGuides?(): void;
  /** Opens a project's own page. */
  onOpenProject(projectId: number): void;
  /** Back to the Library. */
  onBack(): void;
  /** Opens on the map, whatever was open here last; an id: at that thing. */
  onMap?: boolean | string;
}

export default function CityPage(props: Props) {
  const [scope, setScopeState] = useState<BrainScope | null>(savedScope);
  const setScope = (next: BrainScope | null) => {
    if (next) localStorage.setItem(SCOPE_KEY, JSON.stringify(next));
    else localStorage.removeItem(SCOPE_KEY);
    setScopeState(next);
  };
  return (
    <BrainView
      busyChatIds={props.busyChatIds}
      waitingChatIds={props.waitingChatIds}
      onOpenChat={props.onOpenChat}
      onOpenNote={props.onOpenNote}
      onOpenNotes={props.onOpenNotes}
      onError={props.onError}
      onOpenKnowledge={props.onOpenGuides}
      onOpenProject={props.onOpenProject}
      onBack={props.onBack}
      onMap={props.onMap}
      assistant={<Assistant onError={props.onError} scope={scope} onScope={setScope} />}
    />
  );
}
