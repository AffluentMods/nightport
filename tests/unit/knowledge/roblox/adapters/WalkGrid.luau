--!strict
-- Reads a flat arena into a FlowField grid. Server only. Type-checked against the engine's definitions, not run in
-- Studio. One floor only: a building with stairs needs PathfindingService, or one grid for each floor.
local FlowField = require("../modules/FlowField")

local WalkGrid = {}

-- corner: the arena's low corner at floor height. cell: studs, at least as wide as the widest agent.
function WalkGrid.read(corner: Vector3, w: number, h: number, cell: number, ignore: { Instance }): FlowField.Grid
	local g = FlowField.grid(w, h)
	local rules = OverlapParams.new()
	rules.FilterType = Enum.RaycastFilterType.Exclude
	rules.FilterDescendantsInstances = ignore
	rules.RespectCanCollide = true
	rules.MaxParts = 1
	-- From just over the floor to head height, so a curb or a carpet is no wall.
	local size = Vector3.new(cell * 0.9, 4, cell * 0.9)
	for y = 1, h do
		for x = 1, w do
			local middle = corner + Vector3.new((x - 0.5) * cell, 3.2, (y - 0.5) * cell)
			if #workspace:GetPartBoundsInBox(CFrame.new(middle), size, rules) > 0 then
				g.cost[FlowField.index(w, x, y)] = math.huge
			end
		end
	end
	return g
end

function WalkGrid.cell(corner: Vector3, w: number, h: number, cell: number, at: Vector3): number?
	local x, y = (at.X - corner.X) // cell + 1, (at.Z - corner.Z) // cell + 1
	return if x >= 1 and x <= w and y >= 1 and y <= h then FlowField.index(w, x, y) else nil
end

function WalkGrid.middle(corner: Vector3, w: number, cell: number, i: number): Vector3
	return corner + Vector3.new(((i - 1) % w + 0.5) * cell, 0, ((i - 1) // w + 0.5) * cell)
end

return WalkGrid
