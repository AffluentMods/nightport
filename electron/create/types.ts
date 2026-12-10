// Types for BYO Create Studio (Meshy, Tripo3D, ElevenLabs, local ComfyUI) with spend caps and approval cards.

export const CREATE_PROVIDERS = ['meshy', 'tripo3d', 'elevenlabs', 'comfyui'] as const;
export type CreateProvider = (typeof CREATE_PROVIDERS)[number];

export const CREATE_ASSET_KINDS = ['3d_model', '3d_kit', 'sfx', 'texture'] as const;
export type CreateAssetKind = (typeof CREATE_ASSET_KINDS)[number];

export const CREATE_JOB_STATUSES = [
  'pending_approval',
  'approved',
  'running',
  'completed',
  'denied',
  'failed',
] as const;
export type CreateJobStatus = (typeof CREATE_JOB_STATUSES)[number];

export interface CreateProviderStatus {
  provider: CreateProvider;
  label: string;
  configured: boolean;
  localFree: boolean;
  endpointUrl?: string;
  licenseNote: string;
}

export interface CreateSpendCap {
  scope: string; // 'global_daily' or 'game:<gameId>'
  maxUsd: number;
  spentUsd: number;
  pendingUsd: number;
  remainingUsd: number;
}

export interface CreateJobRecord {
  id: string;
  gameId: string | null;
  provider: CreateProvider;
  assetKind: CreateAssetKind;
  prompt: string;
  polyTier: 'low_poly' | 'mid_poly' | 'high_poly' | 'rigged_character';
  estimatedUsd: number;
  actualUsd: number;
  status: CreateJobStatus;
  approvalToken: string | null;
  outputPath: string | null;
  provenanceLogged: boolean;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RequestCreateJobInput {
  gameId?: string | null;
  provider: CreateProvider;
  assetKind: CreateAssetKind;
  prompt: string;
  polyTier?: 'low_poly' | 'mid_poly' | 'high_poly' | 'rigged_character';
}

export interface ProviderGenerationResult {
  bytes: Buffer;
  extension: string;
  actualUsd: number;
  triangles?: number;
  license: string;
}
