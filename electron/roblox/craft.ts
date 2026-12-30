// © 2026 Affluent Labs LLC. All rights reserved.
// The craft layer of a Roblox project's knowledge vault: what "good" means here, and how a
// one-line ask becomes a brief someone can build and check. One short index (read first), then one
// card per topic, opened only when a brief names it. These are craft practice notes, not Roblox
// policy and not Studio runtime proofs. Files are written once when missing and never overwritten,
// so the team's and the owner's edits stay. No Electron imports.

/** Where the craft cards live, from the project repo's root. */
export const CRAFT_DIR = 'knowledge/agent/craft';
/** Where feature briefs are written, from the project repo's root. */
export const BRIEFS_DIR = 'docs/briefs';

/** When the craft cards were last reviewed against Roblox Creator Docs. */
const CRAFT_REVIEWED = '2026-12-28';

/** Frontmatter shared with the playbook's cards, followed by title and craft practice notice. */
const HEAD = (id: string, title: string, description: string, whenToUse: string, usesApi = true) =>
  [
    '---',
    `id: ${id}`,
    'type: craft-card',
    'domain: craft',
    'status: active',
    `last_verified: ${CRAFT_REVIEWED}`,
    'review_cycle_days: 180',
    `description: ${JSON.stringify(description)}`,
    `when_to_use: ${JSON.stringify(whenToUse)}`,
    ...(usesApi ? ['studio_verified: no'] : []),
    'tags:',
    '  - craft',
    '---',
    '',
    `# ${title}`,
    '',
    'Craft practice for this game, not Roblox policy. Numbers are starting values to tune in a playtest.',
    '',
    '',
  ].join('\n');

/** The limit shared by every API-referencing craft card. */
const COMMON_LIMIT =
  '- Roblox API names come from Roblox Creator Docs, not from a Studio runtime test (`studio_verified: no`): confirm exact signatures in Creator Docs and test in an isolated place before relying on them.';

const INDEX = `---
id: CRAFT-00
type: moc
domain: craft
status: active
last_verified: ${CRAFT_REVIEWED}
review_cycle_days: 180
description: "Index of the craft cards: what finished looks like, and one card per kind of feature."
when_to_use: "Open first for any feature a player sees, hears or feels, then open only the cards it needs."
tags:
  - craft
  - moc
---

# Craft index

Read this file first, then open only the cards a task needs. One line per card.

- [quality-bar](quality-bar.md): what counts as finished here. Applies to every task. Read it once per chat.
- [feature-brief](feature-brief.md): the template that turns a one-line ask into a brief the owner approves. Use it for anything a player sees or feels.
- [animation](animation.md): character animation, procedural motion, and which one a request needs. Open before any "animate" task.
- [cutscenes-and-intros](cutscenes-and-intros.md): camera, timing, skip, and handing control back. Open for intros, reveals, and boss entrances.
- [boss-fights](boss-fights.md): phases, telegraphs, fairness, and the entrance and defeat moments.
- [vfx-and-feedback](vfx-and-feedback.md): hit feedback, particles, light, camera shake, and restraint.
- [ui-polish](ui-polish.md): motion, states, and spacing for menus and HUD.
- [sound](sound.md): what every interaction needs to sound finished, and what to do without audio assets.

The owner's own taste and limits live in \`knowledge/human/\` (read-only for models) and win over anything here.
`;

