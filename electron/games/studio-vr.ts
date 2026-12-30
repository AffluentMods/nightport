// Opt-in VR and standalone headset guidance for relevant projects, grounded in official OpenXR,
// Epic Games (Unreal Engine) and Meta Horizon OS documentation with explicit version limits.
// Packs stay short (< 500 chars) for lean session prompts; full topic records, source links and
// version limits are retrieved on demand through vrPackTopics / vrPackSources. Chats read the same matter at length in the
// knowledge library (electron/knowledge/packs): each topic names its guide there. No Electron imports.
import { closeSync, lstatSync, openSync, opendirSync, readSync } from 'node:fs';
import path from 'node:path';
import type { FoundGame } from './detect';
import type { StudioRoleId } from '../shared/game-studio';
import type { WorkspaceId } from '../shared/workspace';

export const VR_PACK_IDS = ['vr:comfort-stereo', 'vr:standalone-perf', 'vr:controls'] as const;
export type VrPackId = (typeof VR_PACK_IDS)[number];

export interface VrSource {
  id: string;
  publisher: 'OpenXR' | 'Epic' | 'Meta';
  title: string;
  url: string;
  /** What the page says about its own age: its version or its day of change. */
  edition: string;
  /** The day someone last read the page and compared it with what is said here. */
  checked: string;
  /** Exact API/platform version boundary and caveats. */
  versionLimit: string;
}

export interface VrTopic {
  id: string;
  packId: VrPackId;
  /** The guide in the knowledge library that says the same at length, with a worked example. */
  knowledge: string;
  title: string;
  guidance: string;
  skill: 'vr-interactions' | 'headset-speed' | null;
  versionLimit: string;
  sourceIds: readonly string[];
}

export interface VrStudioPack {
  id: VrPackId;
  title: string;
  engine: null;
  role: null;
  workspace: WorkspaceId;
  roles: readonly StudioRoleId[];
  optIn: true;
  version: number;
  news: string;
  body: string;
  sources: readonly VrSource[];
}

export interface VrSignal {
  signal: string;
  file: string;
}

