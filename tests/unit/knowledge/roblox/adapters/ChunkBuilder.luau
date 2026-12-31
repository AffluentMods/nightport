--!strict
-- Fills one chunk of terrain from Landform. Type-checked against the engine's definitions, not run in Studio.
-- Put one call in a WorkQueue job for each chunk.
local Landform = require("../modules/Landform")

local ChunkBuilder = {}

local VOXEL = 4

-- x, z: the chunk's low corner, a multiple of 4. size: its width in studs, 64 to start with. low, high: the lowest and
-- highest ground there can be, multiples of 4.
function ChunkBuilder.write(shape: Landform.Shape, x: number, z: number, size: number, low: number, high: number)
	local across, up = size // VOXEL, (high - low) // VOXEL
	local materials: { { { Enum.Material } } } = table.create(across)
	local filled: { { { number } } } = table.create(across)
	for i = 1, across do
		materials[i], filled[i] = table.create(up), table.create(up)
		for j = 1, up do
			materials[i][j] = table.create(across, Enum.Material.Air)
			filled[i][j] = table.create(across, 0)
		end
		for k = 1, across do
			-- The middle of the column, so that neighbor chunks agree without talking to each other.
			local px, pz = x + (i - 0.5) * VOXEL, z + (k - 0.5) * VOXEL
			local y = Landform.height(math.noise, shape, px, pz)
			local name = Landform.ground(y, Landform.slope(math.noise, shape, px, pz))
			local material = (Enum.Material :: any)[name] :: Enum.Material
			for j = 1, up do
				local bottom = low + (j - 1) * VOXEL
				local share = math.clamp((y - bottom) / VOXEL, 0, 1)
				if share > 0 then
					materials[i][j][k], filled[i][j][k] = material, share
				elseif bottom < 0 then
					materials[i][j][k], filled[i][j][k] = Enum.Material.Water, 1
				end
			end
		end
	end
	local region = Region3.new(Vector3.new(x, low, z), Vector3.new(x + size, low + up * VOXEL, z + size))
	workspace.Terrain:WriteVoxels(region, VOXEL, materials, filled)
end

return ChunkBuilder
