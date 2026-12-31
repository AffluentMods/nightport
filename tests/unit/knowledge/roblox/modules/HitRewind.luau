--!strict
-- Judges a melee claim against where the target was when the attacker saw it. Server only: the client sends a target
-- and a time, never a position, a distance or damage.
local HitRewind = {}

export type Pose = { t: number, x: number, y: number, z: number }
export type History = { keep: number, poses: { Pose } }
export type Rules = {
	reach: number, -- weapon length plus both bodies' radius, in studs
	halfAngle: number, -- half of the swing's arc, in radians
	maxRewind: number, -- seconds; a slower player has to aim ahead
	slack: number, -- studs for what sampling and interpolation get wrong
}

function HitRewind.history(keep: number): History
	return { keep = keep, poses = {} }
end

function HitRewind.record(h: History, t: number, x: number, y: number, z: number)
	local last = h.poses[#h.poses]
	if last and t <= last.t then
		return -- a clock that stands still or goes back adds nothing
	end
	table.insert(h.poses, { t = t, x = x, y = y, z = z })
	-- One pose older than the window stays, so its edge can be interpolated.
	while #h.poses > 2 and h.poses[2].t <= t - h.keep do
		table.remove(h.poses, 1)
	end
end

-- A teleport or respawn is no movement: forget what was before it.
function HitRewind.cut(h: History)
	table.clear(h.poses)
end

function HitRewind.at(h: History, t: number): Pose?
	local n = #h.poses
	if n == 0 or t < h.poses[1].t then
		return nil
	end
	for i = n, 1, -1 do
		local a = h.poses[i]
		if a.t <= t then
			local b = h.poses[i + 1]
			if not b then
				return a
			end
			local k = (t - a.t) / (b.t - a.t)
			return { t = t, x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, z = a.z + (b.z - a.z) * k }
		end
	end
	return nil
end

-- facing: the attacker's flat look direction on the server, any length above zero.
function HitRewind.judge(
	target: History,
	attacker: Pose,
	facing: { x: number, z: number },
	claimed: number,
	now: number,
	rules: Rules
): (boolean, string)
	if claimed ~= claimed or math.abs(claimed) == math.huge then
		return false, "no time"
	end
	if claimed > now + 0.05 then
		return false, "from the future"
	end
	-- Too old is clamped, not refused: a slow connection still hits what stands still.
	local seen = HitRewind.at(target, math.clamp(claimed, now - rules.maxRewind, now))
	if not seen then
		return false, "no history"
	end
	local dx, dy, dz = seen.x - attacker.x, seen.y - attacker.y, seen.z - attacker.z
	local flat = math.sqrt(dx * dx + dz * dz)
	if math.sqrt(flat * flat + dy * dy) > rules.reach + rules.slack then
		return false, "too far"
	end
	local length = math.sqrt(facing.x ^ 2 + facing.z ^ 2)
	-- Bodies that overlap have no direction between them.
	if flat > 1 and length > 0 then
		local cosine = (dx * facing.x + dz * facing.z) / (flat * length)
		if math.acos(math.clamp(cosine, -1, 1)) > rules.halfAngle then
			return false, "outside the arc"
		end
	end
	return true, "hit"
end

return HitRewind
