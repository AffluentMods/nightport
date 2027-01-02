// Types for Create (Tripo3D, Meshy and ElevenLabs with my own keys): spend caps and approval cards.

export const CREATE_PROVIDERS = ['tripo3d', 'meshy', 'elevenlabs'] as const;
export type CreateProvider = (typeof CREATE_PROVIDERS)[number];

/** Tripo and Meshy make a model from a description, ElevenLabs a sound effect. */
export const CREATE_ASSET_KINDS = ['3d_model', 'sfx'] as const;
export type CreateAssetKind = (typeof CREATE_ASSET_KINDS)[number];

/** Who makes a picture (shared/types.ts, ImageMaker). */
export type PictureMaker = 'gemini' | 'local';

export const POLY_TIERS = ['low_poly', 'mid_poly', 'high_poly'] as const;
export type PolyTier = (typeof POLY_TIERS)[number];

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
  licenseNote: string;
  /** About what one job costs, in USD. */
  estimateUsd: number;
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
  /** Pictures are made by Gemini or this PC. Rows from before 1.2.88 can also say 'comfyui', and '3d_kit' or 'texture' below. */
  provider: CreateProvider | PictureMaker;
  assetKind: CreateAssetKind | 'picture';
  prompt: string;
  polyTier: PolyTier;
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
  polyTier?: PolyTier;
}

export interface ProviderGenerationResult {
  bytes: Buffer;
  extension: string;
  actualUsd: number;
  triangles?: number;
  license: string;
}
