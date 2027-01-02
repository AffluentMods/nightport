// What the runs of Make are called on screen. Rows from older versions can hold a maker, kind or state
// that isn't made any more; those show as they were saved.
import type { CreateJobRecord, CreateProvider } from '../electron/shared/types';

export const MAKER: Record<CreateProvider, string> = {
  tripo3d: 'Tripo3D',
  meshy: 'Meshy',
  elevenlabs: 'ElevenLabs',
};

const PICTURES: Partial<Record<CreateJobRecord['provider'], string>> = { gemini: 'Gemini', local: 'This computer' };

const STATE: Partial<Record<CreateJobRecord['status'], string>> = {
  pending_approval: 'Waiting for your yes',
  running: 'Being made',
  completed: 'Finished',
  denied: 'Not made: you said no',
  failed: 'Failed',
};

export const makerOf = (j: CreateJobRecord): string =>
  PICTURES[j.provider] ?? MAKER[j.provider as CreateProvider] ?? j.provider;
export const kindOf = (j: CreateJobRecord): string =>
  j.assetKind === 'sfx' ? 'Sound effect' : j.assetKind === 'picture' ? 'Picture' : '3D model';
export const stateOf = (j: CreateJobRecord): string => STATE[j.status] ?? j.status;
