--!strict
-- Splits a rectangle into blocks by streets and blocks into lots, so that every lot has a street in front of it.
-- The rectangle itself has to lie inside a ring road. Plans in studs from above. pick(a, b) gives a whole number from a to b.
local Town = {}

export type Rect = { x: number, z: number, w: number, d: number }
export type Lot = { rect: Rect, front: "north" | "south" | "east" | "west", block: number }
export type Plan = { streets: { Rect }, blocks: { Rect }, lots: { Lot } }
export type Rules = {
	street: number, -- width
	block: number, -- a block is split while a side is longer than this
	lot: number, -- the least width of a lot along its street
	depth: number, -- how far a lot goes back
}

function Town.overlap(a: Rect, b: Rect): boolean
	return a.x < b.x + b.w and b.x < a.x + a.w and a.z < b.z + b.d and b.z < a.z + a.d
end

local function cut(plan: Plan, r: Rect, rules: Rules, pick: (number, number) -> number)
	local long = math.max(r.w, r.d)
	-- Both halves have to stay deep enough for lots on two sides.
	local least = 2 * rules.depth
	if long <= rules.block or long < 2 * least + rules.street then
		table.insert(plan.blocks, r)
		return
	end
	-- Somewhere in the middle third: even enough to walk, uneven enough not to look like a spreadsheet.
	local share = pick(35, 65) / 100
	local first = math.clamp(math.floor((long - rules.street) * share), least, long - rules.street - least)
	if r.w >= r.d then
		table.insert(plan.streets, { x = r.x + first, z = r.z, w = rules.street, d = r.d })
		cut(plan, { x = r.x, z = r.z, w = first, d = r.d }, rules, pick)
		local x = r.x + first + rules.street
		cut(plan, { x = x, z = r.z, w = r.x + r.w - x, d = r.d }, rules, pick)
	else
		table.insert(plan.streets, { x = r.x, z = r.z + first, w = r.w, d = rules.street })
		cut(plan, { x = r.x, z = r.z, w = r.w, d = first }, rules, pick)
		local z = r.z + first + rules.street
		cut(plan, { x = r.x, z = z, w = r.w, d = r.z + r.d - z }, rules, pick)
	end
end

function Town.plan(area: Rect, rules: Rules, pick: (number, number) -> number): Plan
	assert(area.w >= 2 * rules.depth and area.d >= 2 * rules.depth, "too small for lots on two sides")
	local plan: Plan = { streets = {}, blocks = {}, lots = {} }
	cut(plan, area, rules, pick)
	for i, b in plan.blocks do
		-- Two rows, back to back, along the longer side. What is between them is the courtyard.
		local wide = b.w >= b.d
		local long = if wide then b.w else b.d
		local n = math.max(1, math.floor(long / rules.lot))
		for k = 0, n - 1 do
			local from, to = math.floor(long * k / n), math.floor(long * (k + 1) / n)
			if wide then
				local low = { x = b.x + from, z = b.z, w = to - from, d = rules.depth }
				local high = { x = b.x + from, z = b.z + b.d - rules.depth, w = to - from, d = rules.depth }
				table.insert(plan.lots, { rect = low, front = "north", block = i })
				table.insert(plan.lots, { rect = high, front = "south", block = i })
			else
				local low = { x = b.x, z = b.z + from, w = rules.depth, d = to - from }
				local high = { x = b.x + b.w - rules.depth, z = b.z + from, w = rules.depth, d = to - from }
				table.insert(plan.lots, { rect = low, front = "west", block = i })
				table.insert(plan.lots, { rect = high, front = "east", block = i })
			end
		end
	end
	return plan
end

return Town
