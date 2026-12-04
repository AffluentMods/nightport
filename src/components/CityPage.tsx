// The Brain: the neural core, with the flat map one click away. Which one I last used is remembered.
import { Assistant } from '../brain/Assistant';
import { BrainView } from '../brain/BrainView';
import { useState } from 'react';
import { GraphView } from '../graph/GraphView';

const MODE_KEY = 'nightport.brain.mode';
/** Saved under the page's old name before it was the Brain. */
const OLD_MODE_KEY = 'nightport.jarvis.mode';
type Mode = 'core' | 'graph';

interface Props {
  busyChatIds: number[];
  waitingChatIds: number[];
  onOpenChat(chatId: number): void;
  onOpenNote(path: string): void;
  onOpenApprovals(): void;
  onError(message: string): void;
  /** Changes when my folders do (names, colors, order), so the map redraws its lobes. */
  foldersKey?: string;
}

export default function CityPage(props: Props) {
  const [mode, setMode] = useState<Mode>(() => {
    const m = localStorage.getItem(MODE_KEY) ?? localStorage.getItem(OLD_MODE_KEY);
    return m === 'graph' ? m : 'core';
  });
  const go = (m: Mode) => {
    localStorage.setItem(MODE_KEY, m);
    setMode(m);
  };
  if (mode === 'core')
    return (
      <BrainView
        busyChatIds={props.busyChatIds}
        waitingChatIds={props.waitingChatIds}
        onOpenChat={props.onOpenChat}
        onOpenNote={props.onOpenNote}
        onError={props.onError}
        onShowMap={() => go('graph')}
        assistant={<Assistant onError={props.onError} />}
      />
    );
  return (
    <GraphView
      onOpenCore={() => go('core')}
      busyChatIds={props.busyChatIds}
      waitingChatIds={props.waitingChatIds}
      onOpenChat={props.onOpenChat}
      onOpenNote={props.onOpenNote}
      onError={props.onError}
      foldersKey={props.foldersKey}
    />
  );
}
