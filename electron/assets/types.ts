// Shared types and Zod validation for Nightport Asset Vault packs (.zip) and assets.
import { z } from 'zod';

export const ASSET_TIERS = ['low_poly', 'mid_poly', 'high_poly', 'rigged_character', 'pbr_material', 'audio'] as const;
export type AssetTier = (typeof ASSET_TIERS)[number];

export const ASSET_FORMATS = ['glb', 'fbx', 'png_pbr', 'ogg'] as const;
export type AssetFormat = (typeof ASSET_FORMATS)[number];

/** Maximum mesh triangle count enforced at pack import. */
export const MAX_ASSET_TRIANGLES = 20_000;
export const ROBLOX_MAX_TRIANGLES = MAX_ASSET_TRIANGLES;

/** Allowed PBR channel keys: lowercase ASCII letters, digits, and underscores only (blocks path traversal). */
export const PBR_MAP_KEY_RE = /^[a-z0-9_]{1,32}$/;

export const studBoundsSchema = z.object({
  x: z.number().finite().min(0),
  y: z.number().finite().min(0),
  z: z.number().finite().min(0),
});

export const manifestAssetSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/),
  name: z.string().trim().min(1).max(160),
  category: z.string().trim().min(1).max(80),
  style: z.string().trim().min(1).max(80),
  tier: z.enum(ASSET_TIERS),
  triangles: z.number().int().min(0),
  vertices: z.number().int().min(0).default(0),
  materialCount: z.number().int().min(0).default(1),
  textureMaxPx: z.number().int().min(0).default(0),
  studBounds: studBoundsSchema.default({ x: 0, y: 0, z: 0 }),
  rigged: z.boolean().default(false),
  format: z.enum(ASSET_FORMATS),
  modelFile: z.string().trim().min(1).max(300),
  thumbnailFile: z.string().trim().max(300).nullable().optional(),
  pbrMaps: z
    .record(
      z.string().regex(PBR_MAP_KEY_RE, 'PBR channel name must be 1 to 32 lowercase letters, digits, or underscores'),
      z.string().trim().min(1).max(300),
    )
    .default({}),
  tags: z.array(z.string().trim().min(1).max(60)).max(40).default([]),
  source: z.string().trim().min(1).max(200),
  license: z.string().trim().min(1).max(120),
  attribution: z.string().max(400).default(''),
  sha256: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{64}$/),
});

export const packManifestSchema = z.object({
  packId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9._-]*$/),
  packName: z.string().trim().min(1).max(160),
  version: z.string().trim().min(1).max(40),
  license: z.string().trim().min(1).max(120),
  author: z.string().trim().min(1).max(160),
  createdAt: z.string().trim().min(1).max(80),
  assets: z
    .array(manifestAssetSchema)
    .max(20_000)
    .superRefine((assets, ctx) => {
      const seen = new Set<string>();
      for (const a of assets) {
        if (seen.has(a.id)) ctx.addIssue({ code: 'custom', message: `two assets are both called "${a.id}"` });
        seen.add(a.id);
      }
    }),
});

export type ManifestAsset = z.output<typeof manifestAssetSchema>;
export type PackManifest = z.output<typeof packManifestSchema>;

export interface ArtworkPackRecord {
  id: string;
  name: string;
  version: string;
  license: string;
  author: string;
  sourcePath: string;
  installDir: string;
  assetCount: number;
  sha256: string;
  installedAt: number;
}

export interface ArtworkAssetRecord {
  id: string;
  packId: string;
  name: string;
  category: string;
  style: string;
  tier: AssetTier;
  triangles: number;
  vertices: number;
  materialCount: number;
  textureMaxPx: number;
  studBounds: { x: number; y: number; z: number };
  rigged: boolean;
  format: AssetFormat;
  modelRelPath: string;
  thumbRelPath: string | null;
  pbrMaps: Record<string, string>;
  tags: string[];
  source: string;
  license: string;
  attribution: string;
  sha256: string;
}

export interface ArtworkSearchFilter {
  query?: string;
  category?: string;
  style?: string;
  tier?: AssetTier;
  riggedOnly?: boolean;
  packId?: string;
  maxTriangles?: number;
  limit?: number;
}

export interface StagedAssetResult {
  assetId: string;
  packId: string;
  destPath: string;
  pbrDestPaths: string[];
  provenancePath: string;
}