export const VR_SOURCES: readonly VrSource[] = [
  {
    id: 'openxr-core',
    publisher: 'OpenXR',
    title: 'OpenXR 1.1 Specification (xrLocateViews, XrCompositionLayerQuad, grip/aim poses, xrApplyHapticFeedback)',
    url: 'https://registry.khronos.org/OpenXR/specs/1.1/html/xrspec.html',
    edition: 'OpenXR 1.1.67',
    checked: '2026-12-29',
    versionLimit:
      'OpenXR 1.0 and 1.1 core. STAGE space is optional, and a runtime that has it may still be unable to locate it until the user sets up a play space; LOCAL is always there, LOCAL_FLOOR only from 1.1.',
  },
  {
    id: 'epic-openxr',
    publisher: 'Epic',
    title: 'Developing for Head-Mounted Experiences with OpenXR in Unreal Engine',
    url: 'https://dev.epicgames.com/documentation/en-us/unreal-engine/developing-for-headmounted-experiences-with-openxr-in-unreal-engine',
    edition: 'Unreal Engine 5.9 documentation, undated',
    checked: '2026-12-29',
    versionLimit:
      'Unreal Engine 5.x OpenXR plugin; action bindings and controller interaction profiles can differ across engine minor versions and runtimes.',
  },
  {
    id: 'epic-stereo-layers',
    publisher: 'Epic',
    title: 'OpenXR Stereo Layers Overview in Unreal Engine',
    url: 'https://dev.epicgames.com/documentation/en-us/unreal-engine/openxr-stero-layers-overview-in-unreal-engine',
    edition: 'Unreal Engine 5.9 documentation, undated',
    checked: '2026-12-29',
    versionLimit:
      'Unreal Engine 5.x OpenXR Stereo Layers: quads work on every OpenXR runtime, other shapes only on some; Supports Depth does nothing under OpenXR, and layers do not show in the desktop VR Preview.',
  },
  {
    id: 'epic-xr-best',
    publisher: 'Epic',
    title: 'XR Best Practices in Unreal Engine',
    url: 'https://dev.epicgames.com/documentation/en-us/unreal-engine/xr-best-practices-in-unreal-engine',
    edition: 'Unreal Engine 5.9 documentation, undated',
    checked: '2026-12-29',
    versionLimit:
      'Unreal Engine 5.x XR; Forward Shading, MSAA and Instanced Stereo settings differ between PCVR and standalone Android targets.',
  },
  {
    id: 'epic-vr-perf',
    publisher: 'Epic',
    title: 'XR Performance Features in Unreal Engine',
    url: 'https://dev.epicgames.com/documentation/en-us/unreal-engine/xr-performance-features-in-unreal-engine',
    edition: 'Unreal Engine 5.9 documentation, undated',
    checked: '2026-12-29',
    versionLimit:
      'Unreal Engine 5.x XR; foveation by variable rate shading needs DirectX 12 with Tier 2, Vulkan with fragment shading rate, or a Quest, and does not work together with DLSS.',
  },
  {
    id: 'epic-mobile-render',
    publisher: 'Epic',
    title: 'Mobile Rendering Features in Unreal Engine',
    url: 'https://dev.epicgames.com/documentation/en-us/unreal-engine/mobile-rendering-features-in-unreal-engine',
    edition: 'Unreal Engine 5.9 documentation, undated',
    checked: '2026-12-29',
    versionLimit:
      'Unreal Engine 5.x Mobile Forward Shading (Vulkan/Android standalone headsets); deferred passes and heavy post-process are costly on TBDR GPUs.',
  },
  {
    id: 'meta-comfort',
    publisher: 'Meta',
    title: 'Comfort (Meta Horizon OS design guide)',
    url: 'https://developers.meta.com/vr/design/comfort/',
    edition: 'Updated 2025-12-17',
    checked: '2026-12-29',
    versionLimit:
      'Meta Horizon OS (Quest 2, 3 and 3S); comfort criteria and vignette feel still require live human headset review.',
  },
  {
    id: 'meta-unreal-perf',
    publisher: 'Meta',
    title: 'Optimize your app for Meta VR Glasses (Unreal)',
    url: 'https://developers.meta.com/vr/documentation/unreal/optimize-performance/',
    edition: 'Updated 2026-10-15',
    checked: '2026-12-29',
    versionLimit:
      'Meta Horizon OS on Quest 2/3/3S. The store floor is VRC.Quest.Performance.1: 60 frames per second or more, at the refresh rate the app asks for. How long a headset takes to warm up is not on the page: measure it.',
  },
  {
    id: 'meta-vulkan-msaa',
    publisher: 'Meta',
    title: 'Multisample Anti-Aliasing Analysis (Meta Horizon OS, native Android)',
    url: 'https://developers.meta.com/vr/documentation/native/android/mobile-msaa-analysis/',
    edition: 'Updated 2026-11-04',
    checked: '2026-12-29',
    versionLimit:
      'Meta Quest Adreno tile-based GPUs; do not exceed 4x MSAA. Its millisecond figures are from its own test scene: measure yours in a packaged build.',
  },
];

const SOURCE_BY_ID = new Map(VR_SOURCES.map((s) => [s.id, s]));