const QUALITY_BAR = `${HEAD('CRAFT-01', 'Quality bar', 'Running is not finished: no placeholders, nothing that snaps, no skipped beats, every action answered.', 'Every task, once per chat, and before handing in any build a player will see.', false)}## The rule

Running is not finished. A feature is finished when a new player would not notice it was made in a hurry.

## Traps

What "crude" means: fail any of these.

- A placeholder left in: default grey parts, default font, "TODO", a print where feedback should be.
- Motion that snaps. Anything that moves, appears, or disappears on screen eases in and out unless the brief says it snaps.
- A beat from the brief that was skipped or merged into another to save time.
- An action with no response: every player action gets something seen and something heard within a tenth of a second.
- One state only. Buttons have rest, hover, pressed, and disabled. Enemies have idle, warning, attack, and hurt.
- Works on the builder's screen only. Check a small phone screen and a wide monitor.
- A requested character animation replaced by a tween of the whole model, without saying so.

## What to do when the bar can't be met

Say it, in the hand-in, in one line per gap: what is missing, why, and what the owner would need to supply (an animation, a sound, a model). Never ship a quiet substitute and call the task done.

## Scope and polish are different things

Small scope is good: fewer features, each one finished. Cutting a feature goes on the Later list. Cutting the polish of a feature that stays is not allowed.

## Limits

- The owner's own bar (\`knowledge/human/quality-bar.md\`) wins over this card.
- This card says what finished looks like, not how to build it: the other craft cards and the playbook do that.

## Review checklist

- [ ] Played start to end twice: once watching only the camera and timing, once clicking everything too fast.
- [ ] A screenshot at each beat of the brief.
- [ ] None of the traps above.
- [ ] Every gap is named in the hand-in, with what the owner would need to supply.
`;

const FEATURE_BRIEF = `${HEAD('CRAFT-02', 'Feature brief', 'A one-page brief, approved by the owner before any code, so the builder has nothing to guess.', 'The owner asks in a line or two for anything a player sees or feels: an intro, a boss, a shop, an ability, a menu.', false)}## Why

A one-line ask ("add a boss intro") gets the cheapest thing that technically answers it. The brief is the long version of the ask, written before any code, so the owner approves the picture and the builder has nothing to guess.

## How

1. Read \`knowledge/human/vision.md\`, \`style.md\` and \`quality-bar.md\`, and the craft cards for this kind of feature.
2. If the ask leaves a real choice open (tone, length, who sees it), ask the owner up to three short questions. Otherwise decide and say what you decided.
3. Write the brief to \`docs/briefs/<short-name>.md\` with the sections below. Keep it to one page.
4. Hand it in as a deliverable. Nobody builds until it is approved.

## Sections

- Ask: the owner's words, unchanged.
- The moment: three to five sentences on what the player sees, hears and feels, start to end, written as if describing a finished game.
- Beats: a numbered list. Each beat has a time (seconds from start), what the camera does, what moves, what sound plays, and what the player can do.
- Look and sound: colours, light, materials, type, and audio tone, tied to \`style.md\`.
- Needs from the owner: every asset that can't be made in code (a keyframed animation, a sound, a model), with what happens if it isn't supplied.
- Craft cards: the cards the builder must open.
- Done means: a checklist a playtester can mark pass or fail by watching. Each line is something visible or audible, never "code is clean".
- Do not: the shortcuts that would ruin it (snapping camera, no skip button, placeholder text).
- Later: good ideas left out of this version.

## Example of one beat

3. 2.5s to 4.0s. Camera: pushes in from 40 to 18 studs on the boss's head, eased out. Moves: the boss raises its arm (animation "Roar" from the owner, or the procedural arm raise if none). Sound: low rumble rising, then the roar on 3.2s. Player: movement locked, Skip button visible.

## Traps

- Building before the brief is approved.
- A Done means line nobody can check by watching ("smooth", "polished", "code is clean").
- Leaving out what the owner must supply, so the build quietly fakes it.

## Limits

- A brief describes one feature. A whole game starts from the design doc, not a brief.

## Review checklist

- [ ] Someone who has not read the rest could mark every Done means line by watching the game.
- [ ] Every asset code can't make is under Needs from the owner.
- [ ] The brief fits on one page and names the craft cards to open.
`;

