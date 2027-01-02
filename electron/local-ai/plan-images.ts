// Pictures on a plan instead of a key: what make_image asks for, and how it hears a no. Who makes them is
// electron/subscriptions/plan-pictures.ts. No Electron imports.
import type { Aspect } from './gemini-images';
import { UserError } from '../store/repo';

/** What a picture made on the plan is called in usage. It starts as the key's models do: one limit a day counts both. */
export const PLAN_MODEL = 'gemini-on-google-plan';

export type PlanNo = 'not-installed' | 'not-signed-in' | 'limit' | 'refused' | 'timeout' | 'stopped' | 'failed';

/** No picture, and why: `message` is what the person or the asking model reads. */
export class NoPlanPicture extends UserError {
  constructor(
    readonly why: PlanNo,
    message: string,
  ) {
    super(message);
  }
}

export interface PlanImages {
  /** Whether Gemini's program is on this computer. Whether it is signed in shows when it is asked for a picture. */
  there(): Promise<boolean>;
  generate(o: { prompt: string; aspect: Aspect; signal?: AbortSignal }): Promise<{ bytes: Buffer; mime: string }>;
}
