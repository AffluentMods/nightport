import './remote/bridge';
import type { Result } from '../electron/shared/types';

// In a phone's browser the bridge makes window.switchboard. Imported here too: the build's order of its files can put
// this one before main.tsx's first import.
export const api = window.switchboard;

/** Turns a failed IPC result into a thrown Error whose message is fit to show. */
export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  const r = await call;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
