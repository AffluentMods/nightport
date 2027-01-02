// The key of the saved copies: made once, and kept where the app's other keys are (secrets.ts). Without a safe
// place for it there are no copies: they would lie open on the disk. No Electron imports.
import { randomBytes } from 'node:crypto';
import type { Secrets } from '../secrets';
import { UndoProblem } from './types';

export function undoKey(secrets: Pick<Secrets, 'getOrMake'>): Uint8Array {
  let key: Buffer;
  try {
    key = Buffer.from(
      secrets.getOrMake('undo', () => randomBytes(32).toString('base64')),
      'base64',
    );
  } catch {
    throw new UndoProblem('key');
  }
  if (key.length !== 32) throw new UndoProblem('key');
  return key;
}
