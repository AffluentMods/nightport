--!strict
-- A tower defense wave played in numbers: enemies are a time on a path, towers are places with a range. 2D, pure.
export type Point = { x: number, y: number }
export type Path = { points: { Point }, at: { number }, length: number }
export type Tower = { x: number, y: number, range: number, damage: number, every: number }
export type Group = { count: number, gap: number, start: number, health: number, speed: number }
export type Result = { killed: number, leaked: number, closest: number, seconds: number }
local WavePlan = {}

function WavePlan.path(points: { Point }): Path
	local at, length = { 0 }, 0
	for i = 2, #points do
		local dx, dy = points[i].x - points[i - 1].x, points[i].y - points[i - 1].y
		length += math.sqrt(dx * dx + dy * dy)
		at[i] = length
	end
	return { points = points, at = at, length = length }
end

-- Where something is that walked this far. The same formula on every client, so only the start has to be sent.
function WavePlan.place(path: Path, distance: number): Point
	for i = 2, #path.points do
		if distance <= path.at[i] then
			local a, b = path.points[i - 1], path.points[i]
			local t = math.max(distance - path.at[i - 1], 0) / (path.at[i] - path.at[i - 1])
			return { x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t }
		end
	end
	return path.points[#path.points]
end

-- Each tower shoots the enemy in range that is closest to the end. closest: how far the best one got, 0 to 1.
function WavePlan.play(path: Path, towers: { Tower }, groups: { Group }): Result
	local STEP = 0.05
	local enemies: { { born: number, speed: number, health: number } } = {}
	for _, g in groups do
		for i = 1, g.count do
			table.insert(enemies, { born = g.start + (i - 1) * g.gap, speed = g.speed, health = g.health })
		end
	end
	local ready = table.create(#towers, 0)
	local r: Result = { killed = 0, leaked = 0, closest = 0, seconds = 0 }
	local tick = 0
	while r.killed + r.leaked < #enemies do
		tick += 1
		local now = tick * STEP
		local walking: { { enemy: any, far: number, x: number, y: number } } = {}
		for _, e in enemies do
			if e.health > 0 and now >= e.born then
				local far = (now - e.born) * e.speed
				r.closest = math.max(r.closest, math.min(far / path.length, 1))
				if far >= path.length then
					e.health = 0
					r.leaked += 1
				else
					local p = WavePlan.place(path, far)
					table.insert(walking, { enemy = e, far = far, x = p.x, y = p.y })
				end
			end
		end
		table.sort(walking, function(a, b)
			return if a.far ~= b.far then a.far > b.far else a.enemy.born < b.enemy.born
		end)
		for i, t in towers do
			if now >= ready[i] then
				for _, w in walking do
					local dx, dy = w.x - t.x, w.y - t.y
					if w.enemy.health > 0 and dx * dx + dy * dy <= t.range * t.range then
						w.enemy.health -= t.damage
						r.killed += if w.enemy.health <= 0 then 1 else 0
						ready[i] = now + t.every
						break
					end
				end
			end
		end
		r.seconds = now
	end
	return r
end

return WavePlan
