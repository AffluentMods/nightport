// What the program before a step (step-hook.ts) and Nightport call things between them.

/** Nightport's pipe, and this chat's key for its steps alone. Both only in Codex's own environment. */
export const STEP_PIPE = 'NIGHTPORT_STEP_PIPE';
export const STEP_KEY = 'NIGHTPORT_STEP_KEY';
export const BEFORE_STEP = 'nightport/before_step';
