--!strict
-- The height and ground of an island as a formula of the place and the seed: the same on every server, for any chunk,
-- in any order. noise(x, y, z) is math.noise.
local Landform = {}

export type Noise = (number, number, number) -> number
export type Shape = {
	seed: number,
	radius: number, -- studs to the shore
	hills: number, -- studs from the shore to the highest ground
	flat: { { x: number, z: number, r: number, y: number } }, -- places to build on, leveled before the hills
}

local function ease(k: number): number
	local c = math.clamp(k, 0, 1)
	return c * c * (3 - 2 * c)
end

-- Several sizes of noise, each half as strong as the one before. About -1 to 1.
function Landform.layers(noise: Noise, seed: number, x: number, z: number, size: number, count: number): number
	local sum, strength, total = 0, 1, 0
	for i = 1, count do
		local scale = 2 ^ (i - 1) / size
		-- math.noise is 0 at whole numbers: the odd offsets keep the grid from showing.
		sum += strength * noise(x * scale + 0.37, z * scale + 0.73, seed + i * 17.13)
		total += strength
		strength /= 2
	end
	return sum / total
end

function Landform.height(noise: Noise, s: Shape, x: number, z: number): number
	local out = math.sqrt(x * x + z * z) / s.radius
	-- The shore wobbles, so the island isn't a coin.
	out += 0.18 * Landform.layers(noise, s.seed, x, z, s.radius, 2)
	local land = ease((1 - out) / 0.35)
	local hills = 0.5 + 0.5 * math.clamp(1.6 * Landform.layers(noise, s.seed + 91, x, z, s.radius / 2, 4), -1, 1)
	local y = -12 + land * (14 + s.hills * hills * ease((1 - out) / 0.8))
	for _, f in s.flat do
		local d = math.sqrt((x - f.x) ^ 2 + (z - f.z) ^ 2)
		-- Level inside r, and back to the hills over as much again.
		local k = 1 - ease((d - f.r) / f.r)
		y += (f.y - y) * k
	end
	return y
end

-- Rise over run across 4 studs, the size of one voxel.
function Landform.slope(noise: Noise, s: Shape, x: number, z: number): number
	local dx = Landform.height(noise, s, x + 2, z) - Landform.height(noise, s, x - 2, z)
	local dz = Landform.height(noise, s, x, z + 2) - Landform.height(noise, s, x, z - 2)
	return math.sqrt(dx * dx + dz * dz) / 4
end

-- Names of Enum.Material. Slope goes first: grass on a cliff is what gives generated ground away.
function Landform.ground(y: number, slope: number): string
	return if slope > 1 then "Rock" elseif y < 3 then "Sand" elseif slope > 0.6 then "Ground" else "Grass"
end

return Landform
