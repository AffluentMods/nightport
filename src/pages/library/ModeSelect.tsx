import type { SkillCardUse, SkillMode } from '../../../electron/shared/types';
import { Select } from '../../ui';

const MODE_WORDS: Record<SkillMode, string> = {
  always: 'Always ready',
  fits: 'When it fits',
  off: 'Off',
};
const MODE_HELP: Record<SkillMode, string> = {
  always: 'Every new chat is told about it from the start.',
  fits: 'Costs nothing until a task asks for it. Then your AI finds it.',
  off: 'Your AIs never use it on their own.',
};

/** When a skill is used: always ready, when it fits, or off. */
export function ModeSelect({
  skill,
  onMode,
}: {
  skill: Pick<SkillCardUse, 'name' | 'title' | 'mode'>;
  onMode(mode: SkillMode): void;
}) {
  return (
    <Select
      className={`skill-mode ${skill.mode}`}
      value={skill.mode}
      onChange={(e) => onMode(e.target.value as SkillMode)}
      aria-label={`When ${skill.title} is used`}
      title={MODE_HELP[skill.mode]}
      data-testid={`skill-mode-${skill.name}`}
    >
      {(Object.keys(MODE_WORDS) as SkillMode[]).map((m) => (
        <option key={m} value={m}>
          {MODE_WORDS[m]}
        </option>
      ))}
    </Select>
  );
}