const ANIMATION = `${HEAD('CRAFT-03', 'Animation', 'Tell a character animation (keyframes, owner supplies) from procedural motion (code), and make either look made, not cheap.', 'Any task that says animate, animation, emote, attack, idle or walk, or moves a part, a door, a camera or a creature.')}## First decide which kind it is

1. Character animation: a rig (R15 or a custom rig) moving its limbs. This is keyframe data made in Studio's Animation Editor or imported, published as an Animation asset with an id. It cannot be written as a text file in this repo.
2. Procedural motion: code moves things. Tweens, CFrame maths each frame, springs. This covers doors, platforms, pickups, UI, cameras, simple creature bobbing, and can add life on top of a character animation.

If the ask is kind 1, the brief must list the animation under "Needs from the owner" (the owner makes or supplies it and gives the asset id), or name an animation the game already has. Faking a character animation by tweening the whole model is a fail unless the owner chose that in the brief.

## Playing a character animation

- Load through the Animator inside the Humanoid or AnimationController (\`Animator:LoadAnimation\`), keep the returned track, and reuse it. Do not load a new track on every use, and never use the old \`Humanoid:LoadAnimation\`.
- Set the track's Priority so an attack wins over movement, and movement over idle.
- Use fade times on Play and Stop so poses blend. A hard cut reads as a glitch.
- Time gameplay to the animation, not the other way round: put markers in the animation and listen with \`GetMarkerReachedSignal\` for the frame a hit lands or a footstep sounds.
- An animation only loads in a live game if the asset belongs to the game's owner (the user or group that owns the experience). Say so when asking for one.

## Procedural motion that doesn't look cheap

- Nothing moves at constant speed. Use \`TweenService\` with an easing style, or a spring for anything that should feel physical.
- Three parts to every action: anticipation (a small move the other way, 0.1 to 0.3s), the action (fast), settle (overshoot a little, come back).
- Offset timing. Parts of one object start a few hundredths apart; things in a group never move in step.
- Run visual motion on the client. A tween run on the server arrives at clients in steps and looks choppy. The server decides what happened; each client animates it.
- Clean up: cancel tweens and disconnect frame connections when the object is destroyed.

## Traps

- Any pose snaps, or feet slide during a walk.
- A hit lands before the swing reaches it.
- The idle is perfectly still.
- A whole-model tween standing in for a character animation nobody approved.

## Limits

${COMMON_LIMIT}
- This card can't make keyframe animation: that comes from the owner or Studio's Animation Editor.

## Review checklist

- [ ] Watched at normal speed, then recorded and stepped through.
- [ ] No snapping pose, no foot sliding, hits land on the marker frame.
- [ ] Every track loaded once through the Animator and reused.
- [ ] Any character animation the build needs is either supplied or listed under Needs from the owner.

## Sources

- Using animations, Roblox Creator Docs: https://create.roblox.com/docs/animation/using
- Animator, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Animator
`;

const CUTSCENES = `${HEAD('CRAFT-04', 'Cutscenes and intros', 'Short scripted camera moments: set up, turn, hand back; 4 to 8 seconds, skippable, and the camera always returned.', 'An intro, a reveal, a boss entrance, or any moment the camera is taken from the player.')}## Shape

A good short cutscene has three parts: set up (where are we, 1 to 2s), the turn (the thing appears or changes, the loudest beat), and the hand back (camera returns, player knows what to do). Aim for 4 to 8 seconds unless the brief says longer. Past 10 seconds players reach for skip.

## Camera

- Run it in a LocalScript. Set the camera's \`CameraType\` to \`Scriptable\`, drive its \`CFrame\` and \`FieldOfView\`, and set \`CameraType\` back to \`Custom\` at the end, in every exit path (finish, skip, death, error).
- Every move is eased. Cut between shots or move smoothly; never drift at constant speed, never teleport mid-move.
- Give each shot a subject. Frame it off centre, keep it in frame for the whole move, and never let the camera pass through a wall or the player's own character.
- Two or three shots are enough. One slow push in on the subject is better than five angles.
- A slight field of view change (for example 70 to 55 on a push in) adds weight. Return it after.

## Timing

- Write the beats with times before coding, and keep them in one table at the top of the script so they can be tuned in one place.
- Sound leads picture by a moment: start the rumble before the door moves.
- Hold after the loudest beat. Half a second of stillness reads as confidence.

## Player rules

- The server says a cutscene starts and for whom. Each client plays it. The server never waits on a client to finish before the game continues: use its own timer.
- Lock movement while it plays, and protect the player from damage for its length if enemies are near.
- Show a Skip control after the first second, and make a seen cutscene shorter or skippable at once the second time.
- Handle the awkward cases: the player dies or resets mid-scene, joins while it plays for others, or is on a phone held upright.

## Finishing touches

Letterbox bars sliding in, a title card with the name in the game's type, a short screen fade between shots, a little camera shake on impact, and music that changes when control returns.

## Traps

- The camera left \`Scriptable\` after a skip, a death or an error.
- The player can move when they shouldn't, or takes damage mid-scene.
- Something pops into view in frame.
- The server waits on a client to finish.

## Limits

${COMMON_LIMIT}
- Long story cinematics (over 10 seconds) need their own brief and the owner's say.

## Review checklist

- [ ] Played five times in a row: the camera always comes back.
- [ ] Skip works after the first second, and the second viewing is shorter or skippable at once.
- [ ] Death, reset, late join and an upright phone all tested.

## Sources

- Camera customization, Roblox Creator Docs: https://create.roblox.com/docs/players/camera-customization
`;

