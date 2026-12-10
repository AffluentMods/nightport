// The Brain: 3D Neural Connectome Engine (Performance-Optimized).
// Renders Nightport's real knowledge graph as an interactive 3D Obsidian node-and-edge network
// inside a real MNI ICBM152 anatomical MRI brain wireframe + outer electric plexus:
//   - Indexed wireframe LineSegments + CPU-baked per-vertex lobe radiance (ZERO loops or exp()
//     in any fragment/vertex shader during rendering).
//   - Half-resolution selective UnrealBloomPass + zero-MSAA composer target + capped DPR <= 1.5.
//   - 1x/frame rate-limited node picking, zero-allocation hover updates, and camera-dirty HUD sync.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { GraphEdgeKind, GraphNode, GraphNodeType, KnowledgeGraph } from '../../electron/shared/types';
import { EDGE_COLORS, MODEL_COLORS, TYPE_COLORS, colorOf, lobeColorOf } from '../graph/draw';
import { BrainLayout3D, hashStr, type BrainEdge3D, type BrainHull, type BrainNode3D } from './brainLayout';
import { loadBrainMeshes } from './brainMesh';

export type CoreLens = 'network' | 'bridges' | 'activity';
export type ShellMode = 'plexus' | 'filigree' | 'off';

export interface CoreVisualState {
  hiddenTypes: Set<GraphNodeType>;
  hiddenProjects: Set<number>;
  lens: CoreLens;
  shell: ShellMode;
  selectedId: string | null;
  focusedId: string | null;
  hoveredId: string | null;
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

// A neutral near-black, close to the app's own dark page once tone mapped (no blue cast).
const BG_LINEAR = new THREE.Color().setRGB(0.0007, 0.0007, 0.0007);
const DEFAULT_CAM_POS = new THREE.Vector3(3.16, 0.26, 0.72);
const DEFAULT_TARGET = new THREE.Vector3(-0.08, -0.04, 0);

// ---------- loop-free, ultra-fast GLSL shaders ----------

const WIRE_VERT = /* glsl */ `
  attribute float aCurv;
  attribute float aFade;
  attribute vec4 aLobe;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vCurv;
  varying float vFade;
  varying vec4 vLobe;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    vCurv = aCurv;
    vFade = aFade;
    vLobe = aLobe;
    gl_Position = projectionMatrix * mv;
  }
`;

// Zero loops, zero exp() calls: per-vertex lobe radiance is baked once when projects/selection change.
const WIRE_FRAG = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform vec3 uRimColor;
  uniform float uOpacity;
  uniform float uLobeMix;
  uniform float uCurvPower;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vCurv;
  varying float vFade;
  varying vec4 vLobe;

  void main() {
    float ndv = abs(dot(normalize(vNormal), normalize(vView)));
    float fresnel = pow(1.0 - ndv, 2.0);
    float crest = smoothstep(0.56, 0.96, vCurv);
    float sulcus = smoothstep(0.26, 0.03, vCurv);

    vec3 electric = mix(uBaseColor, uRimColor, clamp(fresnel * 0.85 + crest * 0.35, 0.0, 1.0));
    float mixAmt = clamp(vLobe.w * 0.65, 0.0, 0.85) * uLobeMix;
    vec3 col = mix(electric, vLobe.rgb * (0.95 + fresnel * 0.35), mixAmt);

    float foldBoost = 0.82 + crest * 0.32 * uCurvPower + fresnel * 0.28 + min(vLobe.w, 1.2) * 0.22;
    col *= foldBoost;

    float alpha = (0.09 + fresnel * 0.72 + crest * 0.28 * uCurvPower + sulcus * 0.16) * uOpacity * vFade;
    alpha *= (1.0 + min(vLobe.w, 1.2) * 0.22);
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.78));
  }
`;

const VEIL_VERT = /* glsl */ `
  attribute float aCurv;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vCurv;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    vCurv = aCurv;
    gl_Position = projectionMatrix * mv;
  }
