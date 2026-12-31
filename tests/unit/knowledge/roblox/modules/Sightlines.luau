--!strict
-- Walks a top-down plan of a map and finds the spots where a player sees nothing worth walking to.
local Sightlines = {}

export type Point = { x: number, z: number }
export type Landmark = { name: string, x: number, z: number, top: number }
export type Block = { minX: number, maxX: number, minZ: number, maxZ: number, top: number }
export type Report = { samples: number, blind: { Point }, seen: { [string]: number }, longestBlindWalk: number }

local EYE = 5

-- Where the line from a to b is inside [low, high] on one axis, as part of the way from 0 to 1.
local function span(a: number, b: number, low: number, high: number): (number, number)
	if a == b then
		return if a > low and a < high then 0 else 2, 1
	end
	local t0, t1 = (low - a) / (b - a), (high - a) / (b - a)
	return math.min(t0, t1), math.max(t0, t1)
end

-- blocks: what stands in the way. Leave out the block the landmark itself is made of.
function Sightlines.hidden(from: Point, mark: Landmark, blocks: { Block }): boolean
	for _, b in blocks do
		local x0, x1 = span(from.x, mark.x, b.minX, b.maxX)
		local z0, z1 = span(from.z, mark.z, b.minZ, b.maxZ)
		local enter, leave = math.max(x0, z0, 0), math.min(x1, z1, 1)
		if enter < leave then
			-- The sight line goes from the eye to the top of the landmark: its lowest point over the block decides.
			local lowest = EYE + (mark.top - EYE) * (if mark.top > EYE then enter else leave)
			if lowest < b.top then
				return true
			end
		end
	end
	return false
end

-- Points every `step` studs along the corners of a walk.
function Sightlines.walk(corners: { Point }, step: number): { Point }
	local out: { Point } = {}
	for i = 1, #corners - 1 do
		local a, b = corners[i], corners[i + 1]
		local n = math.max(1, math.ceil(math.sqrt((b.x - a.x) ^ 2 + (b.z - a.z) ^ 2) / step))
		for k = if i == 1 then 0 else 1, n do
			table.insert(out, { x = a.x + (b.x - a.x) * k / n, z = a.z + (b.z - a.z) * k / n })
		end
	end
	return out
end

-- minSize: how tall a landmark has to look, as height over distance. 0.05 is about 3 degrees.
function Sightlines.audit(walk: { Point }, marks: { Landmark }, blocks: { Block }, minSize: number): Report
	local r: Report = { samples = #walk, blind = {}, seen = {}, longestBlindWalk = 0 }
	local blindRun = 0
	for i, p in walk do
		local any = false
		for _, m in marks do
			local distance = math.max(1, math.sqrt((m.x - p.x) ^ 2 + (m.z - p.z) ^ 2))
			if m.top / distance >= minSize and not Sightlines.hidden(p, m, blocks) then
				any = true
				r.seen[m.name] = (r.seen[m.name] or 0) + 1
			end
		end
		if any then
			blindRun = 0
		else
			table.insert(r.blind, p)
			if i > 1 then
				local last = walk[i - 1]
				blindRun += math.sqrt((p.x - last.x) ^ 2 + (p.z - last.z) ^ 2)
			end
			r.longestBlindWalk = math.max(r.longestBlindWalk, blindRun)
		end
	end
	return r
end

return Sightlines
