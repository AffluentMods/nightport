---
id: P-03
type: pattern-card
domain: gameplay
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Rounds as a pure state machine (Lobby, Countdown, Playing, Results) the server ticks; clients only see the state.'
when_to_use: 'Any round-based game: obbies with races, minigames, PvP rounds, wave defense, party games.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-03 A server-owned round and lobby state machine

**Pattern.** The round is a pure module with an explicit list of states and allowed moves, ticked by the server once a second. It never trusts a client: clients get the state through an attribute and draw it.

## Code

The pure part (no Roblox APIs, so it is tested in plain Luau; this block runs in the check):

```luau run
--!strict
type State = "Lobby" | "Countdown" | "Playing" | "Results"
type Round = { state: State, timeLeft: number, minPlayers: number }

local LENGTH: { [State]: number } = { Lobby = 0, Countdown = 10, Playing = 120, Results = 8 }

local function new(minPlayers: number): Round
	return { state = "Lobby", timeLeft = 0, minPlayers = minPlayers }
end

local function enter(round: Round, state: State)
	round.state = state
	round.timeLeft = LENGTH[state]
end

-- One step: players is how many are in the server, winner whether someone finished.
local NEXT: { [State]: State } =
	{ Lobby = "Countdown", Countdown = "Playing", Playing = "Results", Results = "Lobby" }

local function tick(round: Round, dt: number, players: number, winner: boolean): State
	local state: State = round.state
	local everyoneLeft = players < round.minPlayers and state ~= "Results"
	if state == "Lobby" then
		if players >= round.minPlayers then
			enter(round, "Countdown")
		end
	elseif everyoneLeft then
		-- Everyone left: back to the lobby from anywhere but Results.
		enter(round, "Lobby")
	elseif state == "Playing" and winner then
		enter(round, "Results")
	else
		round.timeLeft -= dt
		if round.timeLeft <= 0 then
			enter(round, NEXT[state])
		end
	end
	return round.state
end

-- Tests (stateOf reads the state fresh, so the checker does not narrow it between steps)
local function stateOf(round: Round): State
	return round.state
end
local r = new(2)
assert(tick(r, 1, 1, false) == "Lobby", "waits for players")
assert(tick(r, 1, 2, false) == "Countdown", "starts at two")
for _ = 1, 10 do
	tick(r, 1, 2, false)
end
assert(stateOf(r) == "Playing", "countdown ends")
assert(tick(r, 1, 2, true) == "Results", "a winner ends the round")
assert(tick(r, 1, 1, false) == "Results", "results finish even if someone left")
-- Results lasts 8 seconds: one passed above, seven more end it.
for _ = 1, 7 do
	tick(r, 1, 2, false)
end
assert(stateOf(r) == "Lobby", "back to the lobby")
print("round state machine ok")
```

The server wiring: tick once a second and publish the state as attributes, which replicate to every client.

```luau
--!strict
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local RoundRules =
	require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("RoundRules")) :: any

local round = RoundRules.new(2)
while true do
	local dt = task.wait(1)
	local state = RoundRules.tick(round, dt, #Players:GetPlayers(), false)
	workspace:SetAttribute("RoundState", state)
	workspace:SetAttribute("RoundTimeLeft", math.max(0, math.floor(round.timeLeft)))
end
```

Clients read `workspace:GetAttribute("RoundState")` and listen with `GetAttributeChangedSignal`.

## Traps

- Letting a client say "I finished" ends the round for everyone: the server checks the finish (position, checkpoint order, time) itself.
- Players who join mid round need the current state on join: attributes give it to them for free, a one-off RemoteEvent does not.
- A round that cannot leave a state (nobody left, the winner left) softlocks the server: every state needs a way out, as the "back to the lobby" rule here.
- Teleporting players out at the end races with the next round starting: move to Results first, teleport, then Lobby.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every state has a timer or a condition that leaves it.
- [ ] The win condition is decided on the server.
- [ ] The pure module has tests for the start, the win, an empty server and the return to the lobby.

## Sources

- Instance attributes, Roblox Creator Docs: https://create.roblox.com/docs/scripting/attributes
- Client-server runtime, Roblox Creator Docs: https://create.roblox.com/docs/projects/client-server

Back to [the index](_20-patterns-moc.md).
