// Which project images are textures or generated skins, which All assets hides by default.

/** An image that is a texture or one of a generated skin set rather than art of its own: in a
 *  textures folder, or named for a map (albedo, normal, roughness...) or a skin. */
export function isTexture(a: { kind: string; name: string; relPath: string }): boolean {
  if (a.kind !== 'image') return false;
  if (/(^|[\\/])(textures?|skins?|materials?)[\\/]/i.test(a.relPath)) return true;
  return /(skin|texture|(^|[_.-])(albedo|basecolor|base_color|normal|nrm|roughness|rough|metallic|metalness|ao|occlusion|diff)([_.-]|$))/i.test(
    a.name,
  );
}
