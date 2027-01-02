// The words this app uses, each in one line (electron/shared/words.ts).
import { WORDS } from '../../../electron/shared/words';
import { Dialog } from '../../ui';

export function WordsDialog({ onClose }: { onClose(): void }) {
  // Closed with the X at its top: a button at the foot would have the focus, and open the list at its end.
  return (
    <Dialog title="What the words mean" onClose={onClose} testId="words-dialog">
      <dl className="sp-words">
        {WORDS.map(({ word, means }) => (
          <div key={word}>
            <dt>{word}</dt>
            <dd>{means}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
