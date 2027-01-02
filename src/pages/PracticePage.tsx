// 2.0 Practice page (d-practice): real temporary folder, one change, one undo, no AI needed.
import { PracticeFlow } from '../start/PracticeFlow';
import './PracticePage.css';

export interface PracticePageProps {
  onDone(): void;
}

export function PracticePage({ onDone }: PracticePageProps) {
  return (
    <div className="practice-page-host" data-testid="practice-page">
      <PracticeFlow duringFirstStart={false} onDone={onDone} onSkip={onDone} />
    </div>
  );
}