const BOSS = `${HEAD('CRAFT-05', 'Boss fights', 'Every attack telegraphs, hits, and leaves an opening; 2 or 3 phases that each add an idea; the server owns the fight.', 'A boss, a mini-boss, or any enemy meant to be remembered.', false)}## The fight is a conversation

The boss says what it will do, the player answers, the boss shows the result. Every attack needs all three.

- Telegraph: a pose, a glow, a ground marker, and a sound, long enough to react (start at 0.6s for a fast attack, 1.2s for a big one). The marker on the ground shows the true hit area.
- Attack: fast and clear. The damage lands on the frame the animation or effect says it does.
- Recovery: a window where the boss is open. This is when the player gets to hit back.

## Structure

- Entrance: see [cutscenes-and-intros](cutscenes-and-intros.md). The player learns the boss's name, size and mood before the health bar appears.
- Two or three phases, changing at health marks (for example 66 percent and 33 percent). Each phase adds one idea; it does not just raise numbers. Mark the change with a moment: a roar, the arena changing, the music lifting.
- Three to five attacks in total, mixed so the player can't stand in one safe place.
- Defeat: slow down, a last animation, a burst, the reward appearing, and a clear way onward. The win is the moment players remember and clip.

## Fairness

- The server owns health, damage, phase and attack choice. Clients show telegraphs and effects from what the server sends.
- Nothing hits without a telegraph. Nothing kills from full health in one hit unless the brief says so.
- With several players, pick targets so one player is not chased the whole fight, and scale health by player count.
- A player who joins mid-fight sees the current phase and health at once.

## What makes it feel made

A health bar with the boss's name that takes damage with a delayed second bar, hit flashes on the boss, a short pause on heavy hits, camera shake that scales with the hit, music with a layer per phase, and an idle that breathes.

## Traps

- Damage that arrives without a warning you could see and hear.
- A phase change that could be missed.
- A defeat that is just the model vanishing.
- The client deciding hits or damage.

## Limits

- Telegraph times and phase thresholds are starting values: tune them in a Studio playtest with real players.

## Review checklist

- [ ] Fought three times: once well, once standing still, once with two players.
- [ ] Every hit had a telegraph; every phase change had a moment.
- [ ] Health, damage and attack choice all run on the server.
- [ ] The defeat has a slowdown, a burst, the reward and a way onward.
`;

