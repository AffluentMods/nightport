---
id: P-22
type: pattern-card
domain: patterns
status: draft
studio_verified: no
last_verified: 2026-12-19
review_cycle_days: 180
description: 'Server-authoritative AI enemy state machine: Patrol, Investigate, Chase, Attack, and Stunned with PathfindingService recovery.'
when_to_use: 'Building horror stalkers, boss fights, dungeon mobs, or wave-defense enemies.'
tags:
  - playbook/roblox
  - patterns/luau
  - ai
---

# P-22 AI enemy behavior state machine

**Pattern.** Drive every enemy from an explicit server-side state machine (`Patrol` -> `Investigate` -> `Chase` -> `Attack` -> `Stunned`) ticked at a fixed cadence (`0.1` to `0.2` s, never `RenderStepped`). Separate **perception** (cone-of-sight raycast + sound radius table) from **locomotion** (`PathfindingService` with blocked-waypoint recompute).

## Core structure (`--!strict`)

- **States:**
  - `Patrol`: Walk between tagged patrol waypoints; transition to `Investigate` on noise event or `Chase` on clear LOS.
  - `Investigate`: Move to last heard position, pause 1.5 s (play listen animation), return to `Patrol` if nothing spotted.
  - `Chase`: Recompute path every `0.35` to `0.5` s toward target `HumanoidRootPart`; drop to `Investigate` at last known spot if LOS is broken for >4 s.
  - `Attack`: Lock facing, play telegraphed windup (`0.3` to `0.6` s), validate distance on server, apply hit, then brief recovery cooldown.
- **Network ownership:** Always call `primaryPart:SetNetworkOwner(nil)` on server-driven NPCs so a nearby client's lag or exploit cannot freeze or fling the enemy.
- **Stuck recovery:** Track distance moved over 1.5 s; if `< 1` stud while moving, force path recompute or nudge toward nearest open waypoint.

```luau
--!strict
local function nextState(hasTarget: boolean, withinReach: boolean): string
	if not hasTarget then
		return "Patrol"
	end
	return if withinReach then "Attack" else "Chase"
end

return nextState
```

## Traps

- Calling `Path:ComputeAsync` every frame for 20 enemies and starving the server CPU.
- Forgetting `SetNetworkOwner(nil)`, allowing exploiters to teleport bosses into the void.
- Using `Humanoid.MoveToFinished:Wait()` without a timeout, causing NPCs to freeze permanently if a doorway closes.

## Limits

- `PathfindingService` struggles with narrow gaps (<4 studs) and dynamic moving obstacles; use `PathfindingModifier` volumes for doors and hazards.
- Not yet run in Roblox Studio (`studio_verified: no`): static/doc-checked only; test in an isolated throwaway place first.

## Review checklist

- [ ] `SetNetworkOwner(nil)` is set on every server-controlled NPC root part.
- [ ] `ComputeAsync` runs inside `pcall` and is throttled (`>= 0.35` s per enemy).
- [ ] Every attack has a visible/audible windup telegraph before damage lands.

## Sources

- Roblox Creator Hub, PathfindingService: https://create.roblox.com/docs/reference/engine/classes/PathfindingService

Back to [the index](_20-patterns-moc.md).