`;

const VEIL_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vCurv;
  void main() {
    float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.8);
    float crest = smoothstep(0.55, 0.95, vCurv);
    vec3 col = mix(vec3(0.03, 0.12, 0.28), vec3(0.28, 0.68, 1.0), fresnel * 0.8 + crest * 0.35);
    float a = (fresnel * 0.7 + crest * 0.12) * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(col, a);
  }
`;

const STAR_VERT = /* glsl */ `
  attribute float aSeed;
  attribute float aSize;
  attribute vec4 aLobe;
  uniform float uTime;
  uniform float uScale;
  varying float vTwinkle;
  varying vec4 vLobe;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vTwinkle = 0.62 + 0.38 * sin(uTime * (0.9 + aSeed * 1.9) + aSeed * 42.0);
    vLobe = aLobe;
    gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.35), 1.4, 7.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const STAR_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform float uLobeMix;
  varying float vTwinkle;
  varying vec4 vLobe;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float core = smoothstep(0.22, 0.0, d);
    float halo = pow(max(0.0, 1.0 - d * 2.0), 2.4) * 0.72;
    vec3 tint = mix(vec3(0.7, 0.7, 0.7), vLobe.rgb, clamp(vLobe.w * 0.7, 0.0, 0.85) * uLobeMix);
    vec3 col = mix(tint, vec3(1.0), core * 0.85) * (1.0 + core * 0.65);
    float a = (core + halo) * vTwinkle * uOpacity;
    gl_FragColor = vec4(col, a);
  }
`;

const NODE_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aBoost;
  attribute float aScale;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vBoost;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vBoost = aBoost;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position * aScale, 1.0);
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
    float ndv = max(dot(normalize(vNormal), normalize(vView)), 0.0);
    float nucleus = pow(ndv, 2.6);
    float rim = pow(1.0 - ndv, 2.0);
    vec3 col = mix(vColor * (0.72 + rim * 0.65), mix(vColor, vec3(1.0), 0.62), nucleus * 0.68);
    col *= (1.0 + vBoost * 0.85);
    gl_FragColor = vec4(col, vAlpha);
  }
