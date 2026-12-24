// What Create's runs are called on screen. Rows from older versions can hold a maker, kind or state
// that isn't made any more; those show as they were saved.
import type { CreateJobRecord, CreateProvider } from '../electron/shared/types';

export const MAKER: Record<CreateProvider, string> = {
  tripo3d: 'Tripo3D',
  meshy: 'Meshy',
  elevenlabs: 'ElevenLabs',
};

const STATE: Partial<Record<CreateJobRecord['status'], string>> = {
  pending_approval: 'Waiting for your yes',
  running: 'Being made',
  completed: 'Finished',
  denied: 'Denied',
  failed: 'Failed',
};

export const makerOf = (j: CreateJobRecord): string => MAKER[j.provider] ?? j.provider;
export const kindOf = (j: CreateJobRecord): string => (j.assetKind === 'sfx' ? 'Sound effect' : '3D model');
export const stateOf = (j: CreateJobRecord): string => STATE[j.status] ?? j.status;
