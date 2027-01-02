// What a word means, above what Help finds, when somebody asks for the word ("what is a token").
import { useState } from 'react';
import type { Word } from '../../electron/shared/words';
import { Over } from '../settings/parts';
import { WordsDialog } from '../settings/popups/WordsDialog';
import { Card } from '../ui';

export function WordMeaning({ word }: { word: Word }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <Card padded className="help-word" testId="help-word">
        <p role="status">
          <strong>{word.word}</strong>
          <span>{word.means}.</span>
        </p>
        <button type="button" className="link-button" onClick={() => setAll(true)} data-testid="help-word-all">
          What the other words mean
        </button>
      </Card>
      {all && (
        <Over>
          <WordsDialog onClose={() => setAll(false)} />
        </Over>
      )}
    </>
  );
}
