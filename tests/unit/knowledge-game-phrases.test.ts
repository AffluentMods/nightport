// The first words of a line in asked.ts say what its guide solves the way people say it. For 35 game, phone game and VR
// guides they once stood one line too early: controller words with the save files, haptics with the grip pose, and the
// text "undefined" in the last line. These tests hold each phrase to its own guide.
import { describe, expect, it } from 'vitest';
import { ASKED } from '../../electron/knowledge/asked';
import { bundledKnowledge, workspaceOf } from '../../electron/knowledge/catalog';
import { searchKnowledge } from '../../electron/knowledge/retrieve';
import type { WorkspaceId } from '../../electron/shared/workspace';

/** In the order of asked.ts, so the line before is the one a shift would have given it to. */
const PHRASES: readonly (readonly [id: string, phrase: string])[] = [
  ['game/accessibility/options-people-need-most', 'deaf blind colours colors hard'],
  ['game/animation/feet-that-stay-on-the-ground', 'sliding floating sinking skating legs'],
  ['game/architecture/rules-apart-from-the-engine', 'tangled spaghetti decouple logic rewrite'],
  ['game/asset-pipeline/check-models-at-the-door', 'blender importing tiny giant backwards'],
  ['game/audio/important-sounds-always-heard', 'quiet loud footsteps voices drowned'],
  ['game/combat/hits-that-always-land-once', 'sword twice missed swings enemy'],
  ['game/core-loop/goals-at-three-lengths', 'boring addictive fun purpose why'],
  ['game/enemy-ai-navigation/agents-that-dont-get-stuck', 'npc stuck wall chasing crowd'],
  ['game/engine-godot/exports-stutter-and-threads', 'godot lag hitch frozen loading'],
  ['game/engine-godot/scenes-signals-and-types', 'godot nodes messy connections communicate'],
  ['game/engine-unity/assemblies-assets-and-draws', 'unity batches drawcalls slowdown rebuild'],
  ['game/engine-unity/no-garbage-no-leftovers', 'unity leaks spikes pooled cleanup'],
  ['game/engine-unreal/loading-validation-and-builds', 'unreal cooker packaged missing references'],
  ['game/engine-unreal/where-code-lives-and-input', 'unreal blueprints bindings keys ue5'],
  ['game/environment-art/readable-scenes', 'muddy bland empty busy palette'],
  ['game/level-design/lead-the-player-and-prove-the-way', 'lost landmarks paths directions signpost'],
  ['game/movement-feel/physics-that-stays-stable', 'physics tunneling falling jitter bouncing'],
  ['game/movement-feel/platforms-slopes-and-camera', 'moving platforms hills shaking camera'],
  ['game/movement-feel/same-jump-at-every-frame-rate', 'jump height inconsistent fps gravity'],
  ['game/multiplayer-netcode/fair-with-high-ping', 'lagging rubberband teleport prediction delay'],
  ['game/narrative-quests/finish-in-any-order', 'quest softlock skipped dialogue missing'],
  ['game/performance/read-frames-not-averages', 'choppy stutters hitch profiler lag'],
  ['game/playtesting/small-rounds-honest-numbers', 'friends strangers opinions confused watching'],
  ['game/procedural-generation/dungeons-that-can-be-finished', 'random maze unreachable door seed'],
  ['game/progression-economy/simulate-before-shipping', 'grind inflation coins balance rewards'],
  ['game/release/gates-patches-and-ratings', 'release checklist rollback store review'],
  ['game/save-systems/survive-a-crash', 'corrupted progress lost backup recovery'],
  ['game/ui-hud/every-menu-by-controller', 'gamepad navigation stuck focus menu'],
  ['game/vfx-shaders/effects-on-a-budget', 'particles expensive smoke explosion fps'],
  ['mobile-game/app-size-loading/play-while-it-loads', 'download loading startup waiting storage'],
  ['mobile-game/device-tiers/measure-dont-guess', 'cheap phones tier benchmark settings'],
  ['mobile-game/interruptions/a-call-in-the-middle', 'incoming call background resume suspended'],
  ['mobile-game/live-operations/events-you-can-take-back', 'seasonal event rollback bad config'],
  ['mobile-game/monetization-policy/honest-odds-and-safe-purchases', 'loot boxes purchases odds refund'],
  ['mobile-game/screen-fit/every-shape-of-screen', 'notch cutout tablet clipped buttons'],
  ['mobile-game/session-design/short-visits-good-returns', 'short sessions return daily commute'],
  ['mobile-game/thermal-battery/step-down-before-throttling', 'hot warm phone overheating slows battery'],
  ['mobile-game/touch-controls/thumbs-and-floating-sticks', 'joystick thumb accidental taps'],
  ['vr/accessibility/seated-one-handed-and-heard', 'seated wheelchair reach handed captions'],
  ['vr/augmented-reality/things-that-stay-in-place', 'drifting anchors camera floats'],
  ['vr/comfort-locomotion/turning-teleport-and-vignette', 'dizzy nausea sick teleport turning'],
  ['vr/hands-interactions/grabs-that-hold', 'pickup drops slippery grabbing'],
  ['vr/headset-testing/replay-what-hands-did', 'headset tracking playback reproduce'],
  ['vr/input-mapping/actions-instead-of-buttons', 'controller bindings portability openxr'],
  ['vr/play-space-safety/nothing-out-of-reach', 'boundaries guardian walls collision'],
  ['vr/social-presence/people-near-you', 'personal space avatars harassment mute'],
  ['vr/spatial-audio/sounds-with-a-place', 'directional sound footsteps voices'],
  ['vr/spatial-ui/readable-at-any-distance', 'blurry text panels reading distance'],
  ['vr/standalone-performance/a-budget-for-every-frame', 'quest fps missed frames spikes'],
  ['vr/store-requirements/pause-focus-and-quit', 'suspend resume removed headset'],
  ['vr/comfort-locomotion/where-the-floor-is', 'floor too tall height reset'],
  ['vr/spatial-ui/sharp-panels-as-layers', 'fuzzy menus overlays text'],
  ['vr/standalone-performance/see-through-surfaces-and-tiles', 'transparent glass fillrate overdraw'],
  ['vr/input-mapping/hold-with-grip-point-with-aim', 'laser pointing wrong wrist orientation'],
  ['vr/hands-interactions/short-pulses-that-mean-something', 'buzz rumble vibration feedback'],
  ['vr/hands-interactions/holsters-that-follow-the-body', 'belt inventory waist bending'],
  ['vr/official-sources/which-page-settles-it', 'docs outdated broken links standards'],
];
const NOW = new Date('2026-12-30T12:00:00Z');
const catalog = bundledKnowledge();
const top = (query: string, workspaces: WorkspaceId[]) =>
  searchKnowledge(catalog, { query, limit: 5 }, { allowRoblox: false, workspaces }, NOW).hits.map((h) => h.id);
