// The skills for making games. The same kind as builtin.ts: our own short text, no downloads. `game` says which
// projects they are for: a message is only ever pointed to one in a project made with that engine (or, for
// 'any', in any game's project), so they cost nothing elsewhere.
import type { BuiltinSkill } from './builtin';

export const GAME_SKILLS: readonly BuiltinSkill[] = [
  {
    name: 'playable-slice',
    title: 'Playable slice',
    group: 'Games',
    game: 'any',
    does: 'Cuts a game idea down to the smallest thing worth playing, then builds that first.',
    when: 'When a new game, mode or large feature starts.',
    asks: [
      'new game',
      'game idea',
      'vertical slice',
      'playable slice',
      'first playable',
      'core loop',
      'prototype',
      'design doc',
    ],
    mode: 'fits',
    steps: `1. Write the loop in one line: what the player does, what they get, why they do it again. If that line is dull, fix it before any code.
2. Name the one question the slice has to answer, such as "is it fun to climb with your hands?". Everything that doesn't help answer it waits.
3. Fix the slice: one place, one or two verbs, one goal, a way to lose, a restart. Three to ten minutes of play.
4. Build in this order: controls and camera, the verb, the goal, losing and restarting. Then feedback, then looks. Plain shapes until the question is answered.
5. Every step leaves the game startable. Before each, say what it has to show (game_proof), a picture of it running among it. After it, run its checks (run_game_checks) and show the rest. Code that builds was not played, so never call it playable for that.
6. Keep the numbers people will tune (speed, damage, timings) in one data file or asset, not spread through code.
7. Say at the end what the user should play and what to look for. Whether it is fun is their call, never yours.

Hold back what wasn't asked for: menus, saves, shops and online play each need a yes.`,
  },
  {
    name: 'game-feel',
    title: 'Game feel',
    group: 'Games',
    game: 'any',
    does: 'Makes controls and hits feel right, with numbers that can be tuned.',
    when: 'When movement, a jump, a hit or the camera feels stiff, floaty, weak or late.',
    asks: [
      'feels off',
      'feels bad',
      'feels floaty',
      'feels stiff',
      'feels weak',
      'game feel',
      'more juice',
      'juicy',
      'more responsive',
      'more impact',
    ],
    mode: 'fits',
    steps: `1. Get it precise: which action, and is it late, weak, floaty or unreadable? Ask one question if it isn't clear.
2. Late first. Follow the input to the first thing the player sees or hears, frame by frame. Something has to answer in the same frame or the next, even if the full action takes longer.
3. Forgive the player: keep a press made a little early, and allow a jump just after leaving a ledge (about 0.1 seconds each).
4. Floaty: more gravity on the way down than up, and a shorter jump when the button is let go. Stiff: quick speeding up and slowing down, not none.
5. Weak: layer sound, a short pause of a few frames, a flash, a reaction of what was hit, a small camera or controller shake. Sound does the most for the least work.
6. Never shake or move the camera in a headset, and let people turn shake and flashes off on a screen.
7. Replay the same input before and after one tweak on target hardware. Compare response frames and player misses. Keep the old value for rollback.

You can't feel it. Say what you changed and what to try, and let the user judge.`,
  },
  {
    name: 'playtest-notes',
    title: 'Playtest notes',
    group: 'Games',
    game: 'any',
    does: 'Prepares a playtest, and turns what was said into a short list of fixes.',
    when: 'Before somebody plays a build, or after they told you how it went.',
    asks: [
      'playtest',
      'play test',
      'i played it',
      'tested the build',
      'feedback from players',
      'player feedback',
      'what should i test',
    ],
    mode: 'fits',
    steps: `Before:
1. Run the checks first. Nobody should spend an hour on a build that doesn't start.
2. Give at most five things to try, each with what to watch for. Ask what happened, never "did you like it".
3. Say what is known to be broken or missing, so it isn't reported again.

After:
1. Keep three things apart: what happened, what the player felt, what they suggested. The first two are facts. A suggestion is a clue to a problem, not the fix.
2. Group by cause. Order by: stops play, confuses, annoys, polish. One player's taste goes last, the same thing from two players goes up.
3. For each of the top five: the likely cause in the project, the smallest change to try, how to tell it worked.
4. Say what you can check yourself (starts, compiles, tests, speed) and what only a person can: fun, comfort, difficulty, whether it reads well. Never report those as passed.`,
  },
  {
    name: 'multiplayer-rules',
    title: 'Multiplayer rules',
    group: 'Games',
    game: 'any',
    does: 'Keeps the server in charge, so an online game stays fair and in sync.',
    when: 'When game code runs for more than one player, or before a feature goes online.',
    asks: [
      'multiplayer',
      'replicate',
      'replication',
      'netcode',
      'rpc',
      'dedicated server',
      'listen server',
      'desync',
      'co op',
      'online mode',
      'lag compensation',
    ],
    mode: 'fits',
    steps: `1. For each piece of state, write down who owns it, who sees it, and how often it changes. Do that before code.
2. The server decides what counts: health, hits, items, score, position limits. A client asks ("I fired this way at this time"), it never tells ("I hit them for 50").
3. Check every request on the server: may this player do this now, is it in range, is it too often? Drop what fails, quietly.
4. Send state for what lasts, events for what is over in a moment. Someone who joins late must see the right world from state alone.
5. Answer the local player at once, then correct from the server. Smooth other players between updates.
6. Send less: only to those near, only what changed, small numbers.
7. Test with two clients and a server from the first day, with 100 ms of delay and some loss switched on. Also test: joining late, leaving mid action, the host leaving.

In your report, name what you tested with two clients and what you didn't.`,
  },
  {
    name: 'game-assets',
    title: 'Game-ready assets',
    group: 'Games',
    game: 'any',
    does: 'Brings a model, texture or sound into a game at the right size, cost and name.',
    when: 'When a bought, made or generated asset goes into a game.',
    asks: [
      'import the model',
      'import this asset',
      'game ready',
      'too many triangles',
      'triangle count',
      'polycount',
      'add an lod',
      'texture size',
      'optimize the asset',
      'optimize the model',
      'generate a model',
    ],
    mode: 'fits',
    steps: `1. Ask what it is for: seen close, in the distance, or by the hundred? That decides its budget. Write the budget down before making or importing.
2. Look at how the project does it: folders, names, scale, materials. Follow that.
3. Model: real size in the engine's units, facing the engine's way, pivot where it is held or stands. No hidden faces, no stray parts, one material where it can be.
4. Cost: simpler versions for the distance on anything seen from afar, plain shapes for collision, never the full model. Textures only as large as they are seen, in powers of two, packed where the project packs them.
5. Reuse a material the game has before adding another.
6. For mechanical parts, furniture and architecture use Blender directly. For organic sculpts use Blender or an approved generator followed by scripted Blender cleanup and manual checks. Read game/mesh-preparation/cleanup-in-a-fixed-order. Keep raw output out of games and stores. For a source pack check each input for standalone redistribution and sublicensing rights.
Generated or bought: check its licence allows this use, and keep where it came from beside it. Paid generation needs the user's yes, with the price.
7. Bring it in through the engine's own import, then look at it in the game's light, not alone in a viewer.
8. Report: triangles, texture sizes, materials, file size, and the budget it had.`,
  },
  {
    name: 'vr-interactions',
    title: 'VR controls and physical interactions',
    group: 'Games',
    game: 'any',
    does: 'Checks how hands, controls, props and body cues work together in a headset.',
    when: 'When building VR interactions or reviewing a headset playtest.',
    asks: [
      'vr controls',
      'vr hands',
      'vr interactions',
      'vr playtest',
      'vr holsters',
      'vr legs',
      'vr doors',
      'vr grip',
      'index grip',
      'openxr input',
      'vr haptics',
      'vr gun angle',
      'vr body',
      'vr grab',
      'vr drawers',
      'vr menu',
    ],
    mode: 'fits',
    steps: `Check the affected interaction on the target controllers. Preserve custom bindings.

1. Spawn with both triggers free. Give Menu a direct action (B/Y where available). Open and cancel mid-grab. Require a fresh press before firing. Confirm Quit.
2. Separate grip force from finger proximity. Squeeze above a high threshold, release below a lower one. Tune finger opening separately. Replay noisy samples between thresholds without drops. Test tracking loss and button poses. Hot-reload local tuning with validation and last good values.
3. Standardize sockets and offer pitch calibration per controller. Compare muzzle to calibrated aim in either hand. Cross and release the support hand without flips. Check holstering leaves exactly one item.
4. Test real reach, flicks and seated play in cramped spaces. Only with opt-in, capture short local hand and head traces for replay. Allow deletion and exclude from uploads.
5. Test palm and body pushes on unlocked doors and drawers, handles for pulls, travel stops and locked states. Never drag the camera.
6. Pair visible cues with distinct optional haptics for targeting, catch, holster, reload and firing. Test vibration off.
7. Audit collider fit, floating props and clipping per map. Inspect both eyes. Check belt visibility while leaning and sidestepping. Default untracked legs off. Consider optional boots or full body and a separate shadow caster.
8. Verify clean launch for each supported mode. Offer separate PCVR and flat shortcuts for dual-mode builds. Check shadows, sharpness and frame time on hardware with headset-speed.

Report build, device, automated results and human observations separately. Simulation cannot certify comfort. Mark untested feel as awaiting headset review.`,
  },
  {
    name: 'headset-speed',
    title: 'Headset speed and comfort',
    group: 'Games',
    game: 'any',
    does: 'Keeps a VR game at its frame rate and easy on the stomach.',
    when: 'When a VR game is built, slows down, or makes somebody feel sick.',
    asks: [
      'quest performance',
      'headset',
      'motion sick',
      'motion sickness',
      'frame rate',
      'framerate',
      'fps drops',
      'frame time',
      'draw calls',
      'comfort',
      'vr performance',
      'runs slow',
      'stutter',
      'stutters',
    ],
    mode: 'fits',
    steps: `The frame is the budget: 13.9 ms at 72 Hz, 11.1 at 90, 8.3 at 120, for processor and graphics each. A missed frame is felt, not only seen.

1. Measure on the headset with a packaged build. The editor and a PC link tell you little. Note the scene, the headset and the numbers before you change anything.
2. Find which side is late, the processor or the graphics, before fixing. Halve the resolution: if it gets faster, it is the graphics' pixels.
3. Graphics on a standalone headset: draw calls first (start from a couple of hundred in view), then see-through layers on top of each other, then full-screen effects, shadows that move, and long materials. Bake light where you can.
4. Processor: work done every frame that could wait, physics on small things, spawning in the middle of play, many separate moving objects.
5. Change one thing, measure again, keep what helped. Report before and after.

Comfort, whatever the speed:
- The player's head moves the camera, nothing else does: no shake, no forced turn, no cutscene that carries them.
- Offer teleporting and turning in steps beside smooth movement, and a darkened edge while moving.
- Constant speed beats speeding up and slowing down. The horizon stays level.
- Works seated and standing, with either hand. Text at arm's length or further, and large.

Whether it is comfortable is for a person in the headset to say. List what they should try.`,
  },
  {
    name: 'unreal-code',
    title: 'Unreal C++',
    group: 'Games',
    game: 'unreal',
    does: 'Writes Unreal C++ that compiles, survives garbage collection and works for designers.',
    when: 'When C++ is added or changed in an Unreal project.',
    asks: [
      'c++',
      'cpp',
      'uproperty',
      'ufunction',
      'uclass',
      'unreal code',
      'actor component',
      'new component',
      'new actor',
      'gameplay ability',
      'subsystem',
      'character movement',
      'live coding',
      'crash in unreal',
    ],
    mode: 'fits',
    steps: `1. Read the module's Build.cs, a neighbouring class and the engine version in the .uproject first. Look an API up in the engine's own source when it is on this computer: names move between versions.
2. In a UObject, a kept pointer to another UObject is a UPROPERTY, as TObjectPtr: without it, garbage collection takes the object away. A plain C++ class uses TStrongObjectPtr or FGCObject. TWeakObjectPtr is for what you don't own.
3. No loading, spawning or world access in a constructor: it also runs for the class's template. Use BeginPlay or the right initialize function, and call Super.
4. Check a pointer that can be empty. Use ensure for "should never happen", so the editor goes on; check only when going on would do harm.
5. Tick is off unless needed. Prefer timers, events and overlaps.
6. Asset links are soft pointers or data assets, set in the editor, not hard paths in code. What a designer tunes is EditDefaultsOnly with a category and limits.
7. A new include goes in the .cpp where a forward declaration does in the header. A new module dependency goes in Build.cs.
8. Renaming or removing a class, property or enum entry breaks saved assets: add a redirect in DefaultEngine.ini, and say so.
9. Changed headers, constructors or UPROPERTY need the editor closed and a full build, not Live Coding.
10. Write an automation test for logic that doesn't need a level, named Game.Area.What. Then run_game_checks with compile and tests, and report what it said.`,
  },
  {
    name: 'unreal-assets',
    title: 'Unreal assets and Blueprints',
    group: 'Games',
    game: 'unreal',
    does: 'Changes Blueprints, levels and other Unreal assets without breaking them.',
    when: 'When a Blueprint, level, material, widget or data asset has to change.',
    asks: [
      'blueprint',
      'blueprints',
      'uasset',
      'umap',
      'widget blueprint',
      'data asset',
      'data table',
      'change the level',
      'material instance',
      'redirector',
      'unreal mcp',
    ],
    mode: 'fits',
    steps: `1. A .uasset or .umap is binary. Never edit, patch or merge one as a file, and never write one yourself.
2. Change it through Unreal: the editor's own tool server when this chat has it, else an editor Python script run by the engine, else exact steps for the user. Say which you used.
3. One worker per asset. If another chat is working on that Blueprint or level, wait or ask it: two versions can't be merged.
4. Look before changing: what uses this asset, and what does it use? Moving or renaming goes through the editor, so links follow.
5. Logic with loops, maths or many branches belongs in C++, with the Blueprint setting values and looks. Keep graphs short, with named functions.
6. No Tick in a Blueprint, no casts to heavy classes just to read a value: an interface or a component instead.
7. Save only what you meant to change. Check the list of changed files: an asset that changed by being opened goes back.
8. Then run_game_checks with blueprints and data. "Compiles" isn't "works": say what still has to be looked at in the editor.`,
  },
  {
    name: 'unity-code',
    title: 'Unity C#',
    group: 'Games',
    game: 'unity',
    does: 'Writes Unity C# that keeps its links, runs smoothly and can be tested.',
    when: 'When scripts, scenes or prefabs change in a Unity project.',
    asks: [
      'monobehaviour',
      'prefab',
      'scriptableobject',
      'scriptable object',
      'unity script',
      'coroutine',
      'serializefield',
      'asmdef',
      'csharp',
      'c# script',
      'new scene',
      'input system',
    ],
    mode: 'fits',
    steps: `1. Read ProjectVersion.txt, Packages/manifest.json and a neighbouring script first: which render pipeline, input system and UI the game uses decides the API.
2. Every asset has a .meta file with its id. Move, rename and delete the two together, commit both, never write an id yourself.
3. Scenes and prefabs are text but not made for editing by hand. Use the editor, an editor script, or give exact steps. One worker per scene.
4. Renaming a serialized field loses its values: add FormerlySerializedAs.
5. Fields for the inspector are private with SerializeField. Shared tuning goes in a ScriptableObject.
6. Nothing in Update that allocates memory or searches: no Find, GetComponent, LINQ or string building there. Keep the reference from Awake. Physics goes in FixedUpdate.
7. A destroyed object is "null" to Unity only with ==. ?. and ?? don't see it.
8. Unsubscribe in OnDisable from what you subscribed to in OnEnable. A coroutine ends when its GameObject is switched off, not when only its component is: stop it yourself then.
9. Put logic in plain classes and test it in edit mode. Use play mode tests for what needs frames.
10. Then run_game_checks. Unity has to be closed for this project meanwhile: ask the user if it is open.`,
  },
  {
    name: 'godot-code',
    title: 'Godot',
    group: 'Games',
    game: 'godot',
    does: 'Writes Godot scenes and GDScript the way Godot 4 wants them.',
    when: 'When scenes or scripts change in a Godot project.',
    asks: [
      'gdscript',
      'godot',
      'tscn',
      'autoload',
      'signal',
      'node tree',
      'characterbody',
      'export variable',
      'tilemap',
    ],
    mode: 'fits',
    steps: `1. Read project.godot first: its version, autoloads, input actions and renderer. Godot 3 code doesn't run in 4: await, @export, @onready, signal.connect(callable).
2. Type everything: variables, arguments and returns. The check finds typed mistakes and misses the rest.
3. Calls go down the tree, signals go up. A child doesn't reach for its parent by path.
4. Physics in _physics_process, with move_and_slide using the body's own velocity. Input that happens once goes in _unhandled_input.
5. Use @export for links between nodes, or unique names (%Name), not long paths that break when a scene changes.
6. Data belongs in a Resource. Duplicate one before changing it for one enemy, since it is shared.
7. A small .tscn change by hand is fine: keep ids and the order of its parts. Give new files their .uid when Godot makes one, and commit it.
8. Free what you take out with queue_free, and check is_instance_valid for a node that may be gone.
9. Then run_game_checks with compile and start. It reads each GDScript of the game, also those no scene uses yet, but no addons and no C#: build those with dotnet.`,
  },
];
