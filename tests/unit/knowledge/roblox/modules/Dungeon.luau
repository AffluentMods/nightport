--!strict
-- Lays out a dungeon as rooms and doors before anything is built: one way through, some loops, and a locked door whose
-- key is always reachable first. pick(a, b) gives a whole number from a to b: Random:NextInteger in Roblox.
local Dungeon = {}

export type Room = { id: number, x: number, y: number, kind: string, depth: number }
export type Door = { a: number, b: number, locked: boolean }
export type Plan = { rooms: { Room }, doors: { Door }, start: number, key: number, exit: number }
export type Pick = (number, number) -> number

local SIDES = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } }

local function links(plan: Plan, withKey: boolean): { [number]: { number } }
	local out: { [number]: { number } } = {}
	for _, r in plan.rooms do
		out[r.id] = {}
	end
	for _, d in plan.doors do
		if withKey or not d.locked then
			table.insert(out[d.a], d.b)
			table.insert(out[d.b], d.a)
		end
	end
	return out
end

-- Steps from a room to every room that can be reached.
function Dungeon.steps(plan: Plan, from: number, withKey: boolean): { [number]: number }
	local near = links(plan, withKey)
	local found: { [number]: number } = { [from] = 0 }
	local queue, head = { from }, 1
	while head <= #queue do
		local id = queue[head]
		head += 1
		for _, other in near[id] do
			if found[other] == nil then
				found[other] = found[id] + 1
				table.insert(queue, other)
			end
		end
	end
	return found
end

-- What would make it unplayable. Run it on every plan before building, also in the live game.
function Dungeon.problems(plan: Plan): { string }
	local out = {}
	local before = Dungeon.steps(plan, plan.start, false)
	local after = Dungeon.steps(plan, plan.start, true)
	if before[plan.key] == nil then
		table.insert(out, "the key is behind its own door")
	end
	if before[plan.exit] ~= nil then
		table.insert(out, "the exit can be reached without the key")
	end
	for _, r in plan.rooms do
		if after[r.id] == nil then
			table.insert(out, `room {r.id} can't be reached`)
		end
	end
	return out
end

function Dungeon.plan(count: number, loops: number, pick: Pick): Plan
	assert(count >= 4, "needs at least 4 rooms")
	local rooms: { Room } = { { id = 1, x = 0, y = 0, kind = "Start", depth = 0 } }
	local doors: { Door } = {}
	local at: { [string]: number } = { ["0,0"] = 1 }
	while #rooms < count do
		-- The newest rooms grow most: long arms with a few branches, not a square blob.
		local from = rooms[if pick(1, 3) > 1 then #rooms else pick(1, #rooms)]
		local side = SIDES[pick(1, 4)]
		local x, y = from.x + side[1], from.y + side[2]
		if at[`{x},{y}`] == nil then
			local id = #rooms + 1
			at[`{x},{y}`] = id
			table.insert(rooms, { id = id, x = x, y = y, kind = "Room", depth = from.depth + 1 })
			table.insert(doors, { a = from.id, b = id, locked = false })
		end
	end
	local plan: Plan = { rooms = rooms, doors = doors, start = 1, key = 1, exit = 1 }
	-- The exit is the deepest room with a single door: the lock on that door splits off nothing else.
	local uses: { [number]: number } = {}
	for _, d in doors do
		uses[d.a] = (uses[d.a] or 0) + 1
		uses[d.b] = (uses[d.b] or 0) + 1
	end
	for _, r in rooms do
		if r.id ~= 1 and uses[r.id] == 1 and r.depth > rooms[plan.exit].depth then
			plan.exit = r.id
		end
	end
	for _, d in doors do
		if d.a == plan.exit or d.b == plan.exit then
			d.locked = true
		end
	end
	-- The key is as far as it gets from the straight way to the exit, so finding it is a trip of its own.
	local toExit = Dungeon.steps(plan, plan.exit, true)
	local best = -1
	for _, r in rooms do
		if r.id ~= plan.exit and r.id ~= 1 then
			local detour = r.depth + toExit[r.id]
			if detour > best then
				best, plan.key = detour, r.id
			end
		end
	end
	rooms[plan.exit].kind, rooms[plan.key].kind = "Exit", "Key"
	-- Loops: a second door between neighbors that have none, never one around the lock.
	local spare: { Door } = {}
	for _, r in rooms do
		for _, side in { SIDES[1], SIDES[3] } do
			local other = at[`{r.x + side[1]},{r.y + side[2]}`]
			if other and other ~= plan.exit and r.id ~= plan.exit then
				local joined = false
				for _, d in doors do
					joined = joined or (d.a == r.id and d.b == other) or (d.a == other and d.b == r.id)
				end
				if not joined then
					table.insert(spare, { a = r.id, b = other, locked = false })
				end
			end
		end
	end
	for _ = 1, math.min(loops, #spare) do
		table.insert(doors, table.remove(spare, pick(1, #spare)) :: Door)
	end
	return plan
end

return Dungeon
