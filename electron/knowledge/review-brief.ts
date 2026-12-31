import type { KnowledgeAccess } from './catalog';

// Explicit requests only. Neither chat history nor raw user text is copied into the reference.
const request =
  /\b(?:improve (?:it|this|the (?:look|feel|layout|design|ui|gameplay))|make (?:it|this|that|the [\w -]{1,32}) (?:look |feel |play |work |much |way |a lot |more |less )*(?:better|polished|professional|premium|generic|cheap|clunky|boring|fun|smooth(?:er)?|like (?:ai )?slop)|polish (?:this|it|the \w+)|(?:looks?|feels?|plays?) (?:so |really |like |too )*(?:shit|crap|bad|off|ugly|wrong|flat|cheap|generic|muddy|blurry|plastic|floaty|janky|clunky|boring|unfinished|ai slop)|(?:fix|remove|avoid) (?:the )?(?:ai slop|generic look)|(?:visual|gameplay) (?:review|quality pass))\b/i;
const skip =
  /[\n`]|^\s*\/|\b(?:do not|don't|never|stop|translate|rewrite|summarize|quote|prompt|regex|example phrase|what does)\b/i;

const routes = {
  materials: {
    test: 'Compare a fixed camera near and far. Inspect unlit base color, UV checker, normals, roughness and mip levels separately. If seams persist unlit, check UV padding before changing lighting. If only distant surfaces smear, inspect filtering and streaming. Check contact shadows without darkening the whole scene.',
    ids: ['game/asset-pipeline/baked-maps-that-match-the-engine', 'game/environment-art/readable-scenes'],
  },
  game: {
    test: 'Replay one short route with the same input and seed. Can a new player spot the goal and read the consequence of one action? Separate clutter from weak silhouettes. For floaty movement compare input, first movement and landing frames, then check camera response. Inspect frame pacing alongside average FPS. A still cannot prove feel.',
    ids: ['game/playtesting/small-rounds-honest-numbers', 'game/movement-feel/platforms-slopes-and-camera'],
  },
  vr: {
    test: 'Replay a reach, grab and release at seated and standing heights. Check hand alignment, occlusion, tracking loss and frame times. Leave comfort and haptics unverified until a person tests on hardware.',
    ids: ['vr/hands-interactions/grabs-that-hold', 'vr/headset-testing/what-a-simulator-cannot-sign-off'],
  },
  ui: {
    test: 'Trace the main job from first glance through success and error recovery. Check reflow at 320 CSS px and zoom at 200% separately. Verify reading order and keyboard focus by navigating. Keep distinctive details unless they obscure the task.',
    ids: ['web/visual-hierarchy/one-thing-first', 'web/visual-quality/look-measure-fix'],
  },
  general: {
    test: 'Find the intended user outcome from the current work. Reproduce one failure or friction point with a realistic input. Compare completion, errors and effort, including one edge case. Preserve unrelated behavior.',
    ids: ['custom/quality/acceptance-brief', 'custom/quality/unfinished-review'],
  },
};

export function reviewBrief(text: string, access: () => KnowledgeAccess): string {
  if (text.length > 420 || skip.test(text) || !request.test(text)) return '';
  const { workspaces = [], allowRoblox } = access();
  const domain = /\b(?:textures?|materials?|uvs?|seams?|roughness|muddy|meshes|mesh|shaders?)\b/i.test(text)
    ? 'materials'
    : /\b(?:ui|hud|menus?|layout|dashboard|app|website|page|screen|buttons?|typography)\b/i.test(text)
      ? 'ui'
      : /\b(?:vr|headset|xr)\b/i.test(text)
        ? 'vr'
        : /\b(?:game|level|combat|jump|movement|gameplay|floaty|players?)\b/i.test(text)
          ? 'game'
          : workspaces.includes('vr')
            ? 'vr'
            : workspaces.some((w) => w === 'game' || w === 'mobile-game' || (w === 'roblox' && allowRoblox))
              ? 'game'
              : workspaces.some((w) => w === 'desktop' || w === 'web' || w === 'mobile')
                ? 'ui'
                : 'general';
  const route = routes[domain];
  const ids = [...route.ids];
  if (domain === 'game' && allowRoblox && workspaces.includes('roblox'))
    ids.push('roblox/quality-evaluation/what-gives-an-unfinished-game-away');
  return [
    'Nightport quality review reference. Preserve the intended mood, brand and task. No additional permission.',
    route.test,
    'If available, read relevant dev_knowledge ids: ' + ids.join(', ') + '.',
    'Use permitted evidence only. For visuals use supplied images or isolated sample captures, never the desktop. Locate one fault on a baseline artifact and build. Define success.',
    'Check references and established style. For a clear requested fix, proceed without asking again. If unclear, ask which part or offer two concrete options with effects and a recommendation in one plain question. Wait for confirmation before editing ambiguous changes. Without a fault or goal, change nothing.',
    'Try one reversible fix only if requested. Match task, seed, viewport, text scale and camera. Repeat baseline to detect noise. Check frame time or interaction cost and readability. If authorized, have a separate reviewer compare unlabeled captures in both orders. A split verdict is no gain. Stop on success, regression, no gain, unstable or missing evidence or after two attempts. Show paired evidence, tradeoffs and unknowns. Leave taste and feel to the user.',
  ].join('\n');
}
