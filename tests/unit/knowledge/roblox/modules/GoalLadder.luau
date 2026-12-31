--!strict
-- Picks what to show a player as their next goals: one they can finish now, one for this session and one worth coming
-- back for. Goals are sorted by the time they still take this player, not by level.
local GoalLadder = {}

export type Goal = {
	id: string,
	need: number,
	have: number,
	perMinute: number, -- how fast this player gets it, measured, not planned
	motive: string, -- "mastery", "choice", "together", "collect"
	open: boolean,
}
export type Pick = { slot: string, id: string, minutes: number }

local SLOTS = {
	{ slot = "now", low = 0, high = 3 },
	{ slot = "session", low = 3, high = 20 },
	{ slot = "return", low = 20, high = 60 * 24 },
}

function GoalLadder.minutes(g: Goal): number
	local left = math.max(0, g.need - g.have)
	if left == 0 then
		return 0
	end
	return if g.perMinute > 0 then left / g.perMinute else math.huge
end

-- At most one for each distance, with different motives where there is a choice.
function GoalLadder.pick(goals: { Goal }): { Pick }
	local out: { Pick } = {}
	local used: { [string]: boolean } = {}
	for _, s in SLOTS do
		local best: Goal? = nil
		local bestScore = -math.huge
		for _, g in goals do
			local m = GoalLadder.minutes(g)
			if g.open and g.have < g.need and m > s.low and m <= s.high then
				-- Nearly done pulls; a motive that is on screen already doesn't.
				local score = g.have / g.need - (if used[g.motive] then 1 else 0)
				if score > bestScore or (score == bestScore and best and g.id < best.id) then
					best, bestScore = g, score
				end
			end
		end
		if best then
			used[best.motive] = true
			table.insert(out, { slot = s.slot, id = best.id, minutes = GoalLadder.minutes(best) })
		end
	end
	return out
end

-- Distances with nothing in them: where the content has a hole for a player like this one.
function GoalLadder.holes(goals: { Goal }): { string }
	local have: { [string]: boolean } = {}
	for _, p in GoalLadder.pick(goals) do
		have[p.slot] = true
	end
	local out = {}
	for _, s in SLOTS do
		if not have[s.slot] then
			table.insert(out, s.slot)
		end
	end
	return out
end

return GoalLadder