const own = (id: string) => workspaceOf(catalog.entries.get(id)!);

describe('the everyday phrase of each game and VR guide', () => {
  it('covers one unbroken stretch of the list', () => {
    const ids = Object.keys(ASKED);
    const at = ids.indexOf(PHRASES[0]![0]);
    expect(PHRASES).toHaveLength(57);
    expect(PHRASES.map(([id]) => id)).toEqual(ids.slice(at, at + PHRASES.length));
  });

  it.each(PHRASES)('%s is asked for with "%s"', (id, phrase) => {
    const has = new Set(ASKED[id]!.split(' '));
    expect(phrase.split(' ').filter((w) => !has.has(w))).toEqual([]);
  });

  it('is not at home in the line before or after it', () => {
    const shared = PHRASES.flatMap(([, phrase], i) =>
      [PHRASES[i - 1], PHRASES[i + 1]].flatMap((near) => {
        if (!near) return [];
        const there = new Set(ASKED[near[0]]!.split(' '));
        const words = phrase.split(' ');
        return words.filter((w) => there.has(w)).length > words.length / 2 ? [`${phrase}: ${near[0]}`] : [];
      }),
    );
    expect(shared).toEqual([]);
  });

  it('leads to its guide', () => {
    const lost = PHRASES.filter(
      ([id, phrase]) =>
        !top(phrase, [own(id)])
          .slice(0, 3)
          .includes(id),
    );
    expect(lost).toEqual([]);
  });

  it('has no word that a program left there', () => {
    for (const [id] of PHRASES) expect(ASKED[id], id).not.toMatch(/\b(?:undefined|null|nan|object object)\b/i);
    for (const [id, words] of Object.entries(ASKED)) expect(words, id).not.toMatch(/^undefined\b/);
  });
});

describe('questions the shift sent the wrong way', () => {
  it.each([
    ['gamepad gets stuck in the pause menu, focus is gone', 'game', 'game/ui-hud/every-menu-by-controller'],
    ['laser comes out of my wrist at the wrong angle', 'vr', 'vr/input-mapping/hold-with-grip-point-with-aim'],
    [
      'too much transparent glass and smoke, overdraw in the headset',
      'vr',
      'vr/standalone-performance/see-through-surfaces-and-tiles',
    ],
    [
      'nausea when turning with the stick while the hud shakes',
      'vr',
      'vr/comfort-locomotion/turning-teleport-and-vignette',
    ],
    // Asked of two guides that are part of these now.
    [
      'dizzy turning with the stick and the head locked HUD jitters in vr',
      'vr',
      'vr/comfort-locomotion/turning-teleport-and-vignette',
    ],
    [
      'thumbstick turning makes players sick and the hud shakes when I look around',
      'vr',
      'vr/comfort-locomotion/turning-teleport-and-vignette',
    ],
    [
      'mobile game thermal step down from measured getThermalHeadroomThresholds instead of fixed limits',
      'mobile-game',
      'mobile-game/thermal-battery/step-down-before-throttling',
    ],
    [
      'phone still overheats on some models with hardcoded thermal cutoffs',
      'mobile-game',
      'mobile-game/thermal-battery/step-down-before-throttling',
    ],
    ['footsteps and voices are not directional', 'vr', 'vr/spatial-audio/sounds-with-a-place'],
    ['the rumble is a constant buzz', 'vr', 'vr/hands-interactions/short-pulses-that-mean-something'],
    ['reaching for the belt at my waist without bending', 'vr', 'vr/hands-interactions/holsters-that-follow-the-body'],
    ['refund for loot boxes', 'mobile-game', 'mobile-game/monetization-policy/honest-odds-and-safe-purchases'],
  ] as const)('%s', (query, workspace, id) => {
    expect(top(query, [workspace])[0]).toBe(id);
  });

  it('volume and mute stay with the sound of the game, and harassment with the people in VR', () => {
    expect(top('volume slider and mute for music and voices', ['game'])[0]).toBe(
      'game/audio/important-sounds-always-heard',
    );
    expect(top('mute a stranger who comes too close', ['vr'])[0]).toBe('vr/social-presence/people-near-you');
  });
});
