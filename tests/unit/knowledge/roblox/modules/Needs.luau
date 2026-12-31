--!strict
-- Hunger, warmth and the like as numbers from 0 to 100. The same loss for one second whatever the tick is, limits on
-- what time away can do, and a warning once before each trouble, not every tick.
local Needs = {}

export type Need = {
	perMinute: number, -- lost while playing
	warnAt: number, -- say so once below this
	harm: number, -- health lost each second at 0
}
export type State = { value: { [string]: number }, warned: { [string]: boolean } }
export type Told = { warn: { string }, harm: number }

local MAX = 100
local AWAY_FLOOR = 40 -- nobody comes back to a dying character

function Needs.new(needs: { [string]: Need }): State
	local s: State = { value = {}, warned = {} }
	for name in needs do
		s.value[name] = MAX
	end
	return s
end

-- factor: 0 in a safe place, 1 as usual, more for cold nights or running.
function Needs.step(s: State, needs: { [string]: Need }, dt: number, factor: { [string]: number }?): Told
	local out: Told = { warn = {}, harm = 0 }
	for name, need in needs do
		local rate = need.perMinute / 60 * (if factor then factor[name] or 1 else 1)
		local before = s.value[name] or MAX
		local after = math.max(0, before - rate * dt)
		s.value[name] = after
		if after == 0 and rate > 0 then
			-- Only the part of the step after it ran out hurts.
			out.harm += need.harm * (dt - before / rate)
		end
		if after < need.warnAt and not s.warned[name] then
			s.warned[name] = true
			table.insert(out.warn, name)
		end
	end
	table.sort(out.warn)
	return out
end

function Needs.give(s: State, needs: { [string]: Need }, name: string, amount: number)
	assert(needs[name] and amount >= 0, "no such need, or less than nothing")
	s.value[name] = math.min(MAX, (s.value[name] or MAX) + amount)
	-- Warn again only after a real recovery, or one bite at the edge brings the warning back.
	if s.value[name] >= math.min(MAX, needs[name].warnAt + 15) then
		s.warned[name] = false
	end
end

-- Time away counts for a tenth and never below the floor.
function Needs.away(s: State, needs: { [string]: Need }, seconds: number)
	for name, need in needs do
		local value = s.value[name] or MAX
		local lost = need.perMinute / 60 * 0.1 * math.max(0, seconds)
		s.value[name] = math.max(math.min(value, AWAY_FLOOR), value - lost)
	end
end

return Needs