export const VR_TOPICS: readonly VrTopic[] = [
  {
    id: 'tracked-hmd-pose',
    packId: 'vr:comfort-stereo',
    knowledge: 'vr/comfort-locomotion/where-the-floor-is',
    title: 'Tracked HMD pose and reference space',
    guidance:
      'Read per-eye poses and FOV from xrLocateViews at predictedDisplayTime relative to XR_REFERENCE_SPACE_TYPE_STAGE, with LOCAL_FLOOR or LOCAL as the fallback where stage is missing or not located. Let only the tracked head move or tilt the camera.',
    skill: 'headset-speed',
    versionLimit: 'OpenXR 1.0/1.1 core and Unreal Engine 5.x OpenXR.',
    sourceIds: ['openxr-core', 'epic-openxr', 'epic-xr-best'],
  },
  {
    id: 'comfort-vignette',
    packId: 'vr:comfort-stereo',
    knowledge: 'vr/comfort-locomotion/turning-teleport-and-vignette',
    title: 'Comfort invariants and centered vignette',
    guidance:
      'Center degree-based comfort vignettes on the tracked HMD/eye view rather than raw UV offsets so tunnel masking stays aligned across headsets. Pair smooth locomotion with snap-turn or teleport options and keep the horizon level.',
    skill: 'headset-speed',
    versionLimit: 'Meta Horizon OS comfort guidelines and Unreal Engine 5.x XR.',
    sourceIds: ['meta-comfort', 'epic-xr-best'],
  },
  {
    id: 'stereo-overlays',
    packId: 'vr:comfort-stereo',
    knowledge: 'vr/spatial-ui/sharp-panels-as-layers',
    title: 'Stereo compositor overlays',
    guidance:
      'Render crisp HUD panels, text and reticles via OpenXR XrCompositionLayerQuad or UE UStereoLayerComponent so the runtime composites them at native resolution without post-process blur. Layers draw over the scene whatever is nearer, so keep the space in front of them clear.',
    skill: null,
    versionLimit: 'OpenXR 1.0/1.1 core and Unreal Engine 5.x OpenXR Stereo Layers.',
    sourceIds: ['openxr-core', 'epic-stereo-layers'],
  },
  {
    id: 'standalone-budgets',
    packId: 'vr:standalone-perf',
    knowledge: 'vr/standalone-performance/a-budget-for-every-frame',
    title: 'Standalone thermal and frame budgets',
    guidance:
      'Stay inside 13.9 ms at 72 Hz or 11.1 ms at 90 Hz across CPU, GPU and compositor at sustained nominal Quest thermal levels (measured warm, not in cold bursts). Use Vulkan Mobile Forward Shading, up to 4x MSAA (never TAA smearing), dynamic resolution and FFR.',
    skill: 'headset-speed',
    versionLimit: 'Meta Horizon OS (Quest 2/3/3S) and Unreal Engine 5.x Mobile Forward/XR.',
    sourceIds: ['meta-unreal-perf', 'meta-vulkan-msaa', 'epic-vr-perf', 'epic-mobile-render'],
  },
  {
    id: 'translucent-overdraw',
    packId: 'vr:standalone-perf',
    knowledge: 'vr/standalone-performance/see-through-surfaces-and-tiles',
    title: 'Translucent overdraw on tile-based GPUs',
    guidance:
      'Minimize overlapping translucent shaders, stacked alpha particles and full-screen post-process passes on Adreno tile-based GPUs to avoid GMEM/fill-rate stalls. Verify draw calls and fragment cost in OVR Metrics and RenderDoc on device.',
    skill: 'headset-speed',
    versionLimit: 'Meta Quest Vulkan TBDR GPUs and Unreal Engine 5.x Mobile Forward.',
    sourceIds: ['meta-unreal-perf', 'meta-vulkan-msaa', 'epic-mobile-render'],
  },
  {
    id: 'grip-hysteresis',
    packId: 'vr:controls',
    knowledge: 'vr/hands-interactions/grabs-that-hold',
    title: 'Grip hysteresis and finger-curl fallback',
    guidance:
      'Reuse vr-interactions. Separate grip squeeze and release thresholds (hysteresis) and keep a fallback when finger-curl sensors are unavailable across /interaction_profiles/valve/index_controller and /interaction_profiles/oculus/touch_controller.',
    skill: 'vr-interactions',
    versionLimit: 'OpenXR 1.0/1.1 interaction profiles (Valve Index, Meta Touch).',
    sourceIds: ['openxr-core', 'epic-openxr'],
  },
  {
    id: 'controller-pitch',
    packId: 'vr:controls',
    knowledge: 'vr/input-mapping/hold-with-grip-point-with-aim',
    title: 'Controller aim vs grip pose and pitch offset',
    guidance:
      'Use /input/grip/pose for held palm attachments and /input/aim/pose for pointing rays or barrels, with a per-controller tunable pitch offset calibrated in both hands.',
    skill: 'vr-interactions',
    versionLimit: 'OpenXR 1.0/1.1 core pose spaces and Unreal Engine 5.x OpenXR input.',
    sourceIds: ['openxr-core', 'epic-openxr'],
  },
  {
    id: 'haptics',
    packId: 'vr:controls',
    knowledge: 'vr/hands-interactions/short-pulses-that-mean-something',
    title: 'Bounded controller haptics',
    guidance:
      'Drive distinct short pulses via xrApplyHapticFeedback (XrHapticVibration duration, frequency, amplitude) for targeting, grab, reload and impact without saturating actuators, and verify the experience with vibration disabled.',
    skill: 'vr-interactions',
    versionLimit: 'OpenXR 1.0/1.1 core action haptics.',
    sourceIds: ['openxr-core', 'epic-openxr'],
  },
  {
    id: 'holsters',
    packId: 'vr:controls',
    knowledge: 'vr/hands-interactions/holsters-that-follow-the-body',
    title: 'Body-relative holsters',
    guidance:
      'Anchor belt and chest holsters to HMD yaw decoupled from head pitch and roll, keep slots visible while leaning or sidestepping, and ensure snap-back leaves exactly one item per slot.',
    skill: 'vr-interactions',
    versionLimit: 'OpenXR 1.0/1.1 pose tracking and vr-interactions skill conventions.',
    sourceIds: ['openxr-core', 'meta-comfort'],
  },
  {
    id: 'manual-hardware-checks',
    packId: 'vr:comfort-stereo',
    knowledge: 'vr/headset-testing/replay-what-hands-did',
    title: 'Manual headset hardware checks',
    guidance:
      'Keep automated compiles and flatscreen tests separate from headset sign-off. Verify IPD/stereo convergence, vignette centering, grip release, controller pitch, holsters and warm standalone frame pacing on real hardware.',
    skill: 'vr-interactions',
    versionLimit: 'Applies to all PCVR and standalone headset builds; simulation cannot certify comfort.',
    sourceIds: ['meta-comfort', 'meta-unreal-perf', 'epic-xr-best'],
  },
];

