/** What a new chat often starts with: its skill, asked for by name at the start of the message. */
export const STARTERS = [
  { skill: 'fix-a-bug', label: 'Fix a problem' },
  { skill: 'plan-first', label: 'Plan first' },
  { skill: 'review-my-changes', label: 'Review my changes' },
  { skill: 'security-check', label: 'Security check' },
] as const;

/** `text` with the skill's name at its start, in place of another one there. */
export const startedWith = (skill: string, text: string): string =>
  `/${skill} ${text.replace(/^\s*\/[a-z0-9-]+(?=\s|$)\s*/i, '')}`;
