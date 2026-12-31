--!strict
-- FlowField, RoleRoster, Needs, PlotSave and LapTracker.
local FlowField = require("../modules/FlowField")
local LapTracker = require("../modules/LapTracker")
local Needs = require("../modules/Needs")
local PlotSave = require("../modules/PlotSave")
local RoleRoster = require("../modules/RoleRoster")
local lib = require("./lib")
local test, near, same = lib.test, lib.near, lib.same

-- Text to a grid: # is a wall, ~ is mud that costs 5.
local function grid(rows: { string }): FlowField.Grid
	local g = FlowField.grid(#rows[1], #rows)
	for y, row in rows do
		for x = 1, #row do
			local c = string.sub(row, x, x)
			g.cost[FlowField.index(g.w, x, y)] = if c == "#" then math.huge elseif c == "~" then 5 else 1
		end
	end
	return g
end

test("around a wall, never through it and never across its corner", function()
	local g = grid({ "..........", "..######..", "..#....#..", "..#....#..", ".........." })
	local goal = FlowField.index(g.w, 5, 3)
	local f = FlowField.build(g, { goal })
	for start = 1, g.w * g.h do
		if g.cost[start] < math.huge then
			local at, steps = start, 0
			while at ~= goal do
				local to = FlowField.step(f, at)
				assert(to and to > 0, `no way from {start}`)
				assert(g.cost[to] < math.huge, "into a wall")
				local x, y = (at - 1) % g.w + 1, (at - 1) // g.w + 1
				local nx, ny = (to - 1) % g.w + 1, (to - 1) // g.w + 1
				assert(g.cost[FlowField.index(g.w, nx, y)] < math.huge, "across a corner")
				assert(g.cost[FlowField.index(g.w, x, ny)] < math.huge, "across a corner")
				assert(f.dist[to] < f.dist[at], "nearer with each step")
				at = to
				steps += 1
				assert(steps < 60)
			end
		end
	end
end)

test("closed in means no way, and mud is walked around when that is shorter", function()
	local shut = grid({ ".....", ".###.", ".#.#.", ".###.", "....." })
	local f = FlowField.build(shut, { 1 })
	same(FlowField.step(f, FlowField.index(5, 3, 3)), nil)
	same(FlowField.step(f, 1), 0, "at the goal")
	local mud = grid({ ".....", "~~~~.", "....." })
	local way = FlowField.build(mud, { FlowField.index(5, 1, 1) })
	-- Straight up through the mud is 6, around it 8 and more: through. With two rows of mud, around.
	same(FlowField.step(way, FlowField.index(5, 1, 3)), FlowField.index(5, 1, 2))
	local deep = grid({ ".....", "~~~~.", "~~~~.", "....." })
	local around = FlowField.build(deep, { FlowField.index(5, 1, 1) })
	same(FlowField.step(around, FlowField.index(5, 1, 4)), FlowField.index(5, 2, 4))
end)

test("one search serves fifty walkers, and a new wall is answered with one more", function()
	local g = FlowField.grid(64, 64)
	local pick = lib.pick(9)
	for _ = 1, 900 do
		g.cost[pick(1, 4096)] = math.huge
	end
	local goal = FlowField.index(64, 32, 32)
	g.cost[goal] = 1
	local f = FlowField.build(g, { goal })
	local arrived, asked = 0, 0
	while asked < 50 do
		local at = pick(1, 4096)
		if f.dist[at] < math.huge then
			asked += 1
			for _ = 1, 400 do
				local to = FlowField.step(f, at)
				if to == 0 then
					arrived += 1
					break
				end
				at = to :: number
			end
		end
	end
	same(arrived, 50)
end)

local ROLES: { [string]: RoleRoster.Role } = {
	Visitor = {},
	Doctor = { cap = 2 },
	Guard = { share = 0.25 },
}

test("roles keep their limits, and who asked first gets the free place", function()
	local s = RoleRoster.new(ROLES, "Visitor")
	for user = 1, 8 do
		RoleRoster.join(s, user, 0)
	end
	same(RoleRoster.ask(s, 1, "Doctor", 0), "ok")
	same(RoleRoster.ask(s, 2, "Doctor", 0), "ok")
	same(RoleRoster.ask(s, 3, "Doctor", 0), "waiting")
	same(select(2, RoleRoster.ask(s, 4, "Doctor", 0)), 2, "second in line")
	same(RoleRoster.ask(s, 5, "Guard", 0), "ok")
	same(RoleRoster.ask(s, 6, "Guard", 0), "ok")
	same(RoleRoster.ask(s, 7, "Guard", 0), "waiting", "a quarter of 8 is 2")
	same(RoleRoster.ask(s, 8, "King", 0), "no")
	RoleRoster.leave(s, 1, 10, 0)
	same(select(2, RoleRoster.ask(s, 8, "Doctor", 10)), 3, "a place is free, but others asked before")
	local filled = RoleRoster.fill(s, 10)
	same(#filled, 1)
	same(filled[1].user, 3)
	same(s.of[3], "Doctor")
	same(s.of[4], "Visitor", "still waits")
end)

test("a dropped connection keeps the place for a while, and then gives it up", function()
	local s = RoleRoster.new(ROLES, "Visitor")
	for user = 1, 4 do
		RoleRoster.join(s, user, 0)
	end
	RoleRoster.ask(s, 1, "Doctor", 0)
	RoleRoster.ask(s, 2, "Doctor", 0)
	RoleRoster.ask(s, 3, "Doctor", 0)
	RoleRoster.leave(s, 1, 5, 60)
	same(#RoleRoster.fill(s, 30), 0, "kept")
	same(RoleRoster.join(s, 1, 40), "Doctor")
	RoleRoster.leave(s, 1, 50, 60)
	same(RoleRoster.fill(s, 111)[1].user, 3)
	same(next(s.kept), nil, "nothing is left over")
	same(RoleRoster.join(s, 1, 120), "Visitor")
end)

local NEEDS: { [string]: Needs.Need } = {
	Food = { perMinute = 10, warnAt = 30, harm = 2 },
	Warmth = { perMinute = 20, warnAt = 30, harm = 5 },
}

test("hunger is the same at any tick, and warns once", function()
	for _, tick in { 0.1, 1, 7, 600 } do
		local s = Needs.new(NEEDS)
		local harm, warned = 0, 0
		for _ = 1, math.floor(600 / tick + 0.5) do
			local told = Needs.step(s, NEEDS, tick, { Warmth = 0 })
			harm += told.harm
			warned += #told.warn
		end
		same(warned, 1, `warnings at {tick}`)
		local played = math.floor(600 / tick + 0.5) * tick
		near(harm, math.max(0, played - 600) * 2, 1e-6, `harm at {tick}`)
		near(s.value.Food, math.max(0, 100 - played / 6), 1e-6)
		same(s.value.Warmth, 100, "warm by the fire")
	end
	local s = Needs.new(NEEDS)
	near(Needs.step(s, NEEDS, 660, { Warmth = 0 }).harm, 120, 1e-6, "one late step hurts for the last minute only")
end)

test("eating brings the warning back only after a real recovery, and time away kills nobody", function()
	local s = Needs.new(NEEDS)
	Needs.step(s, NEEDS, 430, { Warmth = 0 })
	Needs.give(s, NEEDS, "Food", 3)
	same(#Needs.step(s, NEEDS, 30, { Warmth = 0 }).warn, 0)
	Needs.give(s, NEEDS, "Food", 60)
	same(#Needs.step(s, NEEDS, 360, { Warmth = 0 }).warn, 1)
	local fresh = Needs.new(NEEDS)
	Needs.away(fresh, NEEDS, 600)
	near(fresh.value.Food, 90, 1e-9)
	Needs.away(fresh, NEEDS, 1e9)
	same(fresh.value.Food, 40)
	fresh.value.Food = 12
	Needs.away(fresh, NEEDS, 1e9)
	same(fresh.value.Food, 12, "never worse than the floor, never better than before")
end)

local KINDS = {
	Floor = { w = 2, d = 2, h = 1 },
	Wall = { w = 2, d = 1, h = 3 },
	Roof = { w = 2, d = 2, h = 1 },
}

test("a piece needs ground under it, free room, and the plot", function()
	local p = PlotSave.new(16, 12)
	local function try(kind: string, x: number, y: number, z: number, turn: number): string
		return select(2, PlotSave.place(p, KINDS, { kind = kind, x = x, y = y, z = z, turn = turn }))
	end
	same(try("Floor", 0, 0, 0, 0), "ok")
	same(try("Floor", 1, 0, 1, 0), "something is there")
	same(try("Wall", 0, 1, 0, 1), "ok")
	same(try("Roof", 4, 4, 4, 0), "nothing under it")
	same(try("Roof", 0, 4, 0, 0), "ok")
	same(try("Floor", 15, 0, 0, 0), "outside the plot")
	same(try("Wall", 15, 0, 0, 1), "ok", "turned it fits")
	same(try("Wall", 0.5, 0, 6, 0), "outside the plot")
	same(try("Wall", 0 / 0, 0, 6, 0), "outside the plot")
	same(try("Bomb", 8, 0, 8, 0), "unknown piece")
	same(try("Wall", 8, 0, 8, 7), "bad turn")
	same(#p.pieces, 4)
end)

test("a hundred bases come back whole, in any order of building", function()
	for seed = 1, 100 do
		local pick = lib.pick(seed)
		local p = PlotSave.new(16, 12)
		local names = { "Floor", "Wall", "Roof" }
		for _ = 1, 300 do
			local piece = {
				kind = names[pick(1, 3)],
				x = pick(0, 15),
				y = pick(0, 6),
				z = pick(0, 15),
				turn = pick(0, 3),
			}
			PlotSave.place(p, KINDS, piece)
		end
		assert(#p.pieces > 20)
		local raw = PlotSave.save(p)
		local back, how = PlotSave.load(raw, KINDS, 16, 12)
		assert(back, how)
		same(#back.pieces, #p.pieces, `seed {seed}`)
		same(#back.unknown, 0)
		for cell in p.cells do
			assert(back.cells[cell], "a cell is missing")
		end
	end
end)

test("an old save opens, an unknown piece is kept, and a broken save is never an empty plot", function()
	local rows: { { any } } = { { "Roof", 0, 1, 0 }, { "Floor", 0, 0, 0 }, { "Lamp", 4, 0, 4 } }
	local old = { v = 1, p = rows }
	local plot = PlotSave.load(old, KINDS, 16, 12)
	assert(plot)
	same(#plot.pieces, 2)
	local again = PlotSave.save(plot)
	same(again.v, 2)
	same(#again.p, 3, "the lamp of another version is still there")
	same(PlotSave.load(nil, KINDS, 16, 12) ~= nil, true, "a new player")
	for _, bad in { "text", 5, {}, { v = 1 }, { v = "1", p = {} } } :: { any } do
		same(select(2, PlotSave.load(bad, KINDS, 16, 12)), "unreadable")
	end
	same(select(2, PlotSave.load({ v = 9, p = {} }, KINDS, 16, 12)), "from a newer version")
end)

test("only gates in order count: no cut corner, no wrong way, no teleport", function()
	local r = LapTracker.new(4, 2, 1, 0)
	LapTracker.add(r, 1)
	same(LapTracker.pass(r, 1, 3, 5), "wrong gate", "a cut corner")
	same(LapTracker.pass(r, 1, 1, 5), "same gate", "back over the start")
	same(LapTracker.pass(r, 1, 4, 5), "wrong gate", "the wrong way round")
	same(LapTracker.pass(r, 1, 2, 0.5), "too fast")
	local said = {}
	for i, gate in { 2, 3, 4, 1, 2, 3, 4, 1 } do
		table.insert(said, LapTracker.pass(r, 1, gate, i * 5))
	end
	same(table.concat(said, " "), "gate gate gate lap gate gate gate finish")
	same(table.concat(r.cars[1].times, " "), "20 20")
	same(LapTracker.pass(r, 1, 2, 50), "not racing")
end)

test("twelve cars, one leaves, and the order is right at every moment", function()
	local pick = lib.pick(4)
	local r = LapTracker.new(6, 3, 0.5, 0)
	local at: { [number]: number } = {} -- gates passed, with a fraction
	local speed: { [number]: number } = {}
	for id = 1, 12 do
		LapTracker.add(r, id)
		at[id], speed[id] = 0, pick(80, 120) / 100
	end
	for tick = 1, 400 do
		local now = tick * 0.1
		if tick == 100 then
			LapTracker.leave(r, 5)
		end
		local toNext = {}
		for id in r.cars do
			local before = math.floor(at[id])
			at[id] += speed[id] * 0.06 * pick(5, 15) / 10
			if math.floor(at[id]) > before then
				LapTracker.pass(r, id, math.floor(at[id]) % 6 + 1, now)
			end
			toNext[id] = 1 - at[id] % 1
		end
		local order = LapTracker.order(r, toNext)
		same(#order, if tick >= 100 then 11 else 12)
		for i = 2, #order do
			local a, b = r.cars[order[i - 1]], r.cars[order[i]]
			if a.finished or b.finished then
				assert((a.finished or math.huge) <= (b.finished or math.huge), "finished first stays first")
			else
				assert(at[a.id] >= at[b.id], `{a.id} before {b.id} at {tick}`)
			end
		end
	end
	same(r.cars[5], nil)
end)

test("help goes to the back only, and never decides the race", function()
	same(LapTracker.help(1, 12, 0), 1)
	same(LapTracker.help(4, 12, 30), 1)
	near(LapTracker.help(12, 12, 30), 1.06, 1e-9)
	same(LapTracker.help(12, 12, 1), 1, "close behind needs none")
	same(LapTracker.help(1, 1, 99), 1)
end)

lib.done("life")