`;

const EDGE_VERT = /* glsl */ `
  attribute float aU;
  attribute float aSeed;
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aPulse;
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
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const EDGE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uSurge;
  varying float vU;
  varying float vSeed;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vPulse;
  void main() {
    if (vAlpha < 0.004) discard;
    float ends = smoothstep(0.0, 0.06, vU) * smoothstep(1.0, 0.94, vU);
    float pAmp = max(vPulse, uSurge * 0.95);
    float pulse = 0.0;
    if (pAmp > 0.02) {
      float speed = pAmp > 0.85 ? 0.54 : 0.2;
      float p = fract(vU - uTime * speed - vSeed);
      pulse = smoothstep(0.0, 0.03, p) * smoothstep(0.13, 0.03, p) * pAmp;
    }
    vec3 col = mix(vColor, vec3(0.95, 0.99, 1.0), clamp(pulse * 0.72, 0.0, 0.9));
    col *= (1.0 + pulse * 0.95);
    float alpha = clamp(vAlpha + pulse * 0.6, 0.0, 1.0) * ends;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

// ---------- instanced pool helper ----------

interface NodePool {
  mesh: THREE.InstancedMesh;
  colorAttr: THREE.InstancedBufferAttribute;
  alphaAttr: THREE.InstancedBufferAttribute;
  boostAttr: THREE.InstancedBufferAttribute;
  scaleAttr: THREE.InstancedBufferAttribute;
  slots: number[];
}

function makePool(geo: THREE.BufferGeometry, capacity: number, additive = false): NodePool {
  const cap = Math.max(1, capacity);
  const colors = new Float32Array(cap * 3);
  const alphas = new Float32Array(cap);
  const boosts = new Float32Array(cap);
  const scales = new Float32Array(cap);
  const colorAttr = new THREE.InstancedBufferAttribute(colors, 3);
  const alphaAttr = new THREE.InstancedBufferAttribute(alphas, 1);
  const boostAttr = new THREE.InstancedBufferAttribute(boosts, 1);
  const scaleAttr = new THREE.InstancedBufferAttribute(scales, 1);
  colorAttr.setUsage(THREE.StaticDrawUsage);
  alphaAttr.setUsage(THREE.DynamicDrawUsage);
  boostAttr.setUsage(THREE.DynamicDrawUsage);
  scaleAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aColor', colorAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.setAttribute('aBoost', boostAttr);
  geo.setAttribute('aScale', scaleAttr);

  const mat = new THREE.ShaderMaterial({
    vertexShader: NODE_VERT,
    fragmentShader: NODE_FRAG,
    transparent: true,
    depthWrite: !additive,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, cap);
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return { mesh, colorAttr, alphaAttr, boostAttr, scaleAttr, slots: [] };
}

function edgeTint(kind: GraphEdgeKind, a: GraphNode, b: GraphNode, cross: boolean): THREE.Color {
  const special = EDGE_COLORS[kind];
  if (special) return new THREE.Color(special);
  if (cross) {
    if (a.type === 'tag' || b.type === 'tag') return new THREE.Color('#ff6ec7');
    if (a.type === 'memory' || b.type === 'memory') return new THREE.Color('#ffd166');
    if (a.type === 'folder' || b.type === 'folder') {
      const f = a.type === 'folder' ? a : b;
      return new THREE.Color(f.color ?? '#9a9a9a');
    }
    return new THREE.Color('#9a9a9a');
  }
  const ca = new THREE.Color(lobeColorOf(a));
  const cb = new THREE.Color(lobeColorOf(b));
  return ca.lerp(cb, 0.5);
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
    for (let k = 0; k < nLobes; k++) {
      const L = lobes[k]!;
      const dx = px - L.x;
      const dy = py - L.y;
      const dz = pz - L.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      // Fast cutoff beyond ~1.1 units skips exp() for distant lobes.
      if (d2 > 1.25) continue;
      const w = Math.exp(-d2 * 5.2) * L.heat;
      sr += L.r * w;
      sg += L.g * w;
      sb += L.b * w;
      sw += w;
    }
    const o = i * 4;
    if (sw > 0.001) {
      const inv = 1 / sw;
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
  private filigreeLine: THREE.LineSegments | null = null;
  private cortexLine: THREE.LineSegments | null = null;
  private plexusLine: THREE.LineSegments | null = null;
  private starPoints: THREE.Points | null = null;
  private innerVeilMesh: THREE.Mesh | null = null;
  private subcorticalLine: THREE.LineSegments | null = null;
  private corpusLine: THREE.LineSegments | null = null;

  private readonly filigreeMat: THREE.ShaderMaterial;
  private readonly cortexMat: THREE.ShaderMaterial;
  private readonly plexusMat: THREE.ShaderMaterial;
  private readonly subcorticalMat: THREE.ShaderMaterial;
  private readonly corpusMat: THREE.ShaderMaterial;
  private readonly veilMat: THREE.ShaderMaterial;
  private readonly starMat: THREE.ShaderMaterial;

  private readonly nodeGroup = new THREE.Group();
  private readonly edgeGroup = new THREE.Group();
  private readonly fxGroup = new THREE.Group();

  private pools = new Map<string, NodePool>();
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
  private clickWaves: { mesh: THREE.Mesh; t0: number; dur: number; baseR: number }[] = [];
  private lastLiveSig = '';
  private lastLobeSig = '';

  private brainHull: BrainHull | null = null;
  private layout: BrainLayout3D | null = null;
  private nodeVisible: boolean[] = [];
  private visual: CoreVisualState = {
    hiddenTypes: new Set(),
    hiddenProjects: new Set(),
    lens: 'network',
    shell: 'filigree',
    selectedId: null,
    focusedId: null,
    hoveredId: null,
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
    this.controls.maxDistance = 5.6;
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
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.14, 0.3, 0.72);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.filigreeMat = this.makeWireMat(0.07, '#5c5c5c', '#a8a8a8', 0.22, 1.0);
    this.cortexMat = this.makeWireMat(0.09, '#5c5c5c', '#a8a8a8', 0.3, 0.95);
    this.plexusMat = this.makeWireMat(0.08, '#4a4a4a', '#909090', 0.18, 0.45);
    this.subcorticalMat = this.makeWireMat(0.08, '#4a4a4a', '#909090', 0.2, 0.75);
    this.corpusMat = this.makeWireMat(0.06, '#5c5c5c', '#a8a8a8', 0.25, 0.3);

    this.veilMat = new THREE.ShaderMaterial({
      vertexShader: VEIL_VERT,
      fragmentShader: VEIL_FRAG,
      uniforms: { uOpacity: { value: 0.055 } },
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
    });

    this.starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 10.5 },
        uOpacity: { value: 0.35 },
        uLobeMix: { value: 0.3 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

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

    this.scene.add(this.brainGroup, this.edgeGroup, this.nodeGroup, this.fxGroup);

    void loadBrainMeshes()
      .then((meshes) => {
        if (this.disposed) {
          meshes.filigreeEdges.dispose();
          meshes.cortexEdges.dispose();
          meshes.plexusEdges.dispose();
          meshes.plexusStars.dispose();
          meshes.innerVeil.dispose();
          meshes.subcorticalEdges.dispose();
          meshes.corpusEdges.dispose();
          return;
        }
        this.innerVeilMesh = new THREE.Mesh(meshes.innerVeil, this.veilMat);
        this.filigreeLine = new THREE.LineSegments(meshes.filigreeEdges, this.filigreeMat);
        this.cortexLine = new THREE.LineSegments(meshes.cortexEdges, this.cortexMat);
        this.plexusLine = new THREE.LineSegments(meshes.plexusEdges, this.plexusMat);
        this.starPoints = new THREE.Points(meshes.plexusStars, this.starMat);
        this.subcorticalLine = new THREE.LineSegments(meshes.subcorticalEdges, this.subcorticalMat);
        this.corpusLine = new THREE.LineSegments(meshes.corpusEdges, this.corpusMat);

        this.brainGroup.add(
          this.innerVeilMesh,
          this.filigreeLine,
          this.cortexLine,
          this.plexusLine,
          this.starPoints,
          this.subcorticalLine,
          this.corpusLine,
        );
        this.brainHull = meshes.hull;
        if (this.layout) {
          this.layout.setHull(meshes.hull);
          this.lastLiveSig = '';
          this.rebuildNodes();
          this.rebuildEdges();
          this.applyVisualState(false);
        }
        this.lastLobeSig = '';
        this.applyShellMode();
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
      this.markActive();
    });
    this.updateLoop();
  }

  private makeWireMat(
    opacity: number,
    baseHex: string,
    rimHex: string,
    lobeMix: number,
    curvPower: number,
  ): THREE.ShaderMaterial {
    const mat = new THREE.ShaderMaterial({
      vertexShader: WIRE_VERT,
      fragmentShader: WIRE_FRAG,
      uniforms: {
        uBaseColor: { value: new THREE.Color(baseHex) },
        uRimColor: { value: new THREE.Color(rimHex) },
        uOpacity: { value: opacity },
        uLobeMix: { value: lobeMix },
        uCurvPower: { value: curvPower },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    mat.userData.baseOpacity = opacity;
    return mat;
  }

  private applyShellMode(): void {
    const mode = this.visual.shell;
    this.brainGroup.visible = mode !== 'off';
    if (this.filigreeLine) this.filigreeLine.visible = mode === 'filigree';
    if (this.cortexLine) this.cortexLine.visible = mode === 'plexus';
    if (this.plexusLine) this.plexusLine.visible = mode === 'plexus';
    if (this.starPoints) this.starPoints.visible = mode === 'plexus';
    if (this.innerVeilMesh) this.innerVeilMesh.visible = mode !== 'off';
    if (this.subcorticalLine) this.subcorticalLine.visible = mode !== 'off';
    if (this.corpusLine) this.corpusLine.visible = mode !== 'off';

    if (mode === 'filigree') {
      this.filigreeMat.userData.baseOpacity = 0.08;
      this.filigreeMat.uniforms.uLobeMix!.value = 0.22;
      this.subcorticalMat.userData.baseOpacity = 0.08;
    } else {
      this.cortexMat.userData.baseOpacity = 0.09;
      this.plexusMat.userData.baseOpacity = 0.08;
      this.subcorticalMat.userData.baseOpacity = 0.08;
    }
  }

  /** Bakes visible project lobe colors into the active wireframe geometries ONLY when non-hover lobe state changes. */
  private syncLobeField(): void {
    const L = this.layout;
    if (!L || this.visual.shell === 'off') return;

    const lobes: LobeLight[] = [];
    // Never re-bake CPU lobe vertices on transient mouse hover (only on selection, focus, bridge, search, or busy).
    const spotlight =
      this.visual.activeBridgeNodes ??
      (this.visual.focusedId || this.visual.selectedId ? this.visual.litIds : null) ??
      this.visual.matchIds;
    const sigParts: string[] = [this.visual.shell];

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
      const inSpot = !spotlight || spotlight.has(n.id);
      const heat = busyProject ? 2.1 : isSelected ? 1.85 : inSpot ? 1.0 : 0.22;
      const r = this.lobeColorRGB[i * 3] ?? 0.3;
      const g = this.lobeColorRGB[i * 3 + 1] ?? 0.7;
      const b = this.lobeColorRGB[i * 3 + 2] ?? 1.0;
      lobes.push({ x: n.x, y: n.y, z: n.z, r, g, b, heat });
      sigParts.push(`${n.id}:${heat}`);
    }

    const sig = sigParts.join('|');
    if (sig === this.lastLobeSig) return;
    this.lastLobeSig = sig;

    // Only bake into currently visible wireframe layers (0.3ms in Plexus mode).
    if (this.visual.shell === 'filigree') {
      if (this.filigreeLine) bakeLobeAttribute(this.filigreeLine.geometry, lobes);
    } else if (this.visual.shell === 'plexus') {
      if (this.cortexLine) bakeLobeAttribute(this.cortexLine.geometry, lobes);
      if (this.plexusLine) bakeLobeAttribute(this.plexusLine.geometry, lobes);
      if (this.starPoints) bakeLobeAttribute(this.starPoints.geometry, lobes);
    }
    if (this.subcorticalLine) bakeLobeAttribute(this.subcorticalLine.geometry, lobes);
    if (this.corpusLine) bakeLobeAttribute(this.corpusLine.geometry, lobes);
  }

  // ---------- graph data & GPU construction ----------

  setGraph(graph: KnowledgeGraph): void {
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
    this.applyVisualState(false);
    this.forceHudSync = true;
    this.requestRender();
  }

  getLayout(): BrainLayout3D | null {
    return this.layout;
  }

  setVisualState(next: CoreVisualState): void {
    const prev = this.visual;
    const shellOnly =
      prev.shell !== next.shell &&
      prev.hiddenTypes === next.hiddenTypes &&
      prev.hiddenProjects === next.hiddenProjects &&
      prev.lens === next.lens &&
      prev.selectedId === next.selectedId &&
      prev.focusedId === next.focusedId &&
      prev.hoveredId === next.hoveredId &&
      prev.litIds === next.litIds &&
      prev.matchIds === next.matchIds &&
      prev.activeBridgeNodes === next.activeBridgeNodes &&
      prev.busyChats === next.busyChats &&
      prev.waitingChats === next.waitingChats;
    this.visual = next;
    this.applyVisualState(shellOnly);
    this.forceHudSync = true;
    this.requestRender();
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
    const col = new THREE.Color(n.node.type === 'project' ? lobeColorOf(n.node) : colorOf(n.node));
    if (this.opts.motion) {
      const now = performance.now();
      const geo = new THREE.RingGeometry(0.86, 1.0, 32);
      const mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(n.x, n.y, n.z);
      mesh.scale.setScalar(n.r * 1.1);
      this.fxGroup.add(mesh);
      this.clickWaves.push({ mesh, t0: now, dur: 520, baseR: Math.max(n.r, 0.012) });
      this.markActive();
    }
    this.flyToNode(id, false);
  }

  flyToNode(id: string, close = false): void {
    const L = this.layout;
    if (!L) return;
    const idx = L.index.get(id);
    if (idx === undefined) return;
    const n = L.nodes[idx]!;
    const target = new THREE.Vector3(n.x, n.y, n.z);
    const dist = close ? (n.node.type === 'project' ? 1.05 : 0.72) : n.node.type === 'project' ? 1.55 : 1.15;
    const curDir = this.camera.position.clone().sub(this.controls.target).normalize();
    const outDir =
      target.lengthSq() > 0.015
        ? target
            .clone()
            .setY(target.y + 0.24)
            .normalize()
        : new THREE.Vector3(0.82, 0.2, 0.52).normalize();
    const dir = curDir.lerp(outDir, 0.55).normalize();
    this.startFly(target, target.clone().add(dir.multiplyScalar(dist)), close ? 820 : 680);
  }

  reset(): void {
    this.startFly(DEFAULT_TARGET.clone(), DEFAULT_CAM_POS.clone(), 780);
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
    this.tmpVec.set(n.x, n.y, n.z).project(this.camera);
    const inFront = this.tmpVec.z >= -1 && this.tmpVec.z <= 1;
    const x = (this.tmpVec.x * 0.5 + 0.5) * this.width;
    const y = (-this.tmpVec.y * 0.5 + 0.5) * this.height;
    const onScreen = inFront && x >= -80 && x <= this.width + 80 && y >= -40 && y <= this.height + 40;
    return {
      id: n.id,
      label: n.node.label,
      type: n.node.type,
      color: n.node.type === 'project' ? lobeColorOf(n.node) : colorOf(n.node),
      x,
      y,
      depth: this.tmpVec.z,
      visible: onScreen,
    };
  }

  private startFly(target: THREE.Vector3, camPos: THREE.Vector3, dur = 750): void {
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
      const pool = makePool(geo, slots.length, additive);
      pool.slots = slots;
      pool.mesh.count = slots.length;

      // Bake static base matrices (position, orientation, base radius) and colors ONCE here.
      // Dynamic hover/filter/lens changes only update aScale/aAlpha/aBoost (zero matrix recomposition!).
      const isRing = key === 'projectRing' || key === 'chatRing';
      const rgb = isRing ? this.lobeColorRGB : nodeColorRGB;
      const quats = isRing ? ringQuat : nodeQuat;
      const cArr = pool.colorAttr.array as Float32Array;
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
      }
      pool.mesh.instanceMatrix.needsUpdate = true;
      pool.colorAttr.needsUpdate = true;

      this.pools.set(key, pool);
      this.nodeGroup.add(pool.mesh);
    };

    addPool('project', new THREE.IcosahedronGeometry(0.86, 1), buckets.project!);
    addPool('projectRing', new THREE.TorusGeometry(1.42, 0.026, 8, 36), buckets.projectRing!, true);
    addPool('chat', new THREE.SphereGeometry(0.88, 14, 10), buckets.chat!);
    addPool('chatRing', new THREE.TorusGeometry(1.36, 0.04, 6, 24), buckets.chatRing!, true);
    const docGeo = new THREE.OctahedronGeometry(0.92, 0);
    docGeo.scale(0.8, 1.32, 0.8);
    addPool('doc', docGeo, buckets.doc!);
    addPool('note', new THREE.SphereGeometry(0.86, 12, 8), buckets.note!);
    addPool('file', new THREE.BoxGeometry(1.3, 1.3, 1.3), buckets.file!);
    addPool('memory', new THREE.OctahedronGeometry(1.15, 0), buckets.memory!);
    addPool('tag', new THREE.TetrahedronGeometry(1.18, 0), buckets.tag!);
    addPool('folder', new THREE.TorusGeometry(1.14, 0.085, 6, 24), buckets.folder!, true);

    this.nodeVisible = Array.from({ length: nv }, () => true);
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

    // Indexed LineSegments: share interior spline vertices (~45% fewer vertices & GPU hover uploads).
    let totalVerts = 0;
    let totalIndices = 0;
    for (const e of L.edges) {
      const strands = e.crossProject ? 2 : 1;
      const segs = e.crossProject ? 10 : 5;
      totalVerts += strands * (segs + 1);
      totalIndices += strands * segs * 2;
    }

    const posArr = new Float32Array(totalVerts * 3);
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

    let vCursor = 0;
    let iCursor = 0;
    for (const e of L.edges) {
      const a = L.nodes[e.s]!;
      const b = L.nodes[e.t]!;
      p0.set(a.x, a.y, a.z);
      p1.set(b.x, b.y, b.z);
      mid.addVectors(p0, p1).multiplyScalar(0.5);
      const dist = p0.distanceTo(p1);
      const strands = e.crossProject ? 2 : 1;
      const segs = e.crossProject ? 10 : 5;

      if (e.crossProject) {
        const crossesHemi = a.x * b.x < -0.01;
        baseCtrl.set(
          mid.x * (crossesHemi ? 0.35 : 0.78),
          Math.max(mid.y, crossesHemi ? 0.16 : mid.y) + (crossesHemi ? 0.14 : 0.08) + dist * 0.12,
          mid.z * 0.9,
        );
      } else {
        const bow = Math.min(0.085, dist * 0.17);
        const dirLen = mid.length() || 1;
        baseCtrl.copy(mid).addScaledVector(mid, bow / dirLen);
        baseCtrl.y += bow * 0.35;
      }

      const col = edgeTint(e.kind, a.node, b.node, e.crossProject);
      const baseSeed = hashStr(`${a.id}>${b.id}:${e.kind}`);
      const startVert = vCursor;

      for (let st = 0; st < strands; st++) {
        const spread = strands === 1 ? 0 : (st === 0 ? -1 : 1) * 0.011;
        ctrl.set(baseCtrl.x + spread * 0.5, baseCtrl.y + spread, baseCtrl.z - spread * 0.6);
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

          posArr[vCursor * 3] = curvePt.x;
          posArr[vCursor * 3 + 1] = curvePt.y;
          posArr[vCursor * 3 + 2] = curvePt.z;
          uArr[vCursor] = u;
          seedArr[vCursor] = seed;
          colorArr[vCursor * 3] = col.r;
          colorArr[vCursor * 3 + 1] = col.g;
          colorArr[vCursor * 3 + 2] = col.b;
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
        uSurge: { value: 0 },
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

  private applyVisualState(shellOnly: boolean): void {
    const L = this.layout;
    if (!L) return;

    this.applyShellMode();
    if (shellOnly) {
      this.syncLobeField();
      return;
    }

    const { lens, selectedId, hoveredId, litIds, matchIds, activeBridgeNodes, busyChats, waitingChats } = this.visual;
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
          } else {
            alpha = e.crossProject ? 0.52 : 0.34;
            pulse = e.crossProject ? 0.68 : 0.0;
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
        this.reticle.position.set(n.x, n.y, n.z);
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
    const sig = `${busySig}|${waitSig}|${this.visual.hiddenTypes.has('chat') ? 0 : 1}|${[...this.visual.hiddenProjects].join(',')}`;
    if (sig === this.lastLiveSig) return;
    this.lastLiveSig = sig;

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
    this.liveRings = [];

    const addRing = (idx: number, color: string, waiting: boolean, phase: number) => {
      const geo = new THREE.RingGeometry(0.86, 1.0, 24);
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
      mesh.position.set(n.x, n.y, n.z);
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
    if (!L) return null;

    let bestId: string | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < L.nodes.length; i++) {
      if (!this.nodeVisible[i]) continue;
      const n = L.nodes[i]!;
      this.tmpVec.set(n.x, n.y, n.z).project(this.camera);
      if (this.tmpVec.z < -1 || this.tmpVec.z > 1) continue;
      const sx = (this.tmpVec.x * 0.5 + 0.5) * this.width;
      const sy = (-this.tmpVec.y * 0.5 + 0.5) * this.height;
      const distPx = Math.hypot(sx - px, sy - py);
      const hitR = n.node.type === 'project' ? 22 : n.node.type === 'chat' ? 15 : 13;
      if (distPx > hitR) continue;
      const score = distPx + this.tmpVec.z * 6 - (n.node.type === 'project' ? 2.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestId = n.id;
      }
    }
    return bestId;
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
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
    return true;
  }

  private targetFps(now: number): number {
    if (
      this.dirtyRender ||
      this.hoverDirty ||
      this.fly !== null ||
      this.down !== null ||
      this.clickWaves.length > 0 ||
      now < this.surgeUntil
    ) {
      return 120;
    }
    if (!this.focused) {
      return this.opts.motion && (this.controls.autoRotate || this.liveRings.length > 0) ? 15 : 0;
    }
    if (now - this.lastActiveMs < 1500) return 120;
    if (!this.opts.motion) return 0;
    if (this.controls.autoRotate || this.liveRings.length > 0 || this.reticle.visible) return 60;
    return 20;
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
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.width = w;
    this.height = h;
    this.cacheRect();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    // Reduced-res bloom mip chain saves ~5x GPU fill-rate and VRAM with identically smooth glow.
    this.bloom.setSize(Math.max(1, Math.round(w * 0.65)), Math.max(1, Math.round(h * 0.65)));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.forceHudSync = true;
    this.requestRender();
  }

  private readonly frame = () => {
    this.raf = 0;
    if (!this.canRun()) return;
    if (!this.host.isConnected || this.host.offsetParent === null) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }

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

    if (this.fly) {
      const p = Math.min(1, (now - this.fly.t0) / this.fly.dur);
      const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      this.camera.position.lerpVectors(this.fly.from, this.fly.to, ease);
      this.controls.target.lerpVectors(this.fly.tFrom, this.fly.tTo, ease);
      if (p >= 1) this.fly = null;
    }

    this.controls.update(dtSec);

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

    this.filigreeMat.uniforms.uOpacity!.value = (this.filigreeMat.userData.baseOpacity as number) * shellScale;
    this.cortexMat.uniforms.uOpacity!.value = (this.cortexMat.userData.baseOpacity as number) * shellScale;
    this.plexusMat.uniforms.uOpacity!.value = (this.plexusMat.userData.baseOpacity as number) * shellScale;
    this.subcorticalMat.uniforms.uOpacity!.value = (this.subcorticalMat.userData.baseOpacity as number) * shellScale;
    this.veilMat.uniforms.uOpacity!.value = 0.055 * shellScale;
    this.starMat.uniforms.uOpacity!.value = 0.85 * shellScale;
    this.starMat.uniforms.uTime!.value = motion ? t : 0;

    const ccBoost = this.visual.lens === 'bridges' || this.visual.activeBridgeNodes ? 2.4 : 0.85;
    this.corpusMat.uniforms.uOpacity!.value =
      (this.corpusMat.userData.baseOpacity as number) * ccBoost * Math.min(1, zoomFade + 0.2);

    if (this.edgeMat) {
      this.edgeMat.uniforms.uTime!.value = motion ? t : 0;
      const surgeLeft = Math.max(0, (this.surgeUntil - now) / 2000);
      this.edgeMat.uniforms.uSurge!.value = surgeLeft;
    }

    if (this.reticle.visible) {
      this.reticle.quaternion.copy(this.camera.quaternion);
      if (motion) {
        this.reticleInner.rotation.z = t * 0.75;
        this.reticleOuter.rotation.z = -t * 0.45;
      }
    }

    const L = this.layout;
    if (L && this.liveRings.length > 0) {
      for (const r of this.liveRings) {
        const n = L.nodes[r.nodeIdx]!;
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
        w.mesh.scale.setScalar(w.baseR * (1.05 + ease * 2.4));
        (w.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - ease) * 0.45;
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