const resolveSources = (ids: readonly string[]): VrSource[] =>
  [...new Set(ids)].flatMap((id) => {
    const s = SOURCE_BY_ID.get(id);
    return s ? [s] : [];
  });

const packSourcesFor = (packId: VrPackId): VrSource[] =>
  resolveSources(VR_TOPICS.filter((t) => t.packId === packId).flatMap((t) => t.sourceIds));

export const VR_STUDIO_PACKS: readonly VrStudioPack[] = [
  {
    id: 'vr:comfort-stereo',
    title: 'VR pose, comfort and stereo overlays',
    engine: null,
    role: null,
    workspace: 'vr',
    roles: ['studio-lead', 'xr', 'gameplay', 'world', 'ui-ux', 'vfx', 'reviewer', 'playtester'],
    optIn: true,
    version: 1,
    news: 'Opt-in OpenXR/UE/Meta guidance for tracked HMD pose, centered comfort vignette, stereo layers and headset checks.',
    body: 'Use tracked HMD pose from xrLocateViews in stage space (handle unsupported stage fallback) and never force, shake or tilt the camera. Center degree-based comfort vignettes on the tracked eye view with snap-turn or teleport options. Put crisp HUDs and reticles on OpenXR XrCompositionLayerQuad or UE UStereoLayerComponent stereo overlays without depth conflicts. Confirm stereo convergence, IPD and comfort manually in a real headset.',
    sources: packSourcesFor('vr:comfort-stereo'),
  },
  {
    id: 'vr:standalone-perf',
    title: 'Standalone headset budgets and overdraw',
    engine: null,
    role: null,
    workspace: 'vr',
    roles: ['studio-lead', 'xr', 'world', 'artist-3d', 'vfx', 'ui-ux', 'performance', 'reviewer', 'playtester'],
    optIn: true,
    version: 1,
    news: 'Opt-in Quest/standalone frame, thermal, Vulkan MSAA and translucent overdraw guidance (reuses headset-speed).',
    body: 'Reuse headset-speed. Budget CPU, GPU and compositor inside 13.9 ms (72 Hz) or 11.1 ms (90 Hz) at sustained nominal Quest thermal levels after 10+ minutes, not cold-start bursts. On mobile tile-based GPUs use Vulkan Mobile Forward with up to 4x MSAA (never TAA smearing) and dynamic resolution or FFR. Minimize translucent overdraw, stacked particles and full-screen post-process. Profile packaged warm builds on hardware with OVR Metrics or RenderDoc.',
    sources: packSourcesFor('vr:standalone-perf'),
  },
  {
    id: 'vr:controls',
    title: 'VR grips, pitch, haptics and holsters',
    engine: null,
    role: null,
    workspace: 'vr',
    roles: ['studio-lead', 'xr', 'gameplay', 'animator', 'ui-ux', 'reviewer', 'playtester'],
    optIn: true,
    version: 1,
    news: 'Opt-in OpenXR controller guidance for grip hysteresis, aim/grip pitch, haptics and holsters (reuses vr-interactions).',
    body: 'Reuse vr-interactions. Separate grip squeeze and release thresholds (hysteresis) with finger-curl fallback for Index and Touch controllers so noisy input never drops props. Distinguish OpenXR /input/grip/pose from /input/aim/pose with per-controller tunable pitch. Send short bounded xrApplyHapticFeedback pulses with vibration-off support. Anchor holsters to HMD yaw decoupled from head pitch/roll with single-item snap-back. Verify reach and feel on real controllers.',
    sources: packSourcesFor('vr:controls'),
  },
];