const VFX = `${HEAD('CRAFT-06', 'VFX and feedback', 'Every action answers on three channels (seen, heard, felt), scaled to how much it matters, played on the client.', 'Hits, pickups, abilities, rewards, purchases, or anything that should feel good to do.')}## Every action answers on three channels

Seen, heard, felt. A coin pickup: the coin scales up and fades with a small burst (seen), a short bright sound with slight random pitch (heard), the counter bumps and ticks up (felt). Miss a channel and it feels unfinished.

## The usual tools

- \`ParticleEmitter\` with \`Emit\` for bursts, rather than leaving emitters running. Few particles, well chosen, beat many.
- \`Beam\` and \`Trail\` for swings, dashes and links between things.
- \`Highlight\` for a short hit flash or to mark something the player can use.
- \`PointLight\` flashes on impacts in dark scenes.
- Camera shake as a small decaying offset on the camera, scaled to the event. Give players a setting to turn it down.
- A very short pause (hit stop, a few hundredths of a second) on heavy hits.
- Post effects in \`Lighting\` (bloom, colour correction, blur) for big moments only, tweened in and out.

## Rules

- Play effects on the client that sees them. The server sends "this happened here"; clients draw it.
- Scale with importance. Small event, small effect. If everything shakes the screen, nothing matters.
- Colour carries meaning and stays the same all game: one colour for damage, one for healing, one per rarity.
- Effects end. Destroy or pool every emitter, light and sound made for a one-off effect.
- Keep device-tier mobile budgets in mind: each emitter, beam and light costs (see [06 World and look](../10-playbook/06-world-and-look/_06-world-and-look-moc.md) and [08 Mobile](../10-playbook/08-mobile/_08-mobile-moc.md)). Test the busiest moment on real low-end mobile hardware.

## Traps

- An action with a missing channel: no sound, or nothing on screen.
- Emitters left running, or effects never destroyed.
- Screen shake on everything, with no setting to turn it down.

## Limits

${COMMON_LIMIT}
- This card does not cover lighting a whole scene; that is the world's look in the playbook.

## Review checklist

- [ ] Sound off: every hit and pickup is still clear on screen.
- [ ] Screen away: every hit and pickup is still clear by ear.
- [ ] The busiest moment holds frame rate on a low-end device setting.

## Sources

- Particle emitters, Roblox Creator Docs: https://create.roblox.com/docs/effects/particle-emitters
`;

const UI = `${HEAD('CRAFT-07', 'UI polish', 'Every control has its states, panels ease in and out, layout holds from a phone to a wide monitor, styling is shared.', 'Menus, HUD, shops, pop-ups, or any screen element a player sees or presses.')}## States

Every control has rest, hover (mouse), pressed, disabled, and selected where it applies. Pressed responds at once: scale to about 0.96 and back, with a click sound. Give the states through UI Styling (a \`StyleSheet\` with \`StyleRule\` and \`StyleQuery\` for hover and pressed), not colours set on each object and per-button hover tweens.

## Motion

- Panels open and close with a short eased move or scale plus fade (0.15 to 0.25s). Nothing appears or vanishes in one frame.
- Numbers that change count up or bump, they don't swap.
- New rewards arrive with a moment: the item scales in, a glow, a sound, then settles into its place.
- Keep it quick. UI motion that makes a player wait is worse than none.

## Layout

- One type family, two or three sizes, set once in the stylesheet and reused. Text never touches its container's edge.
- Use the same corner radius, stroke and spacing step everywhere (\`UICorner\`, \`UIStroke\`, \`UIPadding\`, \`UIListLayout\`).
- Size with scale plus limits (\`UIScale\`, \`UISizeConstraint\`, \`UIAspectRatioConstraint\`) so it holds on a phone and a wide monitor.
- Minimum touch targets at least 44 by 44 logical pixels (and larger 68-76px primary action triggers in the bottom-right thumb arc on touch devices), keeping the bottom-left corner clear for movement.
- Choose touch or mouse prompts from \`UserInputService.PreferredInput\`, not \`TouchEnabled\` checks.
- Respect \`DeviceSafeInsets\` and the top bar.
- Light text on dark panels or the reverse, with enough contrast to read outdoors on a phone.

## Traps

Default grey buttons, default font left in, text clipped or overflowing, a pop-up with no way to close it, hover-only information a phone player can't reach, a control that double-fires.

## Limits

${COMMON_LIMIT}
- The owner's \`style.md\` sets the look; this card sets how it behaves.

## Review checklist

- [ ] Each screen screenshotted at phone size and at 1920 wide.
- [ ] Every control tapped quickly five times: no overlap, no clipping, a pressed state, no double fire.
- [ ] States and type come from the stylesheet.

## Sources

- UI styling, Roblox Creator Docs: https://create.roblox.com/docs/ui/styling
`;

