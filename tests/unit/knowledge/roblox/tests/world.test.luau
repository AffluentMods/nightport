--!strict
-- Sightlines, Facade, Dungeon, Town, Landform, WorkQueue and PoiMap.
local Dungeon = require("../modules/Dungeon")
local Facade = require("../modules/Facade")
local Landform = require("../modules/Landform")
local PoiMap = require("../modules/PoiMap")
local Sightlines = require("../modules/Sightlines")
local Town = require("../modules/Town")
local WorkQueue = require("../modules/WorkQueue")
local lib = require("./lib")
local test, near, same = lib.test, lib.near, lib.same

test("a wall hides what is behind it, and a tall tower shows over it", function()
	local wall = { { minX = 40, maxX = 44, minZ = -50, maxZ = 50, top = 20 } }
	local from = { x = 0, z = 0 }
	same(Sightlines.hidden(from, { name = "Hut", x = 100, z = 0, top = 20 }, wall), true)
	same(Sightlines.hidden(from, { name = "Tower", x = 100, z = 0, top = 60 }, wall), false)
	same(Sightlines.hidden(from, { name = "Hut", x = 30, z = 0, top = 20 }, wall), false, "in front of the wall")
	same(Sightlines.hidden(from, { name = "Chest", x = 100, z = 0, top = 2 }, wall), true, "lower than the eye")
	same(Sightlines.hidden(from, { name = "Side", x = 0, z = 90, top = 20 }, wall), false, "beside the wall")
	-- A deep house: its near edge cuts the view, though the line is well above it at the far one.
	local house = { { minX = 40, maxX = 80, minZ = -50, maxZ = 50, top = 20 } }
	same(Sightlines.hidden(from, { name = "Mast", x = 100, z = 0, top = 40 }, house), true)
end)

