--!strict
-- A chain of attacks as times, not as animations: when a hit can land, when the next press counts, when it is over.
-- step() gives each event once with the time it was due, so a slow frame changes nothing about the fight.
local Combo = {}

export type Move = {
	startup: number, -- seconds before the hit can land: what the other player reacts to
	active: number, -- seconds it can land
	recovery: number, -- seconds after that before anything else
	cancel: number?, -- seconds after the active part from which a next move may cut the recovery short
	next: string?,
}
export type Moves = { [string]: Move }
export type Event = { kind: "start" | "open" | "close" | "done", move: string, at: number }
export type State = { move: string?, since: number, told: number, pressed: number?, first: string }

local BUFFER = 0.2 -- a press this long before it can count still counts

function Combo.new(first: string): State
	return { move = nil, since = 0, told = 0, pressed = nil, first = first }
end

function Combo.press(s: State, now: number)
	s.pressed = now
end

-- Stunned, dead or out of the round: the move ends and an old press is forgotten.
function Combo.interrupt(s: State)
	s.move, s.pressed, s.told = nil, nil, 0
end

function Combo.step(s: State, moves: Moves, now: number): { Event }
	local out: { Event } = {}
	while true do
		local name = s.move
		if name == nil then
			local pressed = s.pressed
			if pressed == nil or pressed > now then
				return out
			end
			s.pressed = nil
			s.move, s.since, s.told = s.first, pressed, 0
			table.insert(out, { kind = "start", move = s.first, at = pressed })
			continue
		end
		local m = moves[name]
		local open = s.since + m.startup
		local close = open + m.active
		local done = close + m.recovery
		if s.told == 0 and now >= open then
			s.told = 1
			table.insert(out, { kind = "open", move = name, at = open })
		end
		if s.told == 1 and now >= close then
			s.told = 2
			table.insert(out, { kind = "close", move = name, at = close })
		end
		local free = close + (m.cancel or m.recovery)
		local pressed = s.pressed
		if s.told < 2 or now < math.min(free, done) then
			return out
		end
		local follow = m.next
		if follow and pressed and pressed >= free - BUFFER and pressed <= done then
			local at = math.max(free, pressed)
			if at > now then
				return out
			end
			s.pressed = nil
			s.move, s.since, s.told = follow, at, 0
			table.insert(out, { kind = "start", move = follow, at = at })
			continue
		end
		if now < done then
			return out
		end
		s.move, s.told = nil, 0
		table.insert(out, { kind = "done", move = name, at = done })
		if pressed and pressed < done - BUFFER then
			s.pressed = nil -- too early to be meant for the next chain
		elseif pressed and pressed < done then
			s.pressed = done
		end
	end
end

return Combo
