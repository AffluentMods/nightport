import { ELSEWHERE, systemFrom, wordsFor } from '../electron/shared/system-words';
import { isRemote } from './remote/bridge';

/** The words of the system this window is on (electron/shared/system-words.ts), or those for a phone's browser. */
export const HERE = isRemote ? ELSEWHERE : wordsFor(systemFrom(navigator.platform));
