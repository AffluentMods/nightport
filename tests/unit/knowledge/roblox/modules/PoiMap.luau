--!strict
-- Spreads things worth finding over a map: never two on top of each other, and never a long walk with nothing.
-- Works on a list of candidate places, so a designer's own rules decide where something may be.
local PoiMap = {}

export type Place = { x: number, z: number }
export type Pick = (number, number) -> number

local function near(places: { Place }, x: number, z: number): number
	local best = math.huge
	for _, p in places do
		best = math.min(best, math.sqrt((p.x - x) ^ 2 + (p.z - z) ^ 2))
	end
	return best
end

-- candidates: where something may be. fixed: what is there already, such as the spawn and quest places.
-- Each round looks at a few random candidates and takes the one farthest from everything.
function PoiMap.spread(candidates: { Place }, fixed: { Place }, count: number, apart: number, pick: Pick): { Place }
	local all, misses = table.clone(fixed), 0
	local out: { Place } = {}
	while #out < count and misses < 50 and #candidates > 0 do
		local best: Place? = nil
		local bestD = apart
		for _ = 1, 12 do
			local c = candidates[pick(1, #candidates)]
			local d = near(all, c.x, c.z)
			if d >= bestD then
				best, bestD = c, d
			end
		end
		if best then
			table.insert(all, best)
			table.insert(out, best)
		else
			misses += 1
		end
	end
	return out
end

-- The place on the map that is farthest from anything, and how far that is.
function PoiMap.emptiest(ground: { Place }, places: { Place }): (Place?, number)
	local worst: Place? = nil
	local worstD = -1
	for _, g in ground do
		local d = near(places, g.x, g.z)
		if d > worstD then
			worst, worstD = g, d
		end
	end
	return worst, worstD
end

return PoiMap