export function isVrPackId(id: string): id is VrPackId {
  return (VR_PACK_IDS as readonly string[]).includes(id);
}

export function vrPackTopics(packId: string): VrTopic[] {
  return VR_TOPICS.filter((t) => t.packId === packId);
}

export function vrPackSources(packId: string): VrSource[] {
  return isVrPackId(packId) ? packSourcesFor(packId) : [];
}

export function vrSourcesForPacks(packIds: readonly string[]): VrSource[] {
  const ids = packIds.flatMap((packId) => vrPackTopics(packId).flatMap((t) => t.sourceIds));
  return resolveSources(ids);
}

export function formatVrReference(packIds: readonly string[]): string {
  const topics = VR_TOPICS.filter((t) => packIds.includes(t.packId));
  if (!topics.length) return '';
  const sources = vrSourcesForPacks(packIds);
  return [
    ...topics.map((t) => `${t.title}: ${t.guidance} (${t.versionLimit}) Guide: ${t.knowledge}`),
    ...sources.map(
      (s) => `[${s.publisher}] ${s.title} - ${s.url} (${s.edition}, read ${s.checked}. ${s.versionLimit})`,
    ),
  ].join('\n');
}

const MAX_MANIFEST_BYTES = 131_072;
const MAX_DIR_ENTRIES = 256;
const UNREAL_VR_PLUGIN = /^(openxr|metaxr|oculusxr|steamvr|xrbase|vrexpansionplugin)/i;
const UNITY_VR_PACKAGES = [
  'com.unity.xr.openxr',
  'com.unity.xr.interaction.toolkit',
  'com.meta.xr.sdk.core',
  'com.meta.xr.sdk.all',
  'com.unity.xr.oculus',
  'com.unity.xr.management',
];
const WEB_VR_PACKAGES = ['@react-three/xr', 'openxr', 'webxr'];

