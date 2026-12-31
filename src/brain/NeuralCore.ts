// The Brain: my projects, chats, notes and files as a 3D network inside a real brain.
//   - The cortex is one lit surface (the MNI ICBM152 template) with dust resting on it. Projects
//     color the part they live in; that is worked out once per change, never while drawing.
//   - Working chats send rings of light across it, and a thought runs along a link now and then.
//   - Kept light: bloom at half size, no MSAA, at most 1.5x pixels, picking once per frame, labels
//     placed only when the camera moved, and no frames at all when nothing changes.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { GraphEdgeKind, GraphNode, GraphNodeType, KnowledgeGraph } from '../../electron/shared/types';
import { EDGE_COLORS, MODEL_COLORS, TYPE_COLORS, colorOf, lobeColorOf } from '../graph/draw';
import {
  BrainLayout3D,
  cortexRecency,
  cortexSizeOf,
  earliestProjectTimes,
  hashStr,
  isNodeVisibleAtTime,
  type BrainEdge3D,
  type BrainHull,
  type BrainNode3D,
} from './brainLayout';
import { loadBrainMeshes } from './brainMesh';
import { buildPickPartition, pickNodeFromPartition, type PickPartition } from './pickHelper';

export type CoreLens = 'network' | 'bridges' | 'activity';
export type CoreTopology = 'brain' | 'constellation';

export interface CoreVisualState {
  hiddenTypes: Set<GraphNodeType>;
  hiddenProjects: Set<number>;
  lens: CoreLens;
  topology: CoreTopology;
  selectedId: string | null;
  focusedId: string | null;
  hoveredId: string | null;
  /** Region key hovered in the left legend (illuminates that lobe/cluster). */
  hoveredRegionKey: string | null;
  /** Timeline replay cutoff in ms (null shows the full graph). */
  timelineCutoff: number | null;
  /** Highlighted neighborhood (node + 1-hop or 2-hop links, or active bridge pathway). */
  litIds: Set<string> | null;
  /** Search matches (dims everything else when non-null). */
  matchIds: Set<string> | null;
  /** Active bridge pair isolation, when inspecting a specific project-to-project bridge. */
  activeBridgeNodes: Set<string> | null;
  busyChats: Set<number>;
  waitingChats: Set<number>;
}

export interface ScreenProjection {
  id: string;
  label: string;
  type: GraphNodeType;
  color: string;
  x: number;
  y: number;
  depth: number;
  /** The node's own radius on screen, in pixels. */
  r: number;
  visible: boolean;
}

export interface CoreCallbacks {
  motion: boolean;
  /** Fires only when the hovered node id actually changes (never per mouse pixel). */
  onHoverChange(id: string | null, x: number, y: number): void;
  /** Lightweight pointer coordinate update while hovering a node (for direct DOM transform, no React state). */
  onHoverMove(x: number, y: number): void;
  onSelect(id: string | null): void;
  onDoubleClick(id: string | null): void;
  /** Fires after rendering; `cameraMoved` lets the HUD skip label layout when nothing moved. */
  onFrame(cameraMoved: boolean): void;
}

// Deep obsidian-space near-black (clean dark backdrop for glowing cortical starlight).
const BG_LINEAR = new THREE.Color().setRGB(0.00055, 0.00062, 0.00105);
const DEFAULT_CAM_POS = new THREE.Vector3(3.12, 0.24, 0.78);
const DEFAULT_TARGET = new THREE.Vector3(-0.06, -0.03, 0);
const CONSTELLATION_CAM_POS = new THREE.Vector3(0.18, 0.72, 3.68);
const CONSTELLATION_TARGET = new THREE.Vector3(0, -0.02, 0);

// ---------- loop-free, ultra-fast GLSL shaders ----------

/** How many rings of light can cross the brain at once. */
const WAVES = 4;

// A ring of light spreading over the brain from a place a chat is working on. Each wave is where it
// started and how far along it is (0 just begun, 1 over).
const WAVE_GLSL = /* glsl */ `
  uniform vec4 uWaves[${WAVES}];
  uniform vec3 uWaveCol[${WAVES}];
  vec3 waveLight(vec3 p) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < ${WAVES}; i++) {
      float age = uWaves[i].w;
      if (age >= 1.0) continue;
      float d = distance(p, uWaves[i].xyz);
      float gap = (d - age * 1.15) / (0.045 + age * 0.08);
      float left = 1.0 - age;
      sum += uWaveCol[i] * (exp(-gap * gap) * left * left + exp(-d * d * 14.0) * left * left * left * 0.6);
    }
    return sum;
  }
`;

const CLOUD_VERT = /* glsl */ `
  attribute vec3 aScatter;
  attribute float aCurv;
  attribute float aSize;
  attribute float aSeed;
  attribute float aFade;
  attribute vec4 aLobe;
  uniform float uTime;
  uniform float uScale;
  uniform float uMorph;
  varying float vCurv;
  varying float vTwinkle;
  varying float vFade;
  varying vec4 vLobe;
  varying float vMorph;
  varying vec3 vWave;
  ${WAVE_GLSL}
  void main() {
    float m = smoothstep(0.0, 1.0, uMorph);
    vec3 p = mix(position, aScatter, m);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vCurv = aCurv;
    vTwinkle = 0.74 + 0.26 * sin(uTime * (0.75 + aSeed * 1.45) + aSeed * 43.0);
    // Dust on the far side shows through faintly, so the folds facing me stay clear.
    vec3 outward = normalize(normalMatrix * (position - vec3(sign(position.x) * 0.24, -0.04, 0.0)));
    float facing = dot(outward, normalize(-mv.xyz));
    vFade = aFade * mix(mix(0.22, 1.0, smoothstep(-0.2, 0.3, facing)), 1.0, m);
    vLobe = aLobe;
    vMorph = m;
    vWave = waveLight(position) * (1.0 - m);
    float lit = min(1.0, max(vWave.r, max(vWave.g, vWave.b)));
    float sizeMorph = mix(1.0, 0.72, m) * (1.0 + lit * 0.7);
    gl_PointSize = clamp(aSize * sizeMorph * uScale / max(-mv.z, 0.45), 1.25, 6.2);
    gl_Position = projectionMatrix * mv;
  }
`;

const CLOUD_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform float uLobeMix;
  varying float vCurv;
  varying float vTwinkle;
  varying float vFade;
  varying vec4 vLobe;
  varying float vMorph;
  varying vec3 vWave;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float core = smoothstep(0.24, 0.0, d);
    float halo = pow(max(0.0, 1.0 - d * 2.0), 2.15) * 0.58;
    float crest = smoothstep(0.32, 0.94, vCurv);

    // Dust is a soft silver-blue, tinted by the projects nearest to it.
    vec3 baseDust = mix(vec3(0.26, 0.34, 0.52), vec3(0.64, 0.74, 0.96), crest);
    float tintAmt = (vLobe.w > 0.01 ? clamp(0.55 + vLobe.w * 1.2, 0.0, 0.95) : 0.0) * uLobeMix;
    vec3 lobeCol = mix(vLobe.rgb, vec3(0.95, 0.97, 1.0), 0.16);
    vec3 tint = mix(baseDust, lobeCol, tintAmt);

    // Capped, so overlapping dust never turns into white blobs.
    vec3 col = mix(tint, vec3(0.96, 0.98, 1.0), core * 0.1) * (0.86 + crest * 0.32 + min(vLobe.w, 1.4) * 0.2);
    col = min(col, vec3(1.22));

    float morphAtten = mix(1.0, 0.18, vMorph);
    float a = (core * 0.78 + halo) * vTwinkle * vFade * uOpacity * morphAtten * (0.62 + crest * 0.52);
    float lit = min(1.0, max(vWave.r, max(vWave.g, vWave.b)));
    col = mix(col, vWave * 1.3, lit * 0.8);
    a += lit * vFade * (core + halo) * 0.7;
    if (a < 0.003) discard;
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.72));
  }
`;

const SPACE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aSeed;
  uniform float uTime;
  uniform float uScale;
  varying float vTwinkle;
  varying float vSeed;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vTwinkle = 0.55 + 0.45 * sin(uTime * (0.35 + aSeed * 0.8) + aSeed * 61.0);
    vSeed = aSeed;
    gl_PointSize = clamp(aSize * uScale / max(-mv.z, 1.0), 1.0, 3.2);
    gl_Position = projectionMatrix * mv;
  }
`;

const SPACE_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying float vTwinkle;
  varying float vSeed;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float glow = pow(max(0.0, 1.0 - d * 2.0), 2.4);
    vec3 col = mix(vec3(0.68, 0.76, 0.94), vec3(0.92, 0.86, 0.76), smoothstep(0.65, 0.95, vSeed));
    float a = glow * vTwinkle * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(col, a);
  }
`;

const HALO_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HALO_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    if (d > 1.0) discard;
    float soft = pow(max(0.0, 1.0 - d), 2.6);
    // A little noise, so so dark a glow has no visible steps.
    float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    float a = soft * uOpacity * (1.0 + grain * 0.12);
    if (a < 0.0005) discard;
    gl_FragColor = vec4(uColor * 0.92, a);
  }
`;

// The cortex itself: dark glass lit from the upper left like moonlight, darker down in the folds, a
// rim where it turns away, and a breath of each project's color where that project lives. Only the
// side facing me is drawn (see surfaceDepth), so the folds read as folds.
const SURFACE_VERT = /* glsl */ `
  attribute float aCurv;
  attribute float aFade;
  attribute vec4 aLobe;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  varying float vCurv;
  varying float vFade;
  varying vec4 vLobe;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * normal;
    vView = -mv.xyz;
    vPos = position;
    vCurv = aCurv;
    vFade = aFade;
    vLobe = aLobe;
    gl_Position = projectionMatrix * mv;
  }
`;

const SURFACE_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform float uTime;
  uniform float uMotion;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vPos;
  varying float vCurv;
  varying float vFade;
  varying vec4 vLobe;
  ${WAVE_GLSL}
  void main() {
    if (uOpacity < 0.004) discard;
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float ndv = clamp(dot(n, v), 0.0, 1.0);
    // The rim dies away in its last few pixels, so the outline is soft instead of stepped.
    float rim = pow(1.0 - ndv, 3.4) * smoothstep(0.02, 0.3, ndv);
    float moon = max(dot(n, vec3(-0.42, 0.76, 0.5)), 0.0);
    float crest = smoothstep(0.42, 0.95, vCurv);
    float fold = 1.0 - smoothstep(0.06, 0.52, vCurv);

    float edge = smoothstep(0.0, 0.22, ndv);
    float lit = (0.006 + moon * moon * moon * 0.082 + crest * 0.01) * (1.0 - fold * 0.75) * edge;
    vec3 col = vec3(0.0015, 0.002, 0.006) + vec3(0.36, 0.46, 0.96) * lit + vec3(0.4, 0.54, 1.0) * rim * 0.3;

    // The nearest project's color, strongest on the crowns of the folds.
    float near = clamp(vLobe.w * 0.55, 0.0, 1.0);
    col = mix(col, vLobe.rgb * (lit * 1.1 + rim * 0.34 + 0.002), near * 0.5);

    // A slow band of light, front to back, about every 20 seconds.
    float along = mix(1.35, -1.35, fract(uTime * 0.05));
    float band = (vPos.z + vPos.y * 0.35 - along) / 0.2;
    col += vec3(0.4, 0.52, 1.0) * exp(-band * band) * uMotion * (0.004 + crest * 0.02 + rim * 0.12) * edge;

    col += waveLight(vPos) * (0.16 + crest * 0.3 + rim * 0.9) * (1.0 - fold * 0.5) * edge;
    gl_FragColor = vec4(col * vFade, uOpacity);
  }
