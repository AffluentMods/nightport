--!strict
-- A thrown or shot thing as a formula. The server and every client get the same path from the same five numbers, so
-- the flight needs no replication, and each step is checked along its whole length, so nothing slips through a wall.
local Ballistic = {}

export type V = { x: number, y: number, z: number }
export type Shot = { from: V, velocity: V, gravity: number, born: number, life: number }

function Ballistic.at(s: Shot, now: number): V
	local t = math.clamp(now - s.born, 0, s.life)
	return {
		x = s.from.x + s.velocity.x * t,
		y = s.from.y + s.velocity.y * t - 0.5 * s.gravity * t * t,
		z = s.from.z + s.velocity.z * t,
	}
end

-- The pieces of the path between two moments, each a straight cast no longer than maxStep studs.
function Ballistic.pieces(s: Shot, before: number, now: number, maxStep: number): { { a: V, b: V } }
	local t0, t1 = math.max(before, s.born), math.min(now, s.born + s.life)
	local out = {}
	if t1 <= t0 then
		return out
	end
	local function speed(at: number): number
		return math.sqrt(s.velocity.x ^ 2 + (s.velocity.y - s.gravity * (at - s.born)) ^ 2 + s.velocity.z ^ 2)
	end
	-- The path is fastest at one of its ends.
	local n = math.max(1, math.ceil(math.max(speed(t0), speed(t1)) * (t1 - t0) / maxStep))
	local a = Ballistic.at(s, t0)
	for i = 1, n do
		local b = Ballistic.at(s, t0 + (t1 - t0) * i / n)
		table.insert(out, { a = a, b = b })
		a = b
	end
	return out
end

-- Where to aim at something that keeps going as it goes. nil: it outruns the shot.
function Ballistic.lead(from: V, target: V, moving: V, speed: number, gravity: number): (V?, number)
	local dx, dy, dz = target.x - from.x, target.y - from.y, target.z - from.z
	local a = moving.x ^ 2 + moving.y ^ 2 + moving.z ^ 2 - speed ^ 2
	local b = 2 * (dx * moving.x + dy * moving.y + dz * moving.z)
	local c = dx * dx + dy * dy + dz * dz
	local t: number
	if math.abs(a) < 1e-6 then
		t = if b < 0 then -c / b else -1
	else
		local under = b * b - 4 * a * c
		if under < 0 then
			return nil, 0
		end
		local r1, r2 = (-b - math.sqrt(under)) / (2 * a), (-b + math.sqrt(under)) / (2 * a)
		local low, high = math.min(r1, r2), math.max(r1, r2)
		t = if low > 0 then low else high
	end
	if t <= 0 then
		return nil, 0
	end
	-- Aim above the meeting point by what gravity takes off on the way.
	return {
		x = target.x + moving.x * t,
		y = target.y + moving.y * t + 0.5 * gravity * t * t,
		z = target.z + moving.z * t,
	},
		t
end

return Ballistic