test("a walk between houses has a blind stretch, and one tower ends it", function()
	local walk = Sightlines.walk({ { x = 0, z = 0 }, { x = 200, z = 0 }, { x = 200, z = 100 } }, 4)
	same(walk[1].x, 0)
	same(walk[#walk].z, 100)
	local houses = {
		{ minX = 20, maxX = 180, minZ = 10, maxZ = 40, top = 30 },
		{ minX = 20, maxX = 180, minZ = -40, maxZ = -10, top = 30 },
	}
	local shop = { name = "Shop", x = 100, z = 80, top = 25 }
	local before = Sightlines.audit(walk, { shop }, houses, 0.05)
	assert(before.longestBlindWalk > 100, `{before.longestBlindWalk}`)
	local tower = { name = "Tower", x = 260, z = 0, top = 90 }
	local after = Sightlines.audit(walk, { shop, tower }, houses, 0.05)
	same(#after.blind, 0)
	same(after.seen.Tower, after.samples)
end)

test("columns line up, the entrance is one, and corners are corners", function()
	local pick = lib.pick(5)
	for _ = 1, 200 do
		local bays = pick(3, 11)
		local plan =
			Facade.plan({ bays = bays, floors = pick(1, 6), door = pick(2, bays - 1), rhythm = { "Tall", "Pair" } })
		local doors = 0
		for floor, row in plan do
			same(#row, bays)
			assert(string.find(row[1], "Corner") and string.find(row[bays], "Corner"))
			for bay, name in row do
				doors += if name == "Entrance" then 1 else 0
				if floor > 1 then
					local kind = string.gsub(name, "^%u%l+", "", 1)
					local under = string.gsub(plan[2][bay], "^%u%l+", "", 1)
					same(kind, under, "window over window")
				end
			end
		end
		same(doors, 1)
	end
	assert(#Facade.problems({ bays = 5, floors = 2, door = 1, rhythm = { "Tall" } }) == 1)
	local wrong = Facade.kitProblems({ Wall = { w = 10, h = 15 }, Door = { w = 7, h = 10 } }, 5)
	same(table.concat(wrong, ";"), "Door is 7 x 10, not a multiple of 5")
end)

local function dungeonText(p: Dungeon.Plan): string
	local out = {}
	for _, r in p.rooms do
		table.insert(out, `{r.x},{r.y},{r.kind}`)
	end
	for _, d in p.doors do
		table.insert(out, `{d.a}-{d.b}{if d.locked then "!" else ""}`)
	end
	return table.concat(out, " ")
end

test("500 seeds: every dungeon can be finished, in order, and has its loops", function()
	local texts, different, looped, detours = {}, 0, 0, 0
	for seed = 1, 500 do
		local count = 4 + seed % 17
		local plan = Dungeon.plan(count, 2, lib.pick(seed))
		same(table.concat(Dungeon.problems(plan), ";"), "", `seed {seed}`)
		same(#plan.rooms, count)
		local locked = 0
		for _, d in plan.doors do
			locked += if d.locked then 1 else 0
		end
		same(locked, 1)
		looped += if #plan.doors > count - 1 then 1 else 0
		detours += if Dungeon.steps(plan, plan.key, true)[plan.exit] >= 2 then 1 else 0
		local text = dungeonText(plan)
		if not texts[text] then
			texts[text] = true
			different += 1
		end
		same(dungeonText(Dungeon.plan(count, 2, lib.pick(seed))), text, "the same seed gives the same dungeon")
	end
	assert(different >= 450, `{different} different ones`)
	assert(looped >= 250, `{looped} with a loop`)
	assert(detours >= 400, `{detours} where the key isn't next to the exit`)
end)

test("the check finds a key behind its own door", function()
	local plan = Dungeon.plan(8, 0, lib.pick(1))
	plan.key = plan.exit
	same(Dungeon.problems(plan)[1], "the key is behind its own door")
	for _, d in plan.doors do
		d.locked = false
	end
	same(Dungeon.problems(plan)[1], "the exit can be reached without the key")
end)

test("200 towns: nothing overlaps, everything is used, every lot is on a street", function()
	local rules = { street = 24, block = 160, lot = 30, depth = 40 }
	for seed = 1, 200 do
		local pick = lib.pick(seed)
		local area = { x = -300, z = 100, w = pick(80, 700), d = pick(80, 700) }
		local plan = Town.plan(area, rules, pick)
		local size = 0
		local parts = table.clone(plan.blocks)
		table.move(plan.streets, 1, #plan.streets, #parts + 1, parts)
		for i, a in parts do
			size += a.w * a.d
			for k = i + 1, #parts do
				assert(not Town.overlap(a, parts[k]), `seed {seed}: two parts overlap`)
			end
		end
		near(size, area.w * area.d, 1e-6, "all ground is block or street")
		for i, lot in plan.lots do
			local r = lot.rect
			local front = if lot.front == "north" or lot.front == "south" then r.w else r.d
			assert(front >= rules.lot, `seed {seed}: a lot of {front}`)
			-- One stud in front of the middle of the front.
			local x, z = r.x + r.w / 2, r.z + r.d / 2
			if lot.front == "north" then
				z = r.z - 1
			elseif lot.front == "south" then
				z = r.z + r.d + 1
			elseif lot.front == "west" then
				x = r.x - 1
			else
				x = r.x + r.w + 1
			end
			local ok = x < area.x or x > area.x + area.w or z < area.z or z > area.z + area.d
			for _, s in plan.streets do
				ok = ok or (x >= s.x and x <= s.x + s.w and z >= s.z and z <= s.z + s.d)
			end
			assert(ok, `seed {seed}: lot {i} has no street`)
			for k = i + 1, #plan.lots do
				assert(not Town.overlap(r, plan.lots[k].rect), `seed {seed}: two lots overlap`)
			end
		end
	end
end)

local ISLAND = { seed = 7, radius = 400, hills = 90, flat = { { x = 60, z = -40, r = 40, y = 12 } } }

test("ground is the same from any side, has a flat town, water around it, and no steep seams", function()
	near(Landform.height(math.noise, ISLAND, 60, -40), 12, 1e-9)
	near(Landform.height(math.noise, ISLAND, 80, -20), 12, 1e-9, "28 studs from its middle")
	local highest = -math.huge
	for a = 0, 71 do
		local dx, dz = math.cos(math.rad(5 * a)), math.sin(math.rad(5 * a))
		assert(Landform.height(math.noise, ISLAND, 560 * dx, 560 * dz) < 0, "land past the shore")
		for r = 0, 500, 4 do
			local y = Landform.height(math.noise, ISLAND, r * dx, r * dz)
			highest = math.max(highest, y)
			local s = Landform.slope(math.noise, ISLAND, r * dx, r * dz)
			assert(s < 4, `a slope of {s} at {r}`)
		end
	end
	assert(highest > 40 and highest < 110, `highest {highest}`)
	same(Landform.ground(30, 2), "Rock")
	same(Landform.ground(1, 0.1), "Sand")
	same(Landform.ground(30, 0.7), "Ground")
	same(Landform.ground(30, 0.1), "Grass")
end)

test("work stays in its time, goes nearest first, and always ends", function()
	local q = WorkQueue.new()
	local time, order = 0, {}
	for i = 1, 60 do
		WorkQueue.add(q, {
			key = `c{i}`,
			x = (i * 37) % 61,
			z = 0,
			run = function()
				time += 0.001
				table.insert(order, (i * 37) % 61)
			end,
		})
	end
	local frames = 0
	while q.waiting > 0 do
		local before = time
		local ran = WorkQueue.step(q, 0, 0, 0.004, function()
			return time
		end)
		assert(ran >= 1 and time - before <= 0.0051, `{time - before} s in one frame`)
		frames += 1
	end
	assert(frames >= 12 and frames <= 20, `{frames} frames`)
	for i = 2, #order do
		assert(order[i] >= order[i - 1], "nearest first")
	end
end)

test("work nobody needs is dropped, one failure stops nothing, one key is one job", function()
	local q = WorkQueue.new()
	local ran = {}
	local function job(key: string, x: number, run: (() -> ())?): WorkQueue.Job
		return {
			key = key,
			x = x,
			z = 0,
			run = run or function()
				table.insert(ran, key)
			end,
		}
	end
	WorkQueue.add(q, job("near", 1))
	WorkQueue.add(q, job("near", 1))
	WorkQueue.add(
		q,
		job("bad", 0, function()
			error("no such piece")
		end)
	)
	WorkQueue.add(q, job("far", 900))
	same(q.waiting, 3)
	same(
		WorkQueue.drop(q, function(j)
			return j.x < 500
		end),
		1
	)
	local still = function()
		return 0
	end
	same(WorkQueue.step(q, 0, 0, 1, still), 2)
	same(table.concat(ran, " "), "near")
	assert(string.find(q.failed.bad, "no such piece"))
	same(WorkQueue.step(q, 0, 0, 1, still), 0)
end)

test("places keep apart, and no walk across the map is empty for long", function()
	for seed = 1, 50 do
		local pick = lib.pick(seed)
		local ground = {}
		for x = -400, 400, 20 do
			for z = -400, 400, 20 do
				if x * x + z * z < 160000 then
					table.insert(ground, { x = x, z = z })
				end
			end
		end
		local fixed = { { x = 0, z = 0 } }
		local all = PoiMap.spread(ground, fixed, 40, 90, pick)
		table.insert(all, fixed[1])
		for i, a in all do
			for k = i + 1, #all do
				local b = all[k]
				assert((a.x - b.x) ^ 2 + (a.z - b.z) ^ 2 >= 90 * 90, "too close")
			end
		end
		local _, gap = PoiMap.emptiest(ground, all)
		assert(gap <= 170, `seed {seed}: {gap} studs to anything`)
	end
end)

lib.done("world")
