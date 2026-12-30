---
id: P-18
type: pattern-card
domain: audio
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'AudioPlayer wired to AudioDeviceOutput for UI sounds, and to an AudioEmitter on a part for sounds in the world.'
when_to_use: 'Adding music, UI clicks, footsteps, ambience or any sound placed in the world.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-18 Sound with the Audio API

**Pattern.** Sound is a graph: an AudioPlayer plays an asset and Wires carry it on. For a flat UI sound, wire the player to an AudioDeviceOutput. For a sound in the world, wire it to an AudioEmitter under a part; the listener on the camera or character picks it up.

## Code

```luau
--!strict
local SoundService = game:GetService("SoundService")

local function wire(source: Instance, target: Instance): Wire
	local w = Instance.new("Wire")
	w.SourceInstance = source
	w.TargetInstance = target
	w.Parent = target
	return w
end

-- A UI click: player to the speakers, no position.
local click = Instance.new("AudioPlayer")
click.Asset = "rbxassetid://0" -- your sound id
click.Parent = SoundService
local speakers = Instance.new("AudioDeviceOutput")
speakers.Parent = SoundService
wire(click, speakers)

-- A sound in the world: player to an emitter on the part.
local function playAt(part: BasePart, assetId: string)
	local player = Instance.new("AudioPlayer")
	player.Asset = assetId
	player.Parent = part
	local emitter = Instance.new("AudioEmitter")
	emitter.Parent = part
	wire(player, emitter)
	player:Play()
	player.Ended:Once(function()
		player:Destroy()
		emitter:Destroy()
	end)
end

-- The listener: with SoundService.ListenerLocation set to Camera or Character, Roblox makes it.
-- The property is newer than older bundled Luau type definitions (September 2026), hence the cast.
local soundService: any = SoundService
soundService.ListenerLocation = Enum.ListenerLocation.Camera

click:Play()
return playAt
```

Effects go between the player and the output: `AudioEqualizer`, `AudioReverb`, `AudioCompressor`, and `AudioFader` as a volume bus for a whole group (music, effects).

## Traps

- An AudioPlayer with no wire to an output is silent: there is no default route.
- AssetId is deprecated on AudioPlayer: use Asset.
- Creating a new player per footstep without destroying it leaks instances: reuse, or destroy on Ended.
- Mixing old Sound objects and the Audio API in one mix makes volume control split in two: pick one for new work.

## Limits

- Roblox recommends the Audio API for new work; Sound itself is not marked deprecated.
- SoundService.ListenerLocation is in the current docs but newer than the bundled type definitions, so the code casts to set it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Music and effects each go through their own AudioFader so settings can set their volume.
- [ ] One-shot players are destroyed or reused.

## Sources

- Audio, Roblox Creator Docs: https://create.roblox.com/docs/audio
- Audio objects, Roblox Creator Docs: https://create.roblox.com/docs/audio/objects
- AudioPlayer, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/AudioPlayer

Back to [the index](_20-patterns-moc.md).
