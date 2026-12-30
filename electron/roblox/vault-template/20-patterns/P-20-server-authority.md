---
id: P-20
type: pattern-card
domain: security
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Workspace.AuthorityMode Server: the server simulates, clients predict and roll back; gameplay runs in BindToSimulation.'
when_to_use: 'Competitive games, combat, racing, or anything where movement or physics cheating would ruin it.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-20 Server Authority for fair movement and physics

**Pattern.** Set Workspace.AuthorityMode to Server. The server becomes the only truth for movement and physics; clients send inputs and predict. Gameplay logic goes in one shared ModuleScript bound with RunService:BindToSimulation, required by both a Script and a LocalScript, so it runs the same on both and replays when the server corrects the client.

## What changes

Setting `Workspace.AuthorityMode = Server` in Studio also sets NextGenerationReplication, PlayerScriptsUseInputActionSystem, SignalBehavior Deferred, UseFixedSimulation and StreamingEnabled. It is fully released (July 2026) and opt-in.

## Code

The shared simulation module (required by a Script and a LocalScript):

```luau
--!strict
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")

local function step(dt: number)
	for _, player in Players:GetPlayers() do
		local character = player.Character
		local root = character and character:FindFirstChild("HumanoidRootPart")
		if root and root:IsA("BasePart") then
			-- Deterministic gameplay only: read state and inputs, change state.
			root:SetAttribute(
				"Stamina",
				math.min(100, ((root:GetAttribute("Stamina") :: number?) or 100) + dt * 5)
			)
		end
	end
end

RunService:BindToSimulation(step)
return step
```

Inside bound functions: use `time()` (tick, os.time and os.clock are not synced and do not roll back), read inputs with `InputAction:GetState()`, sync custom state through attributes, and keep effects and sounds in RenderStepped.

## Traps

- Destroying or reparenting instances inside a bound function errors: mark them, remove them in PostSimulation.
- Only the first 64 attributes per instance sync, with names and string values up to 50 characters.
- RemoteEvents are not on the simulation timeline: do not use them for per-frame gameplay.
- Animators are capped at 8 active tracks.
- Without Server Authority, SetNetworkOwner alone does not stop speed or fly cheats: check movement on the server.

## Limits

- Server CPU use rises. One Roblox page still calls the feature beta; the release post and best practices say released.
- Tools and Backpacks: the release post says supported, an older docs page says not fully. Test tools early.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] AuthorityMode Server is set and the five related properties stayed on.
- [ ] Gameplay runs in BindToSimulation from one shared module.
- [ ] Simulation code uses time() and attributes, never tick or remotes.

## Sources

- Server authority, Roblox Creator Docs: https://create.roblox.com/docs/projects/server-authority
- Full release: Server Authority (DevForum, Roblox staff): https://devforum.roblox.com/t/full-release-ship-fair-and-competitive-games-with-server-authority/4727993
- Network ownership, Roblox Creator Docs: https://create.roblox.com/docs/physics/network-ownership

Back to [the index](_20-patterns-moc.md).
