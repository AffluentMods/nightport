/**
 * Whether a page here can draw in 3D (WebGL 2, which three.js needs). Asked only once a renderer
 * couldn't be made, to tell a computer without it from a fault of ours: asking takes a context of its own.
 */
export function has3d(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}
