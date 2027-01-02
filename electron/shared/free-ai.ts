// The free AI on this computer: what the window is told about it. The work is in electron/free-ai.

export const FREE_AI_SIZES = ['small', 'large'] as const;
export type FreeAiSize = (typeof FREE_AI_SIZES)[number];

/**
 * How a size goes with this computer. `slow`: it runs, and answers take a while. `weak`: too much for its memory.
 * `room`: it would run, but the disk is too full.
 */
export type FreeAiFit = 'fits' | 'slow' | 'weak' | 'room';

export interface FreeAiChoice {
  size: FreeAiSize;
  /** The model as Ollama names it. */
  model: string;
  /** Its name and maker, for whoever wants to know. */
  name: string;
  /** What is still to be downloaded for it, the program included when it is missing. */
  download: number;
  /** What it takes on the disk afterwards. */
  disk: number;
  fit: FreeAiFit;
  /** One sentence: why it fits, or what is missing. */
  why: string;
  installed: boolean;
}

/** What runs now, in this order. */
export type FreeAiStep = 'program' | 'check' | 'start' | 'model' | 'wake';

/**
 * `waiting`: the internet went away, and it goes on by itself. `byHand`: the program has to be installed from its
 * maker's page, and Nightport goes on by itself once it is there.
 */
export type FreeAiState = 'idle' | 'working' | 'waiting' | 'paused' | 'byHand' | 'failed' | 'removing' | 'ready';

export type FreeAiProblemCode =
  | 'room'
  | 'notSigned'
  | 'damaged'
  | 'changed'
  | 'missing'
  | 'wontStart'
  | 'portTaken'
  | 'tooOld'
  | 'notRemoved'
  | 'other';

/** One cause in plain words, and the name of the one button that helps. */
export interface FreeAiProblem {
  code: FreeAiProblemCode;
  title: string;
  text: string;
  button: string;
}

export interface FreeAiStatus {
  state: FreeAiState;
  size: FreeAiSize | null;
  step: FreeAiStep | null;
  /** Bytes, over the program and the model together. */
  received: number;
  total: number;
  /** Null until it is known well enough to say. */
  secondsLeft: number | null;
  problem: FreeAiProblem | null;
  /** Ollama here: none, the copy Nightport got, or one that was here already. */
  program: 'none' | 'own' | 'other';
  version: string | null;
  /** A newer version than the copy Nightport got, once somebody looked. */
  newer: string | null;
  choices: FreeAiChoice[];
}