`;

const NODE_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aBoost;
  attribute float aScale;
  attribute vec3 aMorphDelta;
  uniform float uMorph;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vBoost;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vBoost = aBoost;
    vec4 localWorld = instanceMatrix * vec4(position * aScale, 1.0);
    localWorld.xyz += aMorphDelta * smoothstep(0.0, 1.0, uMorph);
    vec4 mv = modelViewMatrix * localWorld;
    mat3 instN = mat3(instanceMatrix);
    vNormal = normalize(normalMatrix * instN * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const NODE_FRAG = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vBoost;
  void main() {
    if (vAlpha < 0.01) discard;
    vec3 n = normalize(vNormal);
    float ndv = max(dot(n, normalize(vView)), 0.0);
    float rim = pow(1.0 - ndv, 2.0);
    float heart = pow(ndv, 6.0);
    float moon = pow(max(dot(n, vec3(-0.42, 0.76, 0.5)), 0.0), 5.0);
    // Lit from inside: the color stays in the body, white only at the heart and where the moon hits.
    // A dot of a few pixels has no room for that: there it is simply its color, bright enough to see.
    float tiny = smoothstep(0.03, 0.14, fwidth(ndv));
    float body = mix(0.13 + ndv * 0.3 + rim * ndv * 0.4 + pow(1.0 - ndv, 3.5) * 1.15, 0.42 + ndv * 0.42 + rim * 0.5, tiny);
    vec3 col = vColor * body;
    col = mix(col, mix(vColor, vec3(1.0), 0.6), heart * mix(0.3, 0.45, tiny) + moon * 0.36);
    col *= (1.0 + vBoost * 0.45);
    col = min(col, vec3(1.3));
    gl_FragColor = vec4(col, vAlpha);
  }
`;

// The earned cortex: every changed or saved file as one dot on the brain's surface, all in one draw.
// A dot is smaller and dimmer than a project or a chat, grows a little with its edits, glows more the
// more recent it is, pulses gently for 15 minutes after a change (not with reduced motion), and
// fades back when the camera is far.
const CORTEX_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute vec3 aMorphDelta;
  attribute float aSize;
  attribute float aRecency;
  attribute float aAlpha;
  attribute float aBoost;
  attribute float aSeed;
  uniform float uMorph;
  uniform float uScale;
  uniform float uTime;
  uniform float uMotion;
  uniform float uNear;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlow;
  void main() {
    vec3 p = position + aMorphDelta * smoothstep(0.0, 1.0, uMorph);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float pulse = aRecency > 0.8 ? uMotion * (0.5 + 0.5 * sin(uTime * 2.6 + aSeed * 6.2831)) : 0.0;
    vColor = aColor;
    vAlpha = aAlpha * mix(0.7, 1.0, uNear) * (0.6 + aRecency * 0.4);
    vGlow = aBoost + aRecency * 0.35 + pulse * 0.45;
    float size = aSize * (1.0 + pulse * 0.35) * uScale / max(-mv.z, 0.35);
    gl_PointSize = aAlpha < 0.01 ? 0.0 : clamp(size, 2.0, 10.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const CORTEX_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlow;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5 || vAlpha < 0.01) discard;
    float core = smoothstep(0.5, 0.12, d);
    vec3 col = mix(vColor, vec3(1.0), 0.18 + vGlow * 0.22) * (0.8 + vGlow * 0.5);
    // Never brighter than a chat's orb: files stay the quiet layer.
    col = min(col, vec3(1.15));
    gl_FragColor = vec4(col, vAlpha * core);
  }