function readBoundedFile(abs: string, denied?: (abs: string) => boolean): string | null {
  if (denied?.(abs)) return null;
  try {
    const st = lstatSync(abs);
    if (!st.isFile() || st.size > MAX_MANIFEST_BYTES) return null;
    const fd = openSync(abs, 'r');
    const buf = Buffer.alloc(st.size);
    try {
      readSync(fd, buf, 0, buf.length, 0);
    } finally {
      closeSync(fd);
    }
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

function listNames(dir: string): string[] {
  const out: string[] = [];
  try {
    const d = opendirSync(dir);
    try {
      for (let i = 0; i < MAX_DIR_ENTRIES; i++) {
        const e = d.readSync();
        if (!e) break;
        if (e.isFile() || e.isDirectory()) out.push(e.name);
      }
    } finally {
      d.closeSync();
    }
  } catch {
    return [];
  }
  return out;
}

function safeSubdir(root: string, name: string, denied?: (abs: string) => boolean): string | null {
  const dir = path.join(root, name);
  if (denied?.(dir)) return null;
  try {
    return lstatSync(dir).isDirectory() ? dir : null;
  } catch {
    return null;
  }
}

/** Parses Godot 4 project.godot [xr] section for openxr/enabled=true, ignoring comments and other sections. */
function godotOpenXrEnabled(text: string): boolean {
  let inXr = false;
  let enabled = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const section = /^\[([^\]]+)\]\s*(?:[;#].*)?$/.exec(line);
    if (section) {
      inXr = section[1]!.trim().toLowerCase() === 'xr';
      continue;
    }
    if (!inXr) continue;
    const match = /^openxr\/enabled\s*=\s*(true|false)(?:\s*(?:[;#].*)?)?$/i.exec(line);
    if (match) enabled = match[1]!.toLowerCase() === 'true';
  }
  return enabled;
}

/**
 * Bounded, read-only check for OpenXR/VR project metadata so existing game studios targeting
 * headsets can opt into VR guidance without forcing a workspace migration or loading project code.
 */
export function detectVrProject(root: string, game: FoundGame | null, denied?: (abs: string) => boolean): VrSignal[] {
  const found: VrSignal[] = [];
  const names = listNames(root);

  // Unreal: enabled XR/VR plugins in .uproject or local Plugins/ directory.
  if (!game || game.engine === 'unreal') {
    const uproject = names.find((n) => n.toLowerCase().endsWith('.uproject'));
    if (uproject) {
      const text = readBoundedFile(path.join(root, uproject), denied);
      if (text) {
        try {
          const parsed = JSON.parse(text) as { Plugins?: { Name?: unknown; Enabled?: unknown }[] };
          const plugin = (parsed.Plugins ?? []).find(
            (p) => typeof p?.Name === 'string' && p.Enabled !== false && UNREAL_VR_PLUGIN.test(p.Name),
          );
          if (plugin && typeof plugin.Name === 'string') {
            found.push({ signal: `Unreal plugin ${plugin.Name}`, file: uproject });
          }
        } catch {
          // Ignore malformed project JSON.
        }
      }
    }
    if (names.includes('Plugins')) {
      const pluginDir = safeSubdir(root, 'Plugins', denied);
      if (pluginDir) {
        const match = listNames(pluginDir).find((n) => UNREAL_VR_PLUGIN.test(n));
        if (match) found.push({ signal: `Unreal plugin folder ${match}`, file: `Plugins/${match}` });
      }
    }
  }

  // Unity: OpenXR or Meta XR package dependencies inside a real, non-denied Packages/ directory.
  if (!game || game.engine === 'unity') {
    const packagesDir = safeSubdir(root, 'Packages', denied);
    if (packagesDir) {
      const manifestRel = 'Packages/manifest.json';
      const text = readBoundedFile(path.join(packagesDir, 'manifest.json'), denied);
      if (text) {
        try {
          const parsed = JSON.parse(text) as { dependencies?: Record<string, unknown> };
          const deps = Object.keys(parsed.dependencies ?? {});
          const hit = deps.find((d) => UNITY_VR_PACKAGES.includes(d));
          if (hit) found.push({ signal: `Unity package ${hit}`, file: manifestRel });
        } catch {
          // Ignore malformed manifest.
        }
      }
    }
  }

  // Godot: OpenXR enabled in [xr] section of project.godot.
  if (!game || game.engine === 'godot') {
    const text = readBoundedFile(path.join(root, 'project.godot'), denied);
    if (text && godotOpenXrEnabled(text)) {
      found.push({ signal: 'Godot OpenXR enabled', file: 'project.godot' });
    }
  }

  // Web/JS XR packages.
  const pkgText = readBoundedFile(path.join(root, 'package.json'), denied);
  if (pkgText) {
    try {
      const parsed = JSON.parse(pkgText) as {
        dependencies?: Record<string, unknown>;
        devDependencies?: Record<string, unknown>;
      };
      const deps = Object.keys({ ...parsed.dependencies, ...parsed.devDependencies });
      const hit = deps.find((d) => WEB_VR_PACKAGES.includes(d));
      if (hit) found.push({ signal: `Package ${hit}`, file: 'package.json' });
    } catch {
      // Ignore malformed package.json.
    }
  }

  return found;
}