const SOUND = `${HEAD('CRAFT-08', 'Sound', 'Every action has its own short sound, every space an ambience, every big moment a music change; built on the Audio API.', 'Any feature a player triggers, every cutscene and boss, and any task that adds or mixes sound.')}## The minimum

- Every button: a click. Every pickup, hit, purchase, level up, error: its own short sound.
- Every space: a quiet ambience loop so silence never happens.
- Every big moment: music that changes (starts, stops, or adds a layer).

## Making few sounds go far

- Build on the Audio API (\`AudioPlayer\`, \`AudioEmitter\`, \`AudioListener\`, connected with \`Wire\`), not the older \`Sound\`, \`SoundGroup\` and \`SoundEffect\` objects.
- Vary pitch slightly each play (about 5 percent either way) so repeats don't grate.
- Keep music, effects and UI on separate paths so the player can set each volume.
- Sounds in the world come from an \`AudioEmitter\` on the part that makes them and fade with distance; UI sounds don't.
- Don't stack: if the same sound would play ten times in one frame, play it once, a little louder.
- Fade music in and out. A hard cut reads as a bug.

## When there are no audio assets

Sound assets must be ones this game is allowed to use; a model can't create them from this repo. List each needed sound in the brief under "Needs from the owner" with a one-line description (length, mood, example). Build the hooks anyway: one module that plays a sound by name from a table of ids, so adding the id later is a one-line change. Record every asset in \`assets/provenance.md\`.

## Traps

- An action in the brief that is silent.
- A sound loud enough to startle, or a loop with an audible seam.
- New code built on \`Sound\` and \`SoundGroup\`.

## Limits

${COMMON_LIMIT}
- Check Roblox Creator Docs for current Audio API mixing objects (\`AudioFader\`, \`AudioEqualizer\`, \`AudioReverb\`) before wiring a full mix.
- Audio upload quotas can change: verify current free upload limits for verified vs unverified accounts in Roblox Creator Docs before planning an audio upload batch.

## Review checklist

- [ ] One minute of normal play with eyes closed: every action in the brief is heard.
- [ ] Nothing startles; no loop has a seam.
- [ ] Every sound asset is listed in \`assets/provenance.md\`.

## Sources

- Audio objects, Roblox Creator Docs: https://create.roblox.com/docs/audio/objects
- Audio assets, Roblox Creator Docs: https://create.roblox.com/docs/audio/assets
`;

/** The craft cards by file name, written under knowledge/agent/craft/. */
export const CRAFT_CARDS: Readonly<Record<string, string>> = {
  '_index.md': INDEX,
  'quality-bar.md': QUALITY_BAR,
  'feature-brief.md': FEATURE_BRIEF,
  'animation.md': ANIMATION,
  'cutscenes-and-intros.md': CUTSCENES,
  'boss-fights.md': BOSS,
  'vfx-and-feedback.md': VFX,
  'ui-polish.md': UI,
  'sound.md': SOUND,
};

/** The owner's own bar: only the owner edits it, and it wins over the craft cards. */
export const OWNER_QUALITY_BAR_MD = `# My quality bar (Owner-Only)

> Read-only for models. This wins over anything in knowledge/agent/craft/.

## Games this one should feel as good as

- (Name one or two, and what exactly about them: the hit feel, the menus, the intro)

## Things I always want

- (For example: every boss gets an entrance and a defeat moment)

## Things I never want

- (For example: default Roblox UI, screen shake I can't turn off)

## How much polish before I see it

- (For example: show me a rough version first, or: only show me finished work)
`;

export const BRIEFS_README_MD = `# Feature briefs

One file per feature the owner asked for: the long version of a short ask, approved before it is built.

The template is \`knowledge/agent/craft/feature-brief.md\`. The builder builds every line of a brief's "Done means" list, and a playtester marks each line pass or fail.
`;

/**
 * What "Spec it out" sends for a one-line ask: write the brief, hand it in, build nothing yet. The
 * ask is quoted as the owner's words; the rest is fixed text.
 */
export function specItOutPrompt(ask: string): string {
  const words = ask.trim();
  return [
    `Spec this out before anyone builds it: ${words}`,
    '',
    `Write a feature brief for it, following ${CRAFT_DIR}/feature-brief.md and the craft cards that fit (start at ${CRAFT_DIR}/_index.md). Read knowledge/human/ first. If a real choice is open, ask me up to three short questions; otherwise decide and say what you decided.`,
    '',
    `Save the brief in ${BRIEFS_DIR}/ and hand it in for my approval. Don't write game code for it yet.`,
  ].join('\n');
}
