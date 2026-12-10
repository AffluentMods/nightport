// Asset Vault tool definitions: search_artwork_vault (read-only) and stage_asset.
// Note: stage_asset writes into a project folder and MUST NOT be wired to models without an explicit approval card.
import { z } from 'zod';
import { ASSET_TIERS, MAX_ASSET_TRIANGLES } from './types';
import type { ArtworkVaultService } from './vault';

export const SEARCH_ARTWORK_VAULT_DESC =
  'Search the local Nightport Asset Vault for 3D models, PBR materials, and CC0 audio by keyword, style, category, polygon tier, or rig status.';

export const STAGE_ASSET_DESC =
  'Copy a verified Asset Vault item into the target project folder under assets/vault/ and append its license and SHA-256 to assets/provenance.md.';

export const searchArtworkArgs = z.strictObject({
  query: z.string().max(160).optional(),
  category: z.string().max(80).optional(),
  style: z.string().max(80).optional(),
  tier: z.enum(ASSET_TIERS).optional(),
  riggedOnly: z.boolean().optional(),
  maxTriangles: z.number().int().min(0).max(MAX_ASSET_TRIANGLES).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

export const stageAssetArgs = z.strictObject({
  assetId: z.string().trim().min(1).max(200),
  gameRepoPath: z.string().trim().min(1).max(1024),
});

export function executeVaultTool(
  vault: ArtworkVaultService,
  toolName: 'search_artwork_vault' | 'stage_asset',
  rawArgs: unknown,
): string {
  if (toolName === 'search_artwork_vault') {
    const parsed = searchArtworkArgs.parse(rawArgs ?? {});
    const hits = vault.searchAssets({ ...parsed, limit: parsed.limit ?? 20 });
    return JSON.stringify(
      {
        count: hits.length,
        assets: hits.map((a) => ({
          id: a.id,
          name: a.name,
          packId: a.packId,
          category: a.category,
          style: a.style,
          tier: a.tier,
          triangles: a.triangles,
          studBounds: a.studBounds,
          rigged: a.rigged,
          format: a.format,
          license: a.license,
          tags: a.tags,
        })),
      },
      null,
      2,
    );
  }
  const parsed = stageAssetArgs.parse(rawArgs);
  const staged = vault.stageAssetToGame(parsed.assetId, parsed.gameRepoPath);
  return JSON.stringify(staged, null, 2);
}