`;

/** How bright the brain's own dust is: a faint shell, so the files (the earned cortex) read first. */
const GHOST_OPACITY = 0.2;
/** Closer than this (camera to target), file dots can be picked; further out they are left alone. */
const FILE_PICK_DIST = 2.15;

const EDGE_VERT = /* glsl */ `
  attribute vec3 aClusterPos;
  attribute float aU;
  attribute float aSeed;
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aPulse;
  uniform float uMorph;
  varying float vU;
  varying float vSeed;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vPulse;
  void main() {
    vU = aU;
    vSeed = aSeed;
    vColor = aColor;
    vAlpha = aAlpha;
    vPulse = aPulse;
    vec3 p = mix(position, aClusterPos, smoothstep(0.0, 1.0, uMorph));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const EDGE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uMotion;
  uniform float uSurge;
  varying float vU;
  varying float vSeed;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vPulse;
  void main() {
    if (vAlpha < 0.004) discard;
    float ends = smoothstep(0.0, 0.055, vU) * smoothstep(1.0, 0.945, vU);
    float pAmp = max(vPulse, uSurge * 0.95);
    float pulse = 0.0;
    if (pAmp > 0.02) {
      float speed = pAmp > 0.9 ? 0.58 : 0.22;
      float p = fract(vU - uTime * speed - vSeed);
      float head = smoothstep(0.0, 0.025, p) * smoothstep(0.14, 0.025, p);
      float trail = smoothstep(0.28, 0.03, p) * 0.35;
      pulse = (head + trail) * pAmp;
    }
    // A thought now and then: every link gets a turn about every 7 seconds, and few take it.
    if (vPulse < 0.35 && vAlpha > 0.05 && uMotion > 0.5) {
      float beat = uTime * 0.14 + vSeed * 9.0;
      float draw = fract(sin((floor(beat) + vSeed * 57.0) * 12.9898) * 43758.5453);
      if (draw > 0.88) {
        float behind = fract(beat) * 1.35 - vU;
        pulse += (smoothstep(0.0, 0.02, behind) * smoothstep(0.24, 0.0, behind)) * 0.75;
      }
    }
    vec3 col = mix(vColor, vec3(0.95, 0.98, 1.0), clamp(pulse * 0.65, 0.0, 0.85));
    col *= (0.95 + pulse * 0.88);
    col = min(col, vec3(1.48));
    float alpha = clamp(vAlpha + pulse * 0.56, 0.0, 0.92) * ends;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

// ---------- instanced pool helper ----------

interface NodePool {
  mesh: THREE.InstancedMesh;
  mat: THREE.ShaderMaterial;
  colorAttr: THREE.InstancedBufferAttribute;
  alphaAttr: THREE.InstancedBufferAttribute;
  boostAttr: THREE.InstancedBufferAttribute;
  scaleAttr: THREE.InstancedBufferAttribute;
  morphDeltaAttr: THREE.InstancedBufferAttribute;
  slots: number[];
}

function makePool(
  geo: THREE.BufferGeometry,
  capacity: number,
  morphUniform: { value: number },
  additive = false,
): NodePool {
  const cap = Math.max(1, capacity);
  const colors = new Float32Array(cap * 3);
  const alphas = new Float32Array(cap);
  const boosts = new Float32Array(cap);
  const scales = new Float32Array(cap);
  const morphDeltas = new Float32Array(cap * 3);
  const colorAttr = new THREE.InstancedBufferAttribute(colors, 3);
  const alphaAttr = new THREE.InstancedBufferAttribute(alphas, 1);
  const boostAttr = new THREE.InstancedBufferAttribute(boosts, 1);
  const scaleAttr = new THREE.InstancedBufferAttribute(scales, 1);
  const morphDeltaAttr = new THREE.InstancedBufferAttribute(morphDeltas, 3);
  colorAttr.setUsage(THREE.StaticDrawUsage);
  alphaAttr.setUsage(THREE.DynamicDrawUsage);
  boostAttr.setUsage(THREE.DynamicDrawUsage);
  scaleAttr.setUsage(THREE.DynamicDrawUsage);
  morphDeltaAttr.setUsage(THREE.StaticDrawUsage);
  geo.setAttribute('aColor', colorAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.setAttribute('aBoost', boostAttr);
  geo.setAttribute('aScale', scaleAttr);
  geo.setAttribute('aMorphDelta', morphDeltaAttr);

  const mat = new THREE.ShaderMaterial({
    vertexShader: NODE_VERT,
    fragmentShader: NODE_FRAG,
    uniforms: {
      uMorph: morphUniform,
    },
    transparent: true,
    depthWrite: !additive,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, cap);
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return { mesh, mat, colorAttr, alphaAttr, boostAttr, scaleAttr, morphDeltaAttr, slots: [] };
}

/** A link's color at each end: it runs from one thing's color into the other's. */
function edgeTints(kind: GraphEdgeKind, a: GraphNode, b: GraphNode, cross: boolean): [THREE.Color, THREE.Color] {
  const special = EDGE_COLORS[kind];
  if (special) {
    const c = new THREE.Color(special);
    return [c, c];
  }
  const quiet = new THREE.Color('#8d95b8');
  const end = (n: GraphNode): THREE.Color => {
    if (n.type === 'tag') return new THREE.Color('#ff6ec7');
    if (n.type === 'memory') return new THREE.Color('#ffd166');
    if (n.type === 'folder') return new THREE.Color(n.color ?? '#9a9a9a');
    if (n.type === 'chat' || n.type === 'project') return new THREE.Color(lobeColorOf(n)).lerp(quiet, cross ? 0.35 : 0);
    return cross ? quiet : new THREE.Color(lobeColorOf(n));
  };
  return [end(a), end(b)];
}

function nodeVisualColor(n: GraphNode): THREE.Color {
  if (n.type === 'chat') return new THREE.Color(MODEL_COLORS[n.provider ?? ''] ?? TYPE_COLORS.chat);
  if (n.type === 'project') return new THREE.Color(lobeColorOf(n));
  if (n.type === 'folder') return new THREE.Color(n.color ?? TYPE_COLORS.folder);
  if (n.type === 'memory') return new THREE.Color('#ffd166');
  if (n.type === 'tag') return new THREE.Color('#ff6ec7');
  if (n.type === 'doc') return new THREE.Color('#5ff0dc').lerp(new THREE.Color(lobeColorOf(n)), 0.25);
  if (n.type === 'file') return new THREE.Color('#90b4d8').lerp(new THREE.Color(lobeColorOf(n)), 0.35);
  if (n.kind === 'research' || n.kind === 'claude-ai') return new THREE.Color('#f0be78');
  return new THREE.Color(colorOf(n)).lerp(new THREE.Color('#e6e6e6'), 0.35);
}

// ---------- main engine ----------

interface EdgeMeta {
  edge: BrainEdge3D;
  startVert: number;
  vertCount: number;
}

interface LobeLight {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  heat: number;
}

/** Bakes spatial project-lobe illumination into a geometry's `aLobe` attribute on CPU (runs only on change). */
function bakeLobeAttribute(geo: THREE.BufferGeometry, lobes: LobeLight[]): void {
  const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
  const lobeAttr = geo.attributes.aLobe as THREE.BufferAttribute | undefined;
  if (!pos || !lobeAttr) return;
  const pArr = pos.array as Float32Array;
  const lArr = lobeAttr.array as Float32Array;
  const nv = pos.count;
  const nLobes = lobes.length;

  if (nLobes === 0) {
    lArr.fill(0);
    lobeAttr.needsUpdate = true;
    return;
  }

  for (let i = 0; i < nv; i++) {
    const px = pArr[i * 3]!;
    const py = pArr[i * 3 + 1]!;
    const pz = pArr[i * 3 + 2]!;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sw = 0;
    let sc = 0;
    for (let k = 0; k < nLobes; k++) {
      const L = lobes[k]!;
      const dx = px - L.x;
      const dy = py - L.y;
      const dz = pz - L.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      // Beyond 2 units a lobe adds nothing, so exp() is skipped there.
      if (d2 > 4) continue;
      // The hue comes from the nearest lobes (a sharp weight), so colors don't blur into grey;
      // how strongly it shows falls off gently, so the whole cortex takes its regions' colors.
      const cw = Math.exp(-d2 * 7) * L.heat;
      sr += L.r * cw;
      sg += L.g * cw;
      sb += L.b * cw;
      sc += cw;
      sw += Math.exp(-d2 * 1.5) * L.heat;
    }
    const o = i * 4;
    if (sw > 0.001 && sc > 1e-6) {
      const inv = 1 / sc;
      lArr[o] = sr * inv;
      lArr[o + 1] = sg * inv;
      lArr[o + 2] = sb * inv;
      lArr[o + 3] = sw;
    } else {
      lArr[o] = 0;
      lArr[o + 1] = 0;
      lArr[o + 2] = 0;
      lArr[o + 3] = 0;
    }
  }
  lobeAttr.needsUpdate = true;
}

export class NeuralCore {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly composer: EffectComposer;
  private readonly composerRT: THREE.WebGLRenderTarget;
  private readonly bloom: UnrealBloomPass;

  private readonly brainGroup = new THREE.Group();
  private readonly haloGroup = new THREE.Group();
  private cortexCloudPoints: THREE.Points | null = null;
  private spaceDustPoints: THREE.Points | null = null;
  /** The lit cortex, and the same shape drawn first into the depth buffer alone, so only the nearest folds show. */
  private surfaceMesh: THREE.Mesh | null = null;
  private surfaceDepth: THREE.Mesh | null = null;
  /** A very faint glow behind the brain, so it doesn't float in flat black. */
  private readonly aura: THREE.Mesh;
  private readonly auraMat: THREE.ShaderMaterial;

  private readonly cloudMat: THREE.ShaderMaterial;
  private readonly spaceMat: THREE.ShaderMaterial;
  private readonly surfaceMat: THREE.ShaderMaterial;
  private readonly surfaceDepthMat: THREE.ShaderMaterial;
  /** Light crossing the brain: where each ring began and its age (1: none), and its color. */
  private readonly waveUniform = { value: Array.from({ length: WAVES }, () => new THREE.Vector4(0, 0, 0, 1)) };
  private readonly waveColUniform = { value: Array.from({ length: WAVES }, () => new THREE.Color(0, 0, 0)) };
  private readonly waveTimes = Array.from({ length: WAVES }, () => ({ t0: -Infinity, dur: 1 }));
  private wavesUntil = 0;
  /** The next working chat to send a ring out, and when. */
  private nextWaveMs = 0;
  private waveTurn = 0;
  /** Room taken by a panel over the right edge, in pixels: the picture centres in what is left. */
  private inset = 0;
  private insetGoal = 0;
  /** Showing everything, as "Fit to window" leaves it, until I move or pick something. */
  private atHome = true;
  private readonly morphUniform = { value: 0 };
  private morphT = 0;
  private morphAnim: { from: number; to: number; t0: number; dur: number } | null = null;
  private clusterHalos: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; regionKey: string }[] = [];
  private projectEarliest = new Map<number, number>();

  private readonly nodeGroup = new THREE.Group();
  private readonly edgeGroup = new THREE.Group();
  private readonly fxGroup = new THREE.Group();

  private pools = new Map<string, NodePool>();
  /** The earned cortex: the file dots, one Points draw, and which layout node each dot is. */
  private cortex: {
    points: THREE.Points;
    mat: THREE.ShaderMaterial;
    alphaAttr: THREE.BufferAttribute;
    boostAttr: THREE.BufferAttribute;
    sizeAttr: THREE.BufferAttribute;
    recencyAttr: THREE.BufferAttribute;
    baseSize: Float32Array;
    slots: number[];
  } | null = null;
  /** 0 far out, 1 close in: file dots brighten and can be picked as the camera nears. */
  private readonly nearUniform = { value: 0 };
  /** Cached per-node lobe RGB + reusable per-state scratch buffers (zero allocations on hover). */
  private lobeColorRGB = new Float32Array(0);
  private nodeAlphas = new Float32Array(0);
  private nodeBoosts = new Float32Array(0);
  private nodeScaleMults = new Float32Array(0);

  private edgeLine: THREE.LineSegments | null = null;
  private edgeMat: THREE.ShaderMaterial | null = null;
  private edgeAlphaAttr: THREE.BufferAttribute | null = null;
  private edgePulseAttr: THREE.BufferAttribute | null = null;
  private edgeMetas: EdgeMeta[] = [];

  private readonly reticle: THREE.Group;
  private readonly reticleInner: THREE.Mesh;
  private readonly reticleOuter: THREE.Mesh;
  private liveRings: { mesh: THREE.Mesh; nodeIdx: number; waiting: boolean; phase: number }[] = [];
  private clickWaves: { mesh: THREE.Mesh; t0: number; dur: number; baseR: number; still?: boolean; peak?: number }[] =
    [];
  /** When each node last lit for a chat's read or change, so a burst of reads is one light. */
  private touchedAt = new Map<number, number>();
  private lastLiveSig = '';
  private lastLobeSig = '';

  private brainHull: BrainHull | null = null;
  private layout: BrainLayout3D | null = null;
  private nodeVisible: boolean[] = [];
  private visual: CoreVisualState = {
    hiddenTypes: new Set(),
    hiddenProjects: new Set(),
    lens: 'network',
    topology: 'brain',
    selectedId: null,
    focusedId: null,
    hoveredId: null,
    hoveredRegionKey: null,
    timelineCutoff: null,
    litIds: null,
    matchIds: null,
    activeBridgeNodes: null,
    busyChats: new Set(),
    waitingChats: new Set(),
  };

  private surgeUntil = 0;
  private raf = 0;
  private readonly startTimeMs = performance.now();
  private lastRenderMs = 0;
  private lastActiveMs = performance.now();
  private dirtyRender = true;
  private focused = typeof document !== 'undefined' ? document.hasFocus() : true;
  private inView = true;
  private fly: {
    from: THREE.Vector3;
    to: THREE.Vector3;
    tFrom: THREE.Vector3;
    tTo: THREE.Vector3;
    t0: number;
    dur: number;
  } | null = null;

  private readonly resizeObs: ResizeObserver;
  private readonly intersectionObs: IntersectionObserver | null;
  private disposed = false;
  private down: { x: number; y: number } | null = null;
  private lastHoverId: string | null = null;
  private pendingPointer: { localX: number; localY: number } | null = null;
  private hoverDirty = false;
  private rectLeft = 0;
  private rectTop = 0;
  private lastCursor: 'grab' | 'pointer' = 'grab';
  private lastCamX = Number.NaN;
  private lastCamY = Number.NaN;
  private lastCamZ = Number.NaN;
  private lastTgtX = Number.NaN;
  private lastTgtY = Number.NaN;
  private lastTgtZ = Number.NaN;
  private forceHudSync = true;

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpScale = new THREE.Vector3();
  private pickPartition: PickPartition = { nonFileIndices: [], fileClusters: [] };

  width = 1;
  height = 1;

  constructor(
    private readonly host: HTMLElement,
    private readonly opts: CoreCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    // Capped at 1.5x DPR: razor-sharp on HiDPI displays while saving ~44% GPU fill-rate vs 2.0x.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setClearColor(BG_LINEAR, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    // Checking each shader's compile log stalls the first draw by 70 to 90 ms. The built app (served
    // from app:) skips it; the dev server (http:) keeps it, so a broken shader still says why.
    this.renderer.debug.checkShaderErrors = location.protocol !== 'app:';
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 'core-canvas';

    this.scene.fog = new THREE.FogExp2(BG_LINEAR, 0.042);

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.02, 40);
    this.camera.position.copy(DEFAULT_CAM_POS);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.enablePan = true;
    this.controls.panSpeed = 0.6;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.9;
    this.controls.minDistance = 0.42;
    this.controls.maxDistance = 11;
    this.controls.autoRotate = opts.motion;
    this.controls.autoRotateSpeed = 0.24;
    this.controls.target.copy(DEFAULT_TARGET);

    // Explicit non-MSAA HalfFloat render target + reduced-res Bloom pass (~5x less GPU fill-rate & VRAM).
    this.composerRT = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 0,
      stencilBuffer: false,
    });
    this.composer = new EffectComposer(this.renderer, this.composerRT);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // Controlled luminous bloom: highlights glowing cores & active pulses without washing out into white glare.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.3, 0.45, 0.5);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 3.15 },
        uOpacity: { value: 0.72 },
        uMorph: this.morphUniform,
        uLobeMix: { value: 0.92 },
        uWaves: this.waveUniform,
        uWaveCol: this.waveColUniform,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.spaceMat = new THREE.ShaderMaterial({
      vertexShader: SPACE_VERT,
      fragmentShader: SPACE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 5.5 },
        uOpacity: { value: 0.28 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const surface = {
      vertexShader: SURFACE_VERT,
      fragmentShader: SURFACE_FRAG,
      uniforms: {
        uOpacity: { value: 0 },
        uTime: { value: 0 },
        uMotion: { value: opts.motion ? 1 : 0 },
        uWaves: this.waveUniform,
        uWaveCol: this.waveColUniform,
      },
      side: THREE.FrontSide,
      transparent: true,
    };
    this.surfaceMat = new THREE.ShaderMaterial({
      ...surface,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    // The same shaders, so both draws put every point at exactly the same depth.
    this.surfaceDepthMat = new THREE.ShaderMaterial({ ...surface, colorWrite: false, depthWrite: true });

    this.auraMat = new THREE.ShaderMaterial({
      vertexShader: HALO_VERT,
      fragmentShader: HALO_FRAG,
      uniforms: { uColor: { value: new THREE.Color(0.1, 0.13, 0.42) }, uOpacity: { value: 0 } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    this.aura = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 4.4), this.auraMat);
    this.aura.position.copy(DEFAULT_TARGET);
    this.aura.renderOrder = -30;
    this.brainGroup.add(this.aura);

    this.reticle = new THREE.Group();
    this.reticle.visible = false;
    const retMat = (o: number) =>
      new THREE.MeshBasicMaterial({
        color: 0xe6e6e6,
        transparent: true,
        opacity: o,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
    this.reticleInner = new THREE.Mesh(new THREE.RingGeometry(1.56, 1.62, 48, 1, 0, Math.PI * 1.25), retMat(0.78));
    this.reticleOuter = new THREE.Mesh(new THREE.RingGeometry(1.94, 1.98, 48, 1, 0, Math.PI * 0.85), retMat(0.38));
    this.reticle.add(this.reticleInner, this.reticleOuter);
    this.fxGroup.add(this.reticle);

    this.scene.add(this.brainGroup, this.haloGroup, this.edgeGroup, this.nodeGroup, this.fxGroup);

    void loadBrainMeshes()
      .then((meshes) => {
        if (this.disposed) {
          meshes.surface.dispose();
          meshes.cortexCloud.dispose();
          meshes.spaceDust.dispose();
          return;
        }
        this.cortexCloudPoints = new THREE.Points(meshes.cortexCloud, this.cloudMat);
        this.cortexCloudPoints.frustumCulled = false;
        this.spaceDustPoints = new THREE.Points(meshes.spaceDust, this.spaceMat);
        this.spaceDustPoints.frustumCulled = false;
        this.surfaceDepth = new THREE.Mesh(meshes.surface, this.surfaceDepthMat);
        this.surfaceDepth.renderOrder = -20;
        this.surfaceMesh = new THREE.Mesh(meshes.surface, this.surfaceMat);
        this.surfaceMesh.renderOrder = -19;
        // The depth was only for the surface itself: cleared, or it would hide the nodes inside.
        this.surfaceMesh.onAfterRender = (renderer) => {
          renderer.state.buffers.depth.setMask(true);
          renderer.clearDepth();
        };
        this.brainGroup.add(this.surfaceDepth, this.surfaceMesh, this.spaceDustPoints, this.cortexCloudPoints);
        this.brainHull = meshes.hull;
        if (this.layout) {
          this.layout.setHull(meshes.hull);
          this.lastLiveSig = '';
          this.rebuildNodes();
          this.rebuildEdges();
          this.rebuildClusterHalos();
          this.applyVisualState();
          // The shape moved every node: one picked before it came is flown to again, where it is now.
          if (this.visual.selectedId) this.flyToNode(this.visual.selectedId);
        }
        this.lastLobeSig = '';
        this.syncLobeField();
        this.forceHudSync = true;
        this.requestRender();
      })
      .catch(() => undefined);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(host);
    this.intersectionObs =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            this.inView = entries.some((e) => e.isIntersecting);
            if (this.inView) this.dirtyRender = true;
            this.updateLoop();
          })
        : null;
    this.intersectionObs?.observe(host);
    this.resize();

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerenter', this.onEnter, { passive: true });
    el.addEventListener('pointermove', this.onMove, { passive: true });
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('wheel', this.onWheel, { passive: true });
    el.addEventListener('dblclick', this.onDouble);
    window.addEventListener('focus', this.onWinFocus);
    window.addEventListener('blur', this.onWinBlur);
    document.addEventListener('visibilitychange', this.onVisChange);
    this.controls.addEventListener('start', () => {
      this.fly = null;
      this.atHome = false;
      this.markActive();
    });
    this.updateLoop();
  }

  /** Colors the cortex and its dust by the projects living there. */
  private syncLobeField(): void {
    const L = this.layout;
    if (!L) return;

    const lobes: LobeLight[] = [];
    const spotlight =
      this.visual.activeBridgeNodes ??
      (this.visual.focusedId || this.visual.selectedId ? this.visual.litIds : null) ??
      this.visual.matchIds;
    const hoveredRegion = this.visual.hoveredRegionKey;
    const sigParts: string[] = [hoveredRegion ?? ''];

    for (let i = 0; i < L.nodes.length; i++) {
      const n = L.nodes[i]!;
      if (n.node.type !== 'project' || !this.nodeVisible[i]) continue;
      let busyProject = false;
      if (n.node.project !== undefined && this.visual.busyChats.size > 0) {
        for (const m of L.nodes) {
          if (
            m.node.project === n.node.project &&
            m.node.chatId !== undefined &&
            this.visual.busyChats.has(m.node.chatId)
          ) {
            busyProject = true;
            break;
          }
        }
      }
      const isSelected = n.id === this.visual.selectedId || n.id === this.visual.focusedId;
      const isHoveredReg = hoveredRegion !== null && n.regionKey === hoveredRegion;
      const inSpot = !spotlight || spotlight.has(n.id);
      const heat = busyProject
        ? 2.0
        : isHoveredReg
          ? 2.15
          : isSelected
            ? 1.85
            : hoveredRegion !== null
              ? 0.36
              : inSpot
                ? 1.15
                : 0.22;
      const r = this.lobeColorRGB[i * 3] ?? 0.3;
      const g = this.lobeColorRGB[i * 3 + 1] ?? 0.7;
      const b = this.lobeColorRGB[i * 3 + 2] ?? 1.0;
      lobes.push({ x: n.x, y: n.y, z: n.z, r, g, b, heat });
      sigParts.push(`${n.id}:${heat}`);
    }

    // Add gentle warm glow for cerebellum Memory & temporal Shared notes regions when present.
    for (const reg of L.regions) {
      if (reg.key !== 'memory' && reg.key !== 'shared') continue;
      const isHoveredReg = hoveredRegion === reg.key;
      const col = reg.key === 'memory' ? new THREE.Color('#ffd166') : new THREE.Color('#9a96f0');
      const heat = isHoveredReg ? 1.9 : hoveredRegion !== null ? 0.3 : 0.72;
      lobes.push({ x: reg.hub.x, y: reg.hub.y, z: reg.hub.z, r: col.r, g: col.g, b: col.b, heat });
      sigParts.push(`${reg.key}:${heat}`);
    }

    const sig = sigParts.join('|');
    if (sig === this.lastLobeSig) return;
    this.lastLobeSig = sig;

    if (this.cortexCloudPoints) bakeLobeAttribute(this.cortexCloudPoints.geometry, lobes);
    if (this.surfaceMesh) bakeLobeAttribute(this.surfaceMesh.geometry, lobes);
  }

  // ---------- graph data & GPU construction ----------

  setGraph(graph: KnowledgeGraph): void {
    this.touchedAt.clear();
    this.projectEarliest = earliestProjectTimes(graph.nodes);
    if (!this.layout) {
      this.layout = new BrainLayout3D(graph, undefined, this.brainHull);
      this.layout.settle(220);
    } else {
      this.layout.set(graph);
      if (this.brainHull) this.layout.setHull(this.brainHull);
      else this.layout.settle(140);
    }
    this.lastLobeSig = '';
    this.lastLiveSig = '';
    this.rebuildNodes();
    this.rebuildEdges();
    this.rebuildClusterHalos();
    this.applyVisualState();
    this.forceHudSync = true;
    this.requestRender();
  }

  getLayout(): BrainLayout3D | null {
    return this.layout;
  }

  setVisualState(next: CoreVisualState): void {
    const prev = this.visual;
    const topologyChanged = prev.topology !== next.topology;
    this.visual = next;
    if (topologyChanged) {
      const targetMorph = next.topology === 'constellation' ? 1 : 0;
      if (!this.opts.motion) {
        this.morphT = targetMorph;
        this.morphUniform.value = targetMorph;
        this.morphAnim = null;
      } else {
        this.morphAnim = {
          from: this.morphT,
          to: targetMorph,
          t0: performance.now(),
          dur: 820,
        };
      }
      if (!next.selectedId && !next.focusedId) {
        this.goHome(840);
      }
      this.markActive();
    }
    this.applyVisualState();
    this.forceHudSync = true;
    this.requestRender();
  }

  /** Interpolated world position of a node for the current Brain <-> Constellation morph factor. */
  private nodeWorldPos(n: BrainNode3D, out: THREE.Vector3): THREE.Vector3 {
    const m = this.morphT;
    const sm = m * m * (3 - 2 * m);
    return out.set(n.x + (n.ux - n.x) * sm, n.y + (n.uy - n.y) * sm, n.z + (n.uz - n.z) * sm);
  }

  /** How many file dots the earned cortex draws. */
  cortexCount(): number {
    return this.cortex?.slots.length ?? 0;
  }

  /** How far the camera is from what it looks at. */
  private camDistance(): number {
    return this.camera.position.distanceTo(this.controls.target);
  }

  /** Close enough in for file dots to be picked. */
  filesNear(): boolean {
    return this.camDistance() < FILE_PICK_DIST;
  }

  /** The project picked or focused, whose file dots brighten and can be picked at any zoom. */
  private focusProject(): number | null {
    const L = this.layout;
    for (const id of [this.visual.focusedId, this.visual.selectedId]) {
      if (!id || !L) continue;
      const idx = L.index.get(id);
      const node = idx === undefined ? undefined : L.nodes[idx]!.node;
      if (node?.type === 'project' && node.project !== undefined) return node.project;
    }
    return null;
  }

  setAutoRotate(on: boolean): void {
    this.controls.autoRotate = on && this.opts.motion;
    this.requestRender();
  }

  pulse(): void {
    this.surgeUntil = performance.now() + 2000;
    this.markActive();
  }

  /** Plays a quiet selection ring on a node and glides the camera toward it. */
  triggerNodeClick(id: string): void {
    const L = this.layout;
    if (!L) return;
    const idx = L.index.get(id);
    if (idx === undefined) return;
    const n = L.nodes[idx]!;
    const pos = this.nodeWorldPos(n, new THREE.Vector3());
    const col = new THREE.Color(n.node.type === 'project' ? lobeColorOf(n.node) : colorOf(n.node));
    if (this.opts.motion) {
      const now = performance.now();
      const geo = new THREE.RingGeometry(0.86, 1.0, 32);
      const mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.scale.setScalar(n.r * 1.15);
      this.fxGroup.add(mesh);
      this.clickWaves.push({ mesh, t0: now, dur: 520, baseR: Math.max(n.r, 0.012) });
      this.markActive();
    }
    this.flyToNode(id, false);
  }

  /**
   * Lights the first of these nodes the Brain shows, in a model's color: a chat read it or changed
   * it. A change lights twice. With reduced motion the light fades in place instead of spreading.
   * Returns the node it lit, or null.
   */
  touchNode(ids: string[], color: string, kind: 'read' | 'write'): string | null {
    const L = this.layout;
    if (!L) return null;
    let idx: number | undefined;
    let id: string | null = null;
    for (const c of ids) {
      const i = L.index.get(c);
      if (i !== undefined && this.nodeVisible[i]) {
        idx = i;
        id = c;
        break;
      }
    }
    if (idx === undefined) return null;
    const now = performance.now();
    if (now - (this.touchedAt.get(idx) ?? -Infinity) < 700) return id;
    this.touchedAt.set(idx, now);
    const n = L.nodes[idx]!;
    const pos = this.nodeWorldPos(n, new THREE.Vector3());
    const rings = kind === 'write' ? 2 : 1;
    this.sendWave(pos, color, kind === 'write' ? 1 : 0.6, kind === 'write' ? 2600 : 2000);
    for (let k = 0; k < rings; k++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(new THREE.RingGeometry(0.955, 1.0, 64), mat);
      mesh.position.copy(pos);
      mesh.visible = false;
      this.fxGroup.add(mesh);
      this.clickWaves.push({
        mesh,
        t0: now + k * 260,
        dur: this.opts.motion ? 1300 : 1600,
        baseR: Math.max(n.r * 2, 0.06),
        still: !this.opts.motion,
        peak: 0.8,
      });
    }
    this.markActive();
    return id;
  }

  flyToNode(id: string, close = false): void {
    const L = this.layout;
    if (!L) return;
    const idx = L.index.get(id);
    if (idx === undefined) return;
    const n = L.nodes[idx]!;
    const target = this.nodeWorldPos(n, new THREE.Vector3());
    const isConst = this.visual.topology === 'constellation';
    const dist = close
      ? n.node.type === 'project'
        ? isConst
          ? 1.2
          : 1.02
        : 0.72
      : n.node.type === 'project'
        ? isConst
          ? 1.72
          : 1.5
        : 1.12;
    const curDir = this.camera.position.clone().sub(this.controls.target).normalize();
    const outDir =
      target.lengthSq() > 0.015
        ? target
            .clone()
            .setY(target.y + 0.24)
            .normalize()
        : new THREE.Vector3(0.82, 0.2, 0.52).normalize();
    const dir = curDir.lerp(outDir, 0.52).normalize();
    this.startFly(target, target.clone().add(dir.multiplyScalar(dist)), close ? 820 : 680);
  }

  flyToRegion(regionKey: string): void {
    const L = this.layout;
    if (!L) return;
    const reg = L.regions.find((r) => r.key === regionKey);
    if (!reg) return;
    const m = this.morphT;
    const sm = m * m * (3 - 2 * m);
    const target = new THREE.Vector3(
      reg.hub.x + (reg.clusterCenter.x - reg.hub.x) * sm,
      reg.hub.y + (reg.clusterCenter.y - reg.hub.y) * sm,
      reg.hub.z + (reg.clusterCenter.z - reg.hub.z) * sm,
    );
    const curDir = this.camera.position.clone().sub(this.controls.target).normalize();
    const outDir =
      target.lengthSq() > 0.015
        ? target
            .clone()
            .setY(target.y + 0.28)
            .normalize()
        : new THREE.Vector3(0.65, 0.25, 0.72).normalize();
    const dir = curDir.lerp(outDir, 0.5).normalize();
    const dist = this.visual.topology === 'constellation' ? 1.55 : 1.45;
    this.startFly(target, target.clone().add(dir.multiplyScalar(dist)), 720);
  }

  reset(): void {
    this.goHome(780);
  }

  /** The view that shows everything: the whole brain, or every cluster, whatever the window's shape. */
  private homePose(): { target: THREE.Vector3; pos: THREE.Vector3 } {
    const aspect = this.width / Math.max(1, this.height);
    if (this.visual.topology !== 'constellation') {
      const dir = DEFAULT_CAM_POS.clone().sub(DEFAULT_TARGET);
      return {
        target: DEFAULT_TARGET.clone(),
        pos: dir.multiplyScalar(Math.min(2.6, Math.max(1, 1.12 / aspect))).add(DEFAULT_TARGET),
      };
    }
    const regions = this.layout?.regions ?? [];
    const target = CONSTELLATION_TARGET.clone();
    if (regions.length) {
      const box = new THREE.Box3();
      for (const r of regions)
        box.expandByPoint(this.tmpVec.set(r.clusterCenter.x, r.clusterCenter.y, r.clusterCenter.z));
      box.getCenter(target);
    }
    const back = CONSTELLATION_CAM_POS.clone().normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
    const up = back.clone().cross(right);
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * aspect;
    let dist = 2.6;
    for (const r of regions) {
      this.tmpVec.set(r.clusterCenter.x, r.clusterCenter.y, r.clusterCenter.z).sub(target);
      const near = this.tmpVec.dot(back);
      const pad = r.clusterRadius * 0.9;
      dist = Math.max(
        dist,
        near + (Math.abs(this.tmpVec.dot(right)) + pad) / tanH,
        near + (Math.abs(this.tmpVec.dot(up)) + pad) / tanV,
      );
    }
    return { target, pos: back.multiplyScalar(Math.min(dist, this.controls.maxDistance)).add(target) };
  }

  private goHome(dur: number): void {
    const { target, pos } = this.homePose();
    this.startFly(target, pos, dur);
    this.atHome = true;
  }

  regionOf(id: string): string {
    const L = this.layout;
    if (!L) return '';
    const idx = L.index.get(id);
    return idx !== undefined ? L.nodes[idx]!.region : '';
  }

  screenOf(id: string): ScreenProjection | null {
    const L = this.layout;
    if (!L) return null;
    const idx = L.index.get(id);
    if (idx === undefined || !this.nodeVisible[idx]) return null;
    return this.projectNode(L.nodes[idx]!);
  }

  projectIds(ids: Iterable<string>): ScreenProjection[] {
    const L = this.layout;
    if (!L) return [];
    const out: ScreenProjection[] = [];
    for (const id of ids) {
      const idx = L.index.get(id);
      if (idx === undefined || !this.nodeVisible[idx]) continue;
      const p = this.projectNode(L.nodes[idx]!);
      if (p.visible) out.push(p);
    }
    out.sort((a, b) => a.depth - b.depth);
    return out;
  }

  private projectNode(n: BrainNode3D): ScreenProjection {
    this.nodeWorldPos(n, this.tmpVec).project(this.camera);
    const inFront = this.tmpVec.z >= -1 && this.tmpVec.z <= 1;
    const x = (this.tmpVec.x * 0.5 + 0.5) * this.width;
    const y = (-this.tmpVec.y * 0.5 + 0.5) * this.height;
    const depth = this.camera.position.distanceTo(this.nodeWorldPos(n, this.tmpScale));
    const r = (n.r * this.height) / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * Math.max(depth, 0.05));
    const onScreen = inFront && x >= -80 && x <= this.width + 80 && y >= -40 && y <= this.height + 40;
    return {
      id: n.id,
      label: n.node.label,
      type: n.node.type,
      color: n.node.type === 'project' ? lobeColorOf(n.node) : colorOf(n.node),
      x,
      y,
      depth: this.tmpVec.z,
      r,
      visible: onScreen,
    };
  }

  private startFly(target: THREE.Vector3, camPos: THREE.Vector3, dur = 750): void {
    this.atHome = false;
    if (!this.opts.motion) {
      this.camera.position.copy(camPos);
      this.controls.target.copy(target);
      this.forceHudSync = true;
      this.requestRender();
      return;
    }
    this.fly = {
      from: this.camera.position.clone(),
      to: camPos,
      tFrom: this.controls.target.clone(),
      tTo: target,
      t0: performance.now(),
      dur,
    };
    this.markActive();
  }

  // ---------- rebuilding GPU buffers ----------

  private disposePools(): void {
    for (const p of this.pools.values()) {
      this.nodeGroup.remove(p.mesh);
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
    }
    this.pools.clear();
    if (this.cortex) {
      this.nodeGroup.remove(this.cortex.points);
      this.cortex.points.geometry.dispose();
      this.cortex.mat.dispose();
      this.cortex = null;
    }
  }

  /** Builds the earned cortex: one dot per file, in its project's color, sized by its edits. */
  private buildCortex(slots: number[], colors: Float32Array): void {
    const L = this.layout;
    if (!L || slots.length === 0) return;
    const n = slots.length;
    const pos = new Float32Array(n * 3);
    const delta = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const seed = new Float32Array(n);
    for (let s = 0; s < n; s++) {
      const idx = slots[s]!;
      const node = L.nodes[idx]!;
      pos[s * 3] = node.x;
      pos[s * 3 + 1] = node.y;
      pos[s * 3 + 2] = node.z;
      delta[s * 3] = node.ux - node.x;
      delta[s * 3 + 1] = node.uy - node.y;
      delta[s * 3 + 2] = node.uz - node.z;
      col[s * 3] = colors[idx * 3]!;
      col[s * 3 + 1] = colors[idx * 3 + 1]!;
      col[s * 3 + 2] = colors[idx * 3 + 2]!;
      size[s] = cortexSizeOf(node.node.size);
      seed[s] = hashStr(node.id);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aMorphDelta', new THREE.BufferAttribute(delta, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const sizeAttr = new THREE.BufferAttribute(new Float32Array(size), 1);
    const alphaAttr = new THREE.BufferAttribute(new Float32Array(n), 1);
    const boostAttr = new THREE.BufferAttribute(new Float32Array(n), 1);
    const recencyAttr = new THREE.BufferAttribute(new Float32Array(n), 1);
    for (const a of [sizeAttr, alphaAttr, boostAttr, recencyAttr]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSize', sizeAttr);
    geo.setAttribute('aAlpha', alphaAttr);
    geo.setAttribute('aBoost', boostAttr);
    geo.setAttribute('aRecency', recencyAttr);
    const mat = new THREE.ShaderMaterial({
      vertexShader: CORTEX_VERT,
      fragmentShader: CORTEX_FRAG,
      uniforms: {
        uMorph: this.morphUniform,
        uScale: { value: 5.2 * this.renderer.getPixelRatio() },
        uTime: { value: 0 },
        uMotion: { value: this.opts.motion ? 1 : 0 },
        uNear: this.nearUniform,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    // Picked on the screen like every node, never by a ray against the dots.
    points.raycast = () => undefined;
    this.cortex = { points, mat, alphaAttr, boostAttr, sizeAttr, recencyAttr, baseSize: size, slots };
    this.nodeGroup.add(points);
  }

  private rebuildNodes(): void {
    this.disposePools();
    const L = this.layout;
    if (!L) return;

    const nv = L.nodes.length;
    const nodeColorRGB = new Float32Array(nv * 3);
    this.lobeColorRGB = new Float32Array(nv * 3);
    this.nodeAlphas = new Float32Array(nv);
    this.nodeBoosts = new Float32Array(nv);
    this.nodeScaleMults = new Float32Array(nv);

    const nodeQuat: THREE.Quaternion[] = [];
    const ringQuat: THREE.Quaternion[] = [];
    const identity = new THREE.Quaternion();
    const euler = new THREE.Euler();

    const buckets: Record<string, number[]> = {
      project: [],
      projectRing: [],
      chat: [],
      chatRing: [],
      doc: [],
      note: [],
      file: [],
      memory: [],
      tag: [],
      folder: [],
    };

    L.nodes.forEach((n, idx) => {
      const nc = nodeVisualColor(n.node);
      const lc = new THREE.Color(lobeColorOf(n.node));
      nodeColorRGB[idx * 3] = nc.r;
      nodeColorRGB[idx * 3 + 1] = nc.g;
      nodeColorRGB[idx * 3 + 2] = nc.b;
      this.lobeColorRGB[idx * 3] = lc.r;
      this.lobeColorRGB[idx * 3 + 1] = lc.g;
      this.lobeColorRGB[idx * 3 + 2] = lc.b;

      const h = hashStr(n.id);
      if (n.node.type === 'file' || n.node.type === 'tag' || n.node.type === 'memory') {
        const r = h * Math.PI * 2;
        euler.set(r * 0.7, r, r * 0.4);
        nodeQuat.push(new THREE.Quaternion().setFromEuler(euler));
      } else {
        nodeQuat.push(identity);
      }
      const tilt = h * Math.PI;
      euler.set(0.65 + (tilt % 0.8), tilt, 0.3);
      ringQuat.push(new THREE.Quaternion().setFromEuler(euler));

      switch (n.node.type) {
        case 'project':
          buckets.project!.push(idx);
          buckets.projectRing!.push(idx);
          break;
        case 'chat':
          buckets.chat!.push(idx);
          buckets.chatRing!.push(idx);
          break;
        case 'doc':
          buckets.doc!.push(idx);
          break;
        case 'note':
          buckets.note!.push(idx);
          break;
        case 'file':
          buckets.file!.push(idx);
          break;
        case 'memory':
          buckets.memory!.push(idx);
          break;
        case 'tag':
          buckets.tag!.push(idx);
          break;
        case 'folder':
          buckets.folder!.push(idx);
          break;
      }
    });

    const addPool = (key: string, geo: THREE.BufferGeometry, slots: number[], additive = false) => {
      if (slots.length === 0) {
        geo.dispose();
        return;
      }
      const pool = makePool(geo, slots.length, this.morphUniform, additive);
      pool.slots = slots;
      pool.mesh.count = slots.length;

      // Bake static base matrices (Brain pos, orientation, radius), colors, and Constellation morph deltas ONCE.
      const isRing = key === 'projectRing' || key === 'chatRing';
      const rgb = isRing ? this.lobeColorRGB : nodeColorRGB;
      const quats = isRing ? ringQuat : nodeQuat;
      const cArr = pool.colorAttr.array as Float32Array;
      const dArr = pool.morphDeltaAttr.array as Float32Array;
      for (let s = 0; s < slots.length; s++) {
        const idx = slots[s]!;
        const n = L.nodes[idx]!;
        this.tmpVec.set(n.x, n.y, n.z);
        this.tmpScale.setScalar(n.r);
        this.tmpMat.compose(this.tmpVec, quats[idx]!, this.tmpScale);
        pool.mesh.setMatrixAt(s, this.tmpMat);
        cArr[s * 3] = rgb[idx * 3]!;
        cArr[s * 3 + 1] = rgb[idx * 3 + 1]!;
        cArr[s * 3 + 2] = rgb[idx * 3 + 2]!;
        dArr[s * 3] = n.ux - n.x;
        dArr[s * 3 + 1] = n.uy - n.y;
        dArr[s * 3 + 2] = n.uz - n.z;
      }
      pool.mesh.instanceMatrix.needsUpdate = true;
      pool.colorAttr.needsUpdate = true;
      pool.morphDeltaAttr.needsUpdate = true;

      this.pools.set(key, pool);
      this.nodeGroup.add(pool.mesh);
    };

    addPool('project', new THREE.IcosahedronGeometry(0.86, 4), buckets.project!);
    addPool('projectRing', new THREE.TorusGeometry(1.42, 0.026, 8, 36), buckets.projectRing!, true);
    addPool('chat', new THREE.SphereGeometry(0.88, 18, 12), buckets.chat!);
    addPool('chatRing', new THREE.TorusGeometry(1.36, 0.04, 6, 24), buckets.chatRing!, true);
    const docGeo = new THREE.OctahedronGeometry(0.92, 0);
    docGeo.scale(0.8, 1.32, 0.8);
    addPool('doc', docGeo, buckets.doc!);
    addPool('note', new THREE.SphereGeometry(0.86, 12, 8), buckets.note!);
    this.buildCortex(buckets.file!, this.lobeColorRGB);
    addPool('memory', new THREE.OctahedronGeometry(1.15, 0), buckets.memory!);
    addPool('tag', new THREE.TetrahedronGeometry(1.18, 0), buckets.tag!);
    addPool('folder', new THREE.TorusGeometry(1.14, 0.085, 6, 24), buckets.folder!, true);

    this.nodeVisible = Array.from({ length: nv }, () => true);
    this.pickPartition = buildPickPartition(L.nodes);
  }

  private disposeClusterHalos(): void {
    for (const h of this.clusterHalos) {
      this.haloGroup.remove(h.mesh);
      h.mesh.geometry.dispose();
      h.mat.dispose();
    }
    this.clusterHalos = [];
  }

  /** Builds soft billboard nebula glow planes centered on each Constellation cluster (strictly radiance-capped). */
  private rebuildClusterHalos(): void {
    this.disposeClusterHalos();
    const L = this.layout;
    if (!L) return;

    for (const reg of L.regions) {
      let col = new THREE.Color('#8094c8');
      if (reg.key === 'memory') col = new THREE.Color('#ffd166');
      else if (reg.key === 'shared') col = new THREE.Color('#9a96f0');
      else {
        const hubNode = L.nodes.find((n) => n.node.type === 'project' && n.regionKey === reg.key);
        if (hubNode) col = new THREE.Color(lobeColorOf(hubNode.node));
      }
      const size = Math.max(0.58, reg.clusterRadius * 2.95);
      const geo = new THREE.PlaneGeometry(size, size);
      const mat = new THREE.ShaderMaterial({
        vertexShader: HALO_VERT,
        fragmentShader: HALO_FRAG,
        uniforms: {
          uColor: { value: col },
          uOpacity: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(reg.clusterCenter.x, reg.clusterCenter.y, reg.clusterCenter.z);
      mesh.visible = false;
      this.haloGroup.add(mesh);
      this.clusterHalos.push({ mesh, mat, regionKey: reg.key });
    }
  }

  private disposeEdges(): void {
    if (this.edgeLine) {
      this.edgeGroup.remove(this.edgeLine);
      this.edgeLine.geometry.dispose();
      this.edgeLine = null;
    }
    if (this.edgeMat) {
      this.edgeMat.dispose();
      this.edgeMat = null;
    }
    this.edgeAlphaAttr = null;
    this.edgePulseAttr = null;
    this.edgeMetas = [];
  }

  private rebuildEdges(): void {
    this.disposeEdges();
    const L = this.layout;
    if (!L || L.edges.length === 0) return;

    // Indexed LineSegments: share interior spline vertices and morph Brain <-> Constellation on GPU.
    let totalVerts = 0;
    let totalIndices = 0;
    for (const e of L.edges) {
      const strands = e.crossProject ? 2 : 1;
      const segs = e.crossProject ? 18 : 9;
      totalVerts += strands * (segs + 1);
      totalIndices += strands * segs * 2;
    }

    const posArr = new Float32Array(totalVerts * 3);
    const clusterPosArr = new Float32Array(totalVerts * 3);
    const uArr = new Float32Array(totalVerts);
    const seedArr = new Float32Array(totalVerts);
    const colorArr = new Float32Array(totalVerts * 3);
    const alphaArr = new Float32Array(totalVerts);
    const pulseArr = new Float32Array(totalVerts);
    const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const baseCtrl = new THREE.Vector3();
    const ctrl = new THREE.Vector3();
    const curvePt = new THREE.Vector3();

    const c0 = new THREE.Vector3();
    const c1 = new THREE.Vector3();
    const cmid = new THREE.Vector3();
    const cBaseCtrl = new THREE.Vector3();
    const cCtrl = new THREE.Vector3();
    const cCurvePt = new THREE.Vector3();

    let vCursor = 0;
    let iCursor = 0;
    for (const e of L.edges) {
      const a = L.nodes[e.s]!;
      const b = L.nodes[e.t]!;
      p0.set(a.x, a.y, a.z);
      p1.set(b.x, b.y, b.z);
      mid.addVectors(p0, p1).multiplyScalar(0.5);
      const dist = p0.distanceTo(p1);

      c0.set(a.ux, a.uy, a.uz);
      c1.set(b.ux, b.uy, b.uz);
      cmid.addVectors(c0, c1).multiplyScalar(0.5);
      const cDist = c0.distanceTo(c1);

      const strands = e.crossProject ? 2 : 1;
      const segs = e.crossProject ? 18 : 9;

      if (e.crossProject) {
        const crossesHemi = a.x * b.x < -0.01;
        baseCtrl.set(
          mid.x * (crossesHemi ? 0.35 : 0.78),
          Math.max(mid.y, crossesHemi ? 0.16 : mid.y) + (crossesHemi ? 0.14 : 0.08) + dist * 0.12,
          mid.z * 0.9,
        );
        // Sweeping luminous bridge arc across dark space between clusters in Constellation view.
        const cArch = Math.min(0.46, 0.12 + cDist * 0.22);
        cBaseCtrl.set(cmid.x, cmid.y + cArch, cmid.z * 0.92);
      } else {
        const bow = Math.min(0.085, dist * 0.17);
        const dirLen = mid.length() || 1;
        baseCtrl.copy(mid).addScaledVector(mid, bow / dirLen);
        baseCtrl.y += bow * 0.35;

        const cBow = Math.min(0.11, cDist * 0.22);
        const cLen = cmid.length() || 1;
        cBaseCtrl.copy(cmid).addScaledVector(cmid, cBow / cLen);
        cBaseCtrl.y += cBow * 0.28;
      }

      const [colA, colB] = edgeTints(e.kind, a.node, b.node, e.crossProject);
      const baseSeed = hashStr(`${a.id}>${b.id}:${e.kind}`);
      const startVert = vCursor;

      for (let st = 0; st < strands; st++) {
        const spread = strands === 1 ? 0 : (st === 0 ? -1 : 1) * 0.011;
        ctrl.set(baseCtrl.x + spread * 0.5, baseCtrl.y + spread, baseCtrl.z - spread * 0.6);
        cCtrl.set(cBaseCtrl.x + spread * 1.4, cBaseCtrl.y + spread * 2.2, cBaseCtrl.z - spread * 1.4);
        const seed = (baseSeed + st * 0.43) % 1;
        const strandBase = vCursor;

        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const inv = 1 - u;
          curvePt
            .set(0, 0, 0)
            .addScaledVector(p0, inv * inv)
            .addScaledVector(ctrl, 2 * inv * u)
            .addScaledVector(p1, u * u);

          cCurvePt
            .set(0, 0, 0)
            .addScaledVector(c0, inv * inv)
            .addScaledVector(cCtrl, 2 * inv * u)
            .addScaledVector(c1, u * u);

          posArr[vCursor * 3] = curvePt.x;
          posArr[vCursor * 3 + 1] = curvePt.y;
          posArr[vCursor * 3 + 2] = curvePt.z;
          clusterPosArr[vCursor * 3] = cCurvePt.x;
          clusterPosArr[vCursor * 3 + 1] = cCurvePt.y;
          clusterPosArr[vCursor * 3 + 2] = cCurvePt.z;
          uArr[vCursor] = u;
          seedArr[vCursor] = seed;
          colorArr[vCursor * 3] = colA.r + (colB.r - colA.r) * u;
          colorArr[vCursor * 3 + 1] = colA.g + (colB.g - colA.g) * u;
          colorArr[vCursor * 3 + 2] = colA.b + (colB.b - colA.b) * u;
          vCursor++;
        }
        for (let s = 0; s < segs; s++) {
          indices[iCursor++] = strandBase + s;
          indices[iCursor++] = strandBase + s + 1;
        }
      }

      this.edgeMetas.push({ edge: e, startVert, vertCount: strands * (segs + 1) });
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geo.setAttribute('aClusterPos', new THREE.BufferAttribute(clusterPosArr, 3));
    geo.setAttribute('aU', new THREE.BufferAttribute(uArr, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seedArr, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colorArr, 3));
    this.edgeAlphaAttr = new THREE.BufferAttribute(alphaArr, 1);
    this.edgePulseAttr = new THREE.BufferAttribute(pulseArr, 1);
    this.edgeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.edgePulseAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', this.edgeAlphaAttr);
    geo.setAttribute('aPulse', this.edgePulseAttr);
    geo.setIndex(new THREE.BufferAttribute(indices, 1));

    this.edgeMat = new THREE.ShaderMaterial({
      vertexShader: EDGE_VERT,
      fragmentShader: EDGE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uMotion: { value: this.opts.motion ? 1 : 0 },
        uSurge: { value: 0 },
        uMorph: this.morphUniform,
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.edgeLine = new THREE.LineSegments(geo, this.edgeMat);
    this.edgeLine.frustumCulled = false;
    this.edgeGroup.add(this.edgeLine);
  }

  // ---------- applying dynamic Obsidian focus/lens/filter state ----------

  private isNodeVisible(n: BrainNode3D): boolean {
    if (!isNodeVisibleAtTime(n.node, this.visual.timelineCutoff, this.projectEarliest)) return false;
    if (this.visual.hiddenTypes.has(n.node.type)) return false;
    if (n.node.project !== undefined && this.visual.hiddenProjects.has(n.node.project)) return false;
    if (n.node.type === 'note' || n.node.type === 'tag' || n.node.type === 'memory') {
      const ps = this.layout?.bridges.nodeProjects.get(n.id);
      if (ps && ps.size > 0) {
        let anyShown = false;
        for (const p of ps) if (!this.visual.hiddenProjects.has(p)) anyShown = true;
        if (!anyShown) return false;
      }
    }
    return true;
  }

  private applyVisualState(): void {
    const L = this.layout;
    if (!L) return;

    const {
      lens,
      selectedId,
      hoveredId,
      hoveredRegionKey,
      litIds,
      matchIds,
      activeBridgeNodes,
      busyChats,
      waitingChats,
    } = this.visual;
    const recentCutoff = Date.now() - 7 * 864e5;
    const spotlight = activeBridgeNodes ?? litIds ?? matchIds;
    const hasSpotlight = spotlight !== null;

    const nv = L.nodes.length;
    const alphas = this.nodeAlphas;
    const boosts = this.nodeBoosts;
    const scaleMults = this.nodeScaleMults;

    for (let i = 0; i < nv; i++) {
      const n = L.nodes[i]!;
      const vis = this.isNodeVisible(n);
      this.nodeVisible[i] = vis;
      if (!vis) {
        alphas[i] = 0;
        boosts[i] = 0;
        scaleMults[i] = 0;
        continue;
      }

      const isSelected = n.id === selectedId;
      const isHovered = n.id === hoveredId;
      const isBusy = n.node.chatId !== undefined && busyChats.has(n.node.chatId);
      const isWaiting = n.node.chatId !== undefined && waitingChats.has(n.node.chatId);
      const inSpot = !hasSpotlight || spotlight.has(n.id);

      let alpha = 0.95;
      let boost = n.node.type === 'project' ? 0.34 : 0.14;
      let scaleMult = 1.0;

      if (lens === 'bridges') {
        const keep = n.node.type === 'project' || n.isBridge;
        if (!keep) {
          alpha = 0.08;
          boost = 0;
          scaleMult = 0.72;
        } else if (n.isBridge) {
          alpha = 1.0;
          boost = 0.5;
          scaleMult = 1.24;
        }
      } else if (lens === 'activity') {
        const hot =
          isBusy || isWaiting || (n.node.time > 0 && n.node.time >= recentCutoff) || n.node.type === 'project';
        if (!hot) {
          alpha = 0.1;
          boost = 0;
          scaleMult = 0.75;
        } else if (isBusy || isWaiting) {
          alpha = 1.0;
          boost = 0.65;
          scaleMult = 1.3;
        }
      }

      if (hasSpotlight) {
        if (inSpot) {
          alpha = Math.max(alpha, 0.98);
          boost = Math.max(boost, n.node.type === 'project' ? 0.42 : 0.28);
          if (activeBridgeNodes?.has(n.id)) scaleMult = Math.max(scaleMult, 1.2);
        } else {
          alpha = 0.08;
          boost = 0;
          scaleMult *= 0.76;
        }
      } else if (hoveredRegionKey !== null) {
        if (n.regionKey === hoveredRegionKey) {
          alpha = 1.0;
          boost = Math.max(boost, n.node.type === 'project' ? 0.56 : 0.34);
          scaleMult = Math.max(scaleMult, 1.15);
        } else {
          alpha *= 0.24;
          boost *= 0.2;
          scaleMult *= 0.86;
        }
      }

      if (isBusy) {
        alpha = 1.0;
        boost = Math.max(boost, 0.72);
        scaleMult = Math.max(scaleMult, 1.28);
      } else if (isWaiting) {
        alpha = 1.0;
        boost = Math.max(boost, 0.58);
        scaleMult = Math.max(scaleMult, 1.22);
      }

      if (isHovered) {
        alpha = 1.0;
        boost = Math.max(boost, 0.55);
        scaleMult = Math.max(scaleMult, 1.28);
      }
      if (isSelected) {
        alpha = 1.0;
        boost = Math.max(boost, 0.52);
        scaleMult = Math.max(scaleMult, 1.3);
      }

      alphas[i] = alpha;
      boosts[i] = boost;
      scaleMults[i] = scaleMult;
    }

    // Zero-allocation, matrix-free GPU instance attribute update (12 bytes/node instead of 84 bytes/node).
    for (const [key, pool] of this.pools) {
      const isRing = key === 'projectRing' || key === 'chatRing';
      const aArr = pool.alphaAttr.array as Float32Array;
      const bArr = pool.boostAttr.array as Float32Array;
      const sArr = pool.scaleAttr.array as Float32Array;

      for (let s = 0; s < pool.slots.length; s++) {
        const idx = pool.slots[s]!;
        const sm = scaleMults[idx]!;
        sArr[s] = sm;
        aArr[s] = sm <= 0 ? 0 : isRing ? alphas[idx]! * 0.65 : alphas[idx]!;
        bArr[s] = sm <= 0 ? 0 : isRing ? boosts[idx]! * 0.7 : boosts[idx]!;
      }
      pool.alphaAttr.needsUpdate = true;
      pool.boostAttr.needsUpdate = true;
      pool.scaleAttr.needsUpdate = true;
    }

    // The earned cortex: the same alphas, a little quieter, and brighter for the project in focus.
    const cx = this.cortex;
    if (cx) {
      const focusProject = this.focusProject();
      const now = Date.now();
      const aArr = cx.alphaAttr.array as Float32Array;
      const bArr = cx.boostAttr.array as Float32Array;
      const sArr = cx.sizeAttr.array as Float32Array;
      const rArr = cx.recencyAttr.array as Float32Array;
      for (let s = 0; s < cx.slots.length; s++) {
        const idx = cx.slots[s]!;
        const node = L.nodes[idx]!;
        const sm = scaleMults[idx]!;
        let a = sm <= 0 ? 0 : alphas[idx]! * 0.82;
        let b = sm <= 0 ? 0 : boosts[idx]!;
        if (focusProject !== null && sm > 0) {
          if (node.node.project === focusProject) {
            a = Math.max(a, 0.95);
            b = Math.max(b, 0.3);
          } else a *= 0.3;
        }
        aArr[s] = a;
        bArr[s] = b;
        sArr[s] = cx.baseSize[s]! * (sm <= 0 ? 0 : sm);
        rArr[s] = cortexRecency(node.node.time, now);
      }
      cx.alphaAttr.needsUpdate = true;
      cx.boostAttr.needsUpdate = true;
      cx.sizeAttr.needsUpdate = true;
      cx.recencyAttr.needsUpdate = true;
    }

    if (this.edgeAlphaAttr && this.edgePulseAttr) {
      const aArr = this.edgeAlphaAttr.array as Float32Array;
      const pArr = this.edgePulseAttr.array as Float32Array;
      for (const m of this.edgeMetas) {
        const e = m.edge;
        const vis = this.nodeVisible[e.s] && this.nodeVisible[e.t];
        let alpha = 0;
        let pulse = 0;

        if (vis) {
          const aNode = L.nodes[e.s]!;
          const bNode = L.nodes[e.t]!;
          const busyEdge =
            (aNode.node.chatId !== undefined && busyChats.has(aNode.node.chatId)) ||
            (bNode.node.chatId !== undefined && busyChats.has(bNode.node.chatId));

          const bothLit = hasSpotlight ? spotlight.has(aNode.id) && spotlight.has(bNode.id) : false;
          const eitherDirect =
            (selectedId !== null && (aNode.id === selectedId || bNode.id === selectedId)) ||
            (hoveredId !== null && (aNode.id === hoveredId || bNode.id === hoveredId));

          if (hasSpotlight) {
            if (bothLit) {
              alpha = e.crossProject ? 0.9 : eitherDirect ? 0.78 : 0.48;
              pulse = e.crossProject || eitherDirect ? 1.0 : 0.4;
            } else {
              alpha = 0.015;
              pulse = 0;
            }
          } else if (lens === 'bridges') {
            if (e.crossProject) {
              alpha = 0.82;
              pulse = 0.92;
            } else {
              alpha = 0.015;
              pulse = 0;
            }
          } else if (lens === 'activity') {
            const recentEdge =
              busyEdge ||
              (aNode.node.time >= recentCutoff && bNode.node.time >= recentCutoff) ||
              (aNode.node.chatId !== undefined && waitingChats.has(aNode.node.chatId)) ||
              (bNode.node.chatId !== undefined && waitingChats.has(bNode.node.chatId));
            alpha = busyEdge ? 0.9 : recentEdge ? 0.44 : 0.02;
            pulse = busyEdge ? 1.3 : recentEdge ? 0.45 : 0;
          } else if (eitherDirect) {
            // The node under the pointer or picked: its own links light up.
            alpha = 0.82;
            pulse = 1.0;
          } else if (e.kind === 'changed') {
            // A chat's line to each file it changed would be a web over the cortex: shown only on hover or pick.
            alpha = 0;
            pulse = 0;
          } else {
            // At rest the links are a faint web, so the glowing dust and the nodes read first.
            alpha = e.crossProject ? 0.2 : 0.14;
            pulse = e.crossProject ? 0.3 : 0.0;
          }

          if (busyEdge) {
            alpha = Math.max(alpha, 0.88);
            pulse = Math.max(pulse, 1.25);
          }
        }

        const end = m.startVert + m.vertCount;
        for (let k = m.startVert; k < end; k++) {
          aArr[k] = alpha;
          pArr[k] = pulse;
        }
      }
      this.edgeAlphaAttr.needsUpdate = true;
      this.edgePulseAttr.needsUpdate = true;
    }

    this.syncLobeField();
    this.syncLiveRings();

    if (selectedId) {
      const idx = L.index.get(selectedId);
      if (idx !== undefined && this.nodeVisible[idx]) {
        const n = L.nodes[idx]!;
        this.reticle.visible = true;
        this.nodeWorldPos(n, this.reticle.position);
        this.reticle.scale.setScalar(n.r * 1.25);
      } else {
        this.reticle.visible = false;
      }
    } else {
      this.reticle.visible = false;
    }
  }

  /** Rebuilds busy/waiting chat pulse rings ONLY when live chat activity actually changes. */
  private syncLiveRings(): void {
    const L = this.layout;
    if (!L) return;
    const busySig = [...this.visual.busyChats].sort((a, b) => a - b).join(',');
    const waitSig = [...this.visual.waitingChats].sort((a, b) => a - b).join(',');
    const sig = `${busySig}|${waitSig}|${this.visual.hiddenTypes.has('chat') ? 0 : 1}|${[...this.visual.hiddenProjects].join(',')}|${this.visual.timelineCutoff ?? 'all'}`;
    if (sig === this.lastLiveSig) return;
    this.lastLiveSig = sig;

    for (const r of this.liveRings) {
      this.fxGroup.remove(r.mesh);
      r.mesh.geometry.dispose();
      (r.mesh.material as THREE.Material).dispose();
    }
    this.liveRings = [];

    const addRing = (idx: number, color: string, waiting: boolean, phase: number) => {
      const geo = new THREE.RingGeometry(waiting ? 0.88 : 0.93, 1.0, 48);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const n = L.nodes[idx]!;
      this.nodeWorldPos(n, mesh.position);
      this.fxGroup.add(mesh);
      this.liveRings.push({ mesh, nodeIdx: idx, waiting, phase });
    };

    L.nodes.forEach((n, idx) => {
      if (!this.nodeVisible[idx] || n.node.chatId === undefined) return;
      if (this.visual.busyChats.has(n.node.chatId)) {
        const c = MODEL_COLORS[n.node.provider ?? ''] ?? '#a8a8a8';
        addRing(idx, c, false, 0);
        addRing(idx, c, false, 0.5);
      }
      if (this.visual.waitingChats.has(n.node.chatId)) {
        addRing(idx, '#ffd166', true, 0);
      }
    });
  }

  // ---------- 1x/frame rate-limited screen-space + depth node picking (zero layout reads) ----------

  private cacheRect(): void {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.rectLeft = r.left;
    this.rectTop = r.top;
  }

  private localCoords(e: MouseEvent | PointerEvent): { x: number; y: number } {
    if (e.target === this.renderer.domElement) return { x: e.offsetX, y: e.offsetY };
    return { x: e.clientX - this.rectLeft, y: e.clientY - this.rectTop };
  }

  private pickNodeLocal(px: number, py: number): string | null {
    const L = this.layout;
    if (!L || this.width <= 0 || this.height <= 0) return null;

    this.camera.updateMatrixWorld();
    this.tmpMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const ndcX = (px / this.width) * 2 - 1;
    const ndcY = -(py / this.height) * 2 + 1;
    this.tmpVec.set(ndcX, ndcY, 0.5).unproject(this.camera).sub(this.camera.position).normalize();

    return pickNodeFromPartition({
      nodes: L.nodes,
      visible: this.nodeVisible,
      partition: this.pickPartition,
      px,
      py,
      width: this.width,
      height: this.height,
      morphT: this.morphT,
      vp: this.tmpMat.elements,
      camX: this.camera.position.x,
      camY: this.camera.position.y,
      camZ: this.camera.position.z,
      rayX: this.tmpVec.x,
      rayY: this.tmpVec.y,
      rayZ: this.tmpVec.z,
      fovDeg: this.camera.fov,
      near: this.filesNear(),
      focusProject: this.focusProject(),
    }).id;
  }

  private readonly onEnter = () => {
    this.cacheRect();
  };

  private readonly onDown = (e: PointerEvent) => {
    this.cacheRect();
    this.down = { x: e.clientX, y: e.clientY };
    this.markActive();
  };

  private readonly onMove = (e: PointerEvent) => {
    this.markActive();
    if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 4) {
      this.hoverDirty = false;
      if (this.lastHoverId !== null) {
        this.lastHoverId = null;
        this.opts.onHoverChange(null, 0, 0);
      }
      return;
    }
    const { x: localX, y: localY } = this.localCoords(e);
    this.pendingPointer = { localX, localY };
    this.hoverDirty = true;
    // Update tooltip coordinates directly on the compositor thread without triggering React reconciliation.
    if (this.lastHoverId !== null) this.opts.onHoverMove(localX, localY);
  };

  private readonly onLeave = () => {
    this.hoverDirty = false;
    this.pendingPointer = null;
    if (this.lastCursor !== 'grab') {
      this.lastCursor = 'grab';
      this.renderer.domElement.style.cursor = 'grab';
    }
    if (this.lastHoverId !== null) {
      this.lastHoverId = null;
      this.opts.onHoverChange(null, 0, 0);
    }
  };

  private readonly onWheel = () => {
    this.markActive();
  };

  private readonly onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    this.markActive();
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
    const { x, y } = this.localCoords(e);
    const id = this.pickNodeLocal(x, y);
    this.opts.onSelect(id);
  };

  private readonly onDouble = (e: MouseEvent) => {
    this.markActive();
    const { x, y } = this.localCoords(e);
    const id = this.pickNodeLocal(x, y);
    this.opts.onDoubleClick(id);
  };

  private readonly onWinFocus = () => {
    this.focused = true;
    this.markActive();
  };

  private readonly onWinBlur = () => {
    this.focused = false;
    this.updateLoop();
  };

  private readonly onVisChange = () => {
    this.updateLoop();
  };

  // ---------- adaptive frame pacing & render loop ----------

  private markActive(): void {
    this.lastActiveMs = performance.now();
    this.dirtyRender = true;
    this.updateLoop();
  }

  private requestRender(): void {
    this.dirtyRender = true;
    this.updateLoop();
  }

  private canRun(): boolean {
    if (this.disposed || !this.inView) return false;
    if (!this.host.isConnected || this.host.offsetParent === null) return false;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
    return true;
  }

  private targetFps(now: number): number {
    if (
      this.dirtyRender ||
      this.hoverDirty ||
      this.fly !== null ||
      this.morphAnim !== null ||
      this.down !== null ||
      this.clickWaves.length > 0 ||
      now < this.surgeUntil ||
      this.inset !== this.insetGoal
    ) {
      return 120;
    }
    if (!this.focused) {
      return this.opts.motion && (this.controls.autoRotate || this.liveRings.length > 0) ? 12 : 0;
    }
    if (now - this.lastActiveMs < 1500) return 120;
    if (!this.opts.motion) return 0;
    if (this.controls.autoRotate || this.liveRings.length > 0 || this.reticle.visible || now < this.wavesUntil)
      return 60;
    return 15;
  }

  private updateLoop(): void {
    if (!this.canRun()) {
      if (this.raf) {
        cancelAnimationFrame(this.raf);
        this.raf = 0;
      }
      return;
    }
    if (!this.raf) {
      this.raf = requestAnimationFrame(this.frame);
    }
  }

  private resize(): void {
    const cw = this.host.clientWidth;
    const ch = this.host.clientHeight;
    if (cw === 0 || ch === 0) {
      this.updateLoop();
      return;
    }
    const w = Math.max(1, cw);
    const h = Math.max(1, ch);
    this.width = w;
    this.height = h;
    this.cacheRect();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    // Half-res bloom mip chain saves ~4x GPU fill-rate and VRAM with identically smooth glow.
    this.bloom.setSize(Math.max(1, Math.round(w * 0.5)), Math.max(1, Math.round(h * 0.5)));
    this.camera.aspect = w / h;
    // Still showing everything: it goes on showing everything in the new shape.
    if (this.atHome && !this.fly) {
      const { target, pos } = this.homePose();
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
    }
    this.applyInset();
    this.forceHudSync = true;
    this.requestRender();
  }

  /**
   * Room a panel takes over the right edge: the picture slides over to stay centred in the rest, so
   * a node I pick never lands under the panel that describes it.
   */
  setInset(px: number): void {
    const goal = Math.max(0, Math.min(px, this.width * 0.6));
    if (goal === this.insetGoal) return;
    this.insetGoal = goal;
    if (!this.opts.motion) {
      this.inset = goal;
      this.applyInset();
    }
    this.requestRender();
  }

  private applyInset(): void {
    if (this.inset < 0.5) {
      if (this.camera.view?.enabled) this.camera.clearViewOffset();
      else this.camera.updateProjectionMatrix();
    } else this.camera.setViewOffset(this.width, this.height, this.inset / 2, 0, this.width, this.height);
    this.forceHudSync = true;
  }

  private stepInset(dtSec: number): void {
    if (this.inset === this.insetGoal) return;
    const left = this.insetGoal - this.inset;
    this.inset = Math.abs(left) < 0.75 ? this.insetGoal : this.inset + left * (1 - Math.exp(-dtSec * 7));
    this.applyInset();
  }

  /** Sends a ring of light over the cortex from a place, in a color. The oldest ring makes way. */
  private sendWave(from: THREE.Vector3, color: THREE.ColorRepresentation, strength = 1, dur = 2600): void {
    if (!this.opts.motion || this.morphT > 0.5) return;
    let slot = 0;
    for (let i = 1; i < WAVES; i++) if (this.waveTimes[i]!.t0 < this.waveTimes[slot]!.t0) slot = i;
    const now = performance.now();
    this.waveTimes[slot] = { t0: now, dur };
    const at = this.surfaceAbove(from);
    this.waveUniform.value[slot]!.set(at.x, at.y, at.z, 0);
    this.waveColUniform.value[slot]!.set(color).multiplyScalar(strength);
    this.wavesUntil = Math.max(this.wavesUntil, now + dur);
    this.updateLoop();
  }

  /** Where the brain's surface is in front of a place inside it, as I look at it now. */
  private surfaceAbove(from: THREE.Vector3): THREE.Vector3 {
    const at = from.clone();
    const h = this.brainHull;
    if (!h) return at;
    const step = this.camera.position.clone().sub(from).normalize().multiplyScalar(0.03);
    for (let i = 0; i < 50; i++) {
      const side = at.x > 0 ? 1 : -1;
      const dx = at.x + side * h.cx;
      const dy = at.y - h.cy;
      const dz = at.z - h.cz;
      const r = Math.hypot(dx, dy, dz) || 1e-4;
      if (r >= h.maxRadius(side, dx / r, dy / r, dz / r) * 0.96) break;
      at.add(step);
    }
    return at;
  }

  /** Moves the rings on, and lets each working chat send one out in turn. */
  private stepWaves(now: number, motion: boolean): void {
    for (let i = 0; i < WAVES; i++) {
      const w = this.waveTimes[i]!;
      this.waveUniform.value[i]!.w = Math.min(1, Math.max(0, (now - w.t0) / w.dur));
    }
    const L = this.layout;
    if (!motion || !L || now < this.nextWaveMs) return;
    const working = this.liveRings.filter((r) => !r.waiting && r.phase === 0);
    if (working.length === 0) return;
    const r = working[this.waveTurn++ % working.length]!;
    const n = L.nodes[r.nodeIdx]!;
    this.nextWaveMs = now + Math.max(1400, 4400 / working.length);
    this.sendWave(this.nodeWorldPos(n, new THREE.Vector3()), nodeVisualColor(n.node), 0.75);
  }

  private readonly frame = () => {
    this.raf = 0;
    if (!this.canRun()) return;

    const now = performance.now();
    const fps = this.targetFps(now);
    if (fps === 0 && !this.dirtyRender) {
      // Static and idle: stop burning frames until user input, resize, or graph state wakes us.
      return;
    }
    this.raf = requestAnimationFrame(this.frame);

    const stepMs = fps > 0 ? 1000 / fps : 0;
    if (!this.dirtyRender && this.lastRenderMs > 0 && now - this.lastRenderMs < stepMs - 0.8) {
      return;
    }
    const dtSec = this.lastRenderMs > 0 ? Math.min(0.1, (now - this.lastRenderMs) / 1000) : 1 / 60;
    this.lastRenderMs = now;
    this.dirtyRender = false;

    const t = (now - this.startTimeMs) / 1000;
    const motion = this.opts.motion;

    // Process rate-limited hover picking at most once per animation frame (immune to 1000Hz mice).
    if (this.hoverDirty && this.pendingPointer) {
      this.hoverDirty = false;
      const { localX, localY } = this.pendingPointer;
      const id = this.pickNodeLocal(localX, localY);
      const cursor: 'grab' | 'pointer' = id ? 'pointer' : 'grab';
      if (cursor !== this.lastCursor) {
        this.lastCursor = cursor;
        this.renderer.domElement.style.cursor = cursor;
      }
      if (id !== this.lastHoverId) {
        this.lastHoverId = id;
        this.opts.onHoverChange(id, localX, localY);
      }
    }

    let morphChanged = false;
    if (this.morphAnim) {
      const p = Math.min(1, (now - this.morphAnim.t0) / this.morphAnim.dur);
      const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      this.morphT = this.morphAnim.from + (this.morphAnim.to - this.morphAnim.from) * ease;
      this.morphUniform.value = this.morphT;
      morphChanged = true;
      this.forceHudSync = true;
      if (p >= 1) {
        this.morphT = this.morphAnim.to;
        this.morphUniform.value = this.morphT;
        this.morphAnim = null;
      }
    }

    if (this.fly) {
      const p = Math.min(1, (now - this.fly.t0) / this.fly.dur);
      const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      this.camera.position.lerpVectors(this.fly.from, this.fly.to, ease);
      this.controls.target.lerpVectors(this.fly.tFrom, this.fly.tTo, ease);
      if (p >= 1) this.fly = null;
    }

    this.controls.update(dtSec);
    this.stepInset(dtSec);

    const camDist = this.camera.position.distanceTo(DEFAULT_TARGET);
    const zoomFade = Math.max(0.14, Math.min(1.0, (camDist - 0.9) / 1.25));
    const hasSpot = Boolean(
      this.visual.focusedId ||
      this.visual.selectedId ||
      this.visual.activeBridgeNodes ||
      this.visual.matchIds ||
      this.visual.lens === 'bridges',
    );
    const focusFade = this.visual.focusedId ? 0.34 : hasSpot ? 0.52 : this.visual.hoveredId ? 0.68 : 1.0;
    const shellScale = zoomFade * focusFade;
    const brainMask = Math.max(0, 1 - this.morphT * 1.45);

    this.cloudMat.uniforms.uOpacity!.value = GHOST_OPACITY * shellScale;
    const near = this.filesNear() ? 1 : Math.max(0, Math.min(1, (FILE_PICK_DIST + 0.9 - this.camDistance()) / 0.9));
    this.nearUniform.value = near;
    if (this.cortex) this.cortex.mat.uniforms.uTime!.value = motion ? t : 0;
    this.cloudMat.uniforms.uTime!.value = motion ? t : 0;
    this.spaceMat.uniforms.uTime!.value = motion ? t : 0;
    this.spaceMat.uniforms.uOpacity!.value = (0.22 + this.morphT * 0.24) * Math.min(1, focusFade + 0.35);

    const shown = shellScale * brainMask;
    // Close in, the glass clears away so nothing stands between me and what I came to see.
    const open = Math.max(0, Math.min(1, (camDist - 0.95) / 0.5));
    this.surfaceMat.uniforms.uOpacity!.value = shown * focusFade * open;
    this.surfaceMat.uniforms.uTime!.value = motion ? t : 0;
    if (this.surfaceMesh && this.surfaceDepth)
      this.surfaceMesh.visible = this.surfaceDepth.visible = shown * open > 0.004;
    this.auraMat.uniforms.uOpacity!.value = 0.09 * Math.min(1, focusFade + 0.3) * brainMask;
    this.aura.quaternion.copy(this.camera.quaternion);
    this.stepWaves(now, motion);

    // Soft Constellation cluster nebulae (strictly capped opacity so nodes & labels never wash out).
    const haloFactor = Math.max(0, (this.morphT - 0.15) / 0.85);
    const hoveredRegion = this.visual.hoveredRegionKey;
    for (const h of this.clusterHalos) {
      if (haloFactor <= 0.005) {
        h.mesh.visible = false;
        continue;
      }
      h.mesh.visible = true;
      h.mesh.quaternion.copy(this.camera.quaternion);
      const regBoost = hoveredRegion === null ? 1.0 : hoveredRegion === h.regionKey ? 1.45 : 0.35;
      h.mat.uniforms.uOpacity!.value = 0.075 * haloFactor * focusFade * regBoost;
    }

    if (this.edgeMat) {
      this.edgeMat.uniforms.uTime!.value = motion ? t : 0;
      const surgeLeft = Math.max(0, (this.surgeUntil - now) / 2000);
      this.edgeMat.uniforms.uSurge!.value = surgeLeft;
    }

    const L = this.layout;
    if (this.reticle.visible) {
      if (morphChanged && L && this.visual.selectedId) {
        const idx = L.index.get(this.visual.selectedId);
        if (idx !== undefined) this.nodeWorldPos(L.nodes[idx]!, this.reticle.position);
      }
      this.reticle.quaternion.copy(this.camera.quaternion);
      if (motion) {
        this.reticleInner.rotation.z = t * 0.75;
        this.reticleOuter.rotation.z = -t * 0.45;
      }
    }

    if (L && this.liveRings.length > 0) {
      for (const r of this.liveRings) {
        const n = L.nodes[r.nodeIdx]!;
        if (morphChanged) this.nodeWorldPos(n, r.mesh.position);
        r.mesh.quaternion.copy(this.camera.quaternion);
        const mat = r.mesh.material as THREE.MeshBasicMaterial;
        if (r.waiting) {
          const pulse = motion ? 0.55 + 0.45 * Math.sin(t * 4.5) : 0.85;
          r.mesh.scale.setScalar(n.r * (1.8 + 0.25 * pulse));
          mat.opacity = 0.8 * pulse;
        } else {
          const p = motion ? (t * 0.7 + r.phase) % 1 : 0.4;
          r.mesh.scale.setScalar(n.r * (1.2 + p * 3.8));
          mat.opacity = (1 - p) * 0.75;
        }
      }
    }

    if (this.clickWaves.length > 0) {
      const kept: typeof this.clickWaves = [];
      for (const w of this.clickWaves) {
        const elapsed = now - w.t0;
        if (elapsed < 0) {
          w.mesh.visible = false;
          kept.push(w);
          continue;
        }
        const p = elapsed / w.dur;
        if (p >= 1) {
          this.fxGroup.remove(w.mesh);
          w.mesh.geometry.dispose();
          (w.mesh.material as THREE.Material).dispose();
          continue;
        }
        w.mesh.visible = true;
        w.mesh.quaternion.copy(this.camera.quaternion);
        const ease = 1 - Math.pow(1 - p, 3);
        w.mesh.scale.setScalar(w.baseR * (w.still ? 1.6 : 1.05 + ease * 2.4));
        (w.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - ease) * (w.peak ?? 0.45);
        kept.push(w);
      }
      this.clickWaves = kept;
    }

    this.composer.render();

    // Numeric camera-dirty detection (zero string allocations per frame).
    const cp = this.camera.position;
    const ct = this.controls.target;
    const cameraMoved =
      this.forceHudSync ||
      Math.abs(cp.x - this.lastCamX) > 1e-4 ||
      Math.abs(cp.y - this.lastCamY) > 1e-4 ||
      Math.abs(cp.z - this.lastCamZ) > 1e-4 ||
      Math.abs(ct.x - this.lastTgtX) > 1e-4 ||
      Math.abs(ct.y - this.lastTgtY) > 1e-4 ||
      Math.abs(ct.z - this.lastTgtZ) > 1e-4;
    if (cameraMoved) {
      this.lastCamX = cp.x;
      this.lastCamY = cp.y;
      this.lastCamZ = cp.z;
      this.lastTgtX = ct.x;
      this.lastTgtY = ct.y;
      this.lastTgtZ = ct.z;
      this.forceHudSync = false;
    }
    this.opts.onFrame(cameraMoved);
  };

  dispose(): void {
    this.disposed = true;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.resizeObs.disconnect();
    this.intersectionObs?.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointerenter', this.onEnter);
    el.removeEventListener('pointermove', this.onMove);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointerleave', this.onLeave);
    el.removeEventListener('wheel', this.onWheel);
    el.removeEventListener('dblclick', this.onDouble);
    window.removeEventListener('focus', this.onWinFocus);
    window.removeEventListener('blur', this.onWinBlur);
    document.removeEventListener('visibilitychange', this.onVisChange);
    this.controls.dispose();
    this.disposePools();
    this.disposeEdges();
    this.disposeClusterHalos();
    for (const r of this.liveRings) {
      this.fxGroup.remove(r.mesh);
      r.mesh.geometry.dispose();
      (r.mesh.material as THREE.Material).dispose();
    }
    for (const w of this.clickWaves) {
      this.fxGroup.remove(w.mesh);
      w.mesh.geometry.dispose();
      (w.mesh.material as THREE.Material).dispose();
    }
    this.clickWaves = [];
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.bloom.dispose();
    this.composerRT.dispose();
    this.composer.dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    el.remove();
  }
}
