--!strict
-- Plans the front of a building on a 5-stud grid: a base, a body and a top, columns that line up, and one entrance.
-- Gives names of kit pieces, never Instances, so the same plan can be checked, saved and built.
local Facade = {}

export type Spec = {
	bays: number, -- pieces across, corners included
	floors: number,
	door: number, -- the bay with the entrance, never a corner
	rhythm: { string }, -- window kinds counted outward from the entrance, such as { "Tall", "Pair" }
}
export type Plan = { { string } } -- [floor][bay], floor 1 is the ground

function Facade.problems(s: Spec): { string }
	local out = {}
	if s.bays < 3 then
		table.insert(out, "needs at least 3 bays: two corners and an entrance")
	end
	if s.floors < 1 then
		table.insert(out, "needs a floor")
	end
	if s.door <= 1 or s.door >= s.bays then
		table.insert(out, "the entrance can't be in a corner")
	end
	if #s.rhythm == 0 then
		table.insert(out, "needs a window kind")
	end
	return out
end

function Facade.plan(s: Spec): Plan
	local wrong = Facade.problems(s)
	assert(#wrong == 0, table.concat(wrong, "; "))
	local plan: Plan = {}
	for floor = 1, s.floors do
		local row = table.create(s.bays, "")
		for bay = 1, s.bays do
			local corner = bay == 1 or bay == s.bays
			-- The same distance from the entrance gives the same kind on every floor: columns line up by themselves.
			local kind = s.rhythm[(math.abs(bay - s.door) - 1) % #s.rhythm + 1]
			if floor == 1 then
				row[bay] = if corner then "BaseCorner" elseif bay == s.door then "Entrance" else "Base" .. kind
			else
				local part = if floor == s.floors then "Top" else "Body"
				row[bay] = if corner then part .. "Corner" elseif bay == s.door then part .. "Center" else part .. kind
			end
		end
		plan[floor] = row
	end
	return plan
end

-- Every piece of a kit has to measure a whole number of the smallest one, or walls end in gaps.
function Facade.kitProblems(sizes: { [string]: { w: number, h: number } }, grid: number): { string }
	local out = {}
	for name, s in sizes do
		if s.w < grid or s.h < grid or s.w % grid ~= 0 or s.h % grid ~= 0 then
			table.insert(out, `{name} is {s.w} x {s.h}, not a multiple of {grid}`)
		end
	end
	table.sort(out)
	return out
end

return Facade
