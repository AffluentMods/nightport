--!strict
local CollectionPace = require("../modules/CollectionPace")
local FairVote = require("../modules/FairVote")
local JumpReach = require("../modules/JumpReach")
local RoleDeal = require("../modules/RoleDeal")
local Tension = require("../modules/Tension")
local TycoonPlan = require("../modules/TycoonPlan")
local WavePlan = require("../modules/WavePlan")
local lib = require("./lib")

local FIRST: { TycoonPlan.Button } = {
	{ name = "dropper 1", price = 0, adds = 2 },
	{ name = "conveyor", price = 10, adds = 0 },
	{ name = "dropper 2", price = 30, adds = 3 },
	{ name = "walls", price = 60, adds = 0 },
	{ name = "dropper 3", price = 130, adds = 5 },
	{ name = "door", price = 200, adds = 0 },
	{ name = "upgrader", price = 350, adds = 10 },
	{ name = "stairs", price = 600, adds = 0 },
	{ name = "dropper 4", price = 1000, adds = 20 },
}

lib.test("a tycoon's first buttons: the waits in the guide", function()
	local waits = TycoonPlan.play(FIRST, 0, 1)
	local text = {}
	for _, w in waits do
		table.insert(text, tostring(math.round(w.wait)))
	end
	lib.same(table.concat(text, " "), "0 5 15 12 26 20 35 30 50")
	lib.near(waits[#waits].at, 193, 1)
	lib.same(#TycoonPlan.cliffs(waits, 60, 3), 0)
	lib.near(TycoonPlan.play(FIRST, 0, 0.5)[9].at, 386, 2, "half picked up, twice the time")
end)

lib.test("a cliff is found, and so is a button nobody can ever pay", function()
	local bad = table.clone(FIRST)
	bad[7] = { name = "upgrader", price = 1500, adds = 10 }
	local found = TycoonPlan.cliffs(TycoonPlan.play(bad, 0, 1), 60, 3)
	lib.same(found[1], "upgrader: 150 s to wait")
	bad[7] = { name = "upgrader", price = 650, adds = 10 }
	lib.same(TycoonPlan.cliffs(TycoonPlan.play(bad, 0, 1), 90, 3)[1], "upgrader: 65 s after 20 s")
	local ok, why = pcall(TycoonPlan.play, { { name = "gate", price = 5, adds = 1 } }, 0, 1)
	lib.same(ok, false)
	assert(string.find(tostring(why), "gate can't be paid", 1, true))
end)

lib.test("coins for the time away stop at the cap, and a clock that runs back gives none", function()
	lib.same(TycoonPlan.away(10, 1000, 4600, 7200, 0.5), 18_000)
	lib.same(TycoonPlan.away(10, 1000, 1e6, 7200, 0.5), 36_000)
	lib.same(TycoonPlan.away(10, 5000, 1000, 7200, 0.5), 0)
end)

local PATH = WavePlan.path({ { x = 0, y = 0 }, { x = 60, y = 0 }, { x = 60, y = 40 }, { x = 0, y = 40 } })
local CORNER = { x = 48, y = 20, range = 24, damage = 10, every = 0.5 }

lib.test("a place on the path is a formula", function()
	lib.same(PATH.length, 160)
	lib.same(WavePlan.place(PATH, 30).x, 30)
	lib.same(WavePlan.place(PATH, 80).y, 20)
	lib.same(WavePlan.place(PATH, 130).x, 30)
	lib.same(WavePlan.place(PATH, 999).x, 0)
	lib.same(WavePlan.place(PATH, -5).x, 0)
end)

lib.test("the wave in the guide: a corner is worth more than the start, and the leak shows", function()
	local wave: { WavePlan.Group } = { { count = 10, gap = 1, start = 0, health = 60, speed = 10 } }
	local corner = WavePlan.play(PATH, { CORNER }, wave)
	local start = WavePlan.play(PATH, { { x = 0, y = -12, range = 24, damage = 10, every = 0.5 } }, wave)
	lib.same(corner.killed, 4)
	lib.same(corner.leaked, 6)
	lib.same(start.killed, 0)
	local two = WavePlan.play(PATH, { CORNER, CORNER }, wave)
	lib.same(two.leaked, 0)
	lib.near(two.closest, 0.56, 0.01)
	local none = WavePlan.play(PATH, {}, wave)
	lib.same(none.leaked, 10)
	lib.near(none.seconds, 9 + 16, 0.1)
end)

lib.test("the same wave twice gives the same result", function()
	local wave: { WavePlan.Group } = {
		{ count = 20, gap = 0.4, start = 0, health = 30, speed = 14 },
		{ count = 1, gap = 0, start = 6, health = 400, speed = 6 },
	}
	local a, b = WavePlan.play(PATH, { CORNER }, wave), WavePlan.play(PATH, { CORNER }, wave)
	lib.same(a.killed, b.killed)
	lib.same(a.closest, b.closest)
	lib.same(a.killed + a.leaked, 21)
end)

local BODY: JumpReach.Body = { speed = 16, gravity = 196.2, height = 7.2 }

-- The same jump, step by step.
local function fly(body: JumpReach.Body, rise: number): number
	local dt, y, x = 1 / 24_000, 0, 0
	local up = math.sqrt(2 * body.gravity * body.height)
	while up > 0 or y > rise do
		y += up * dt - body.gravity * dt * dt / 2
		up -= body.gravity * dt
		x += body.speed * dt
	end
	return x
end

lib.test("the reach of a jump is what a step by step flight gives", function()
	for _, rise in { 0, 3, 6, -10 } do
		lib.near(JumpReach.gap(BODY, rise) :: number, fly(BODY, rise), 0.01, `rise {rise}`)
	end
	lib.near(JumpReach.gap(BODY, 0) :: number, 8.67, 0.01)
	lib.near(JumpReach.gap(BODY, 6) :: number, 6.10, 0.01)
	lib.near(JumpReach.gap(BODY, -10) :: number, 11.04, 0.01)
	lib.same(JumpReach.gap(BODY, 7.3), nil)
	lib.near(JumpReach.heightOf(50, 196.2), 6.37, 0.01)
end)

lib.test("a stage that asks for too much is named", function()
	local jumps: { JumpReach.Jump } = {
		{ stage = 1, gap = 4, rise = 0 },
		{ stage = 2, gap = 8, rise = 0 },
		{ stage = 3, gap = 5, rise = 8 },
		{ stage = 30, gap = 7, rise = 0 },
	}
	local found = JumpReach.tooHard(BODY, jumps, function(stage)
		return math.min(0.5 + stage * 0.012, 0.85)
	end)
	lib.same(
		table.concat(found, " | "),
		"stage 2: gap 8, rise 0: 92 percent | stage 3: gap 5, rise 8: can't be reached"
	)
end)

lib.test("a checkpoint counts only in order and not faster than running", function()
	lib.same(JumpReach.accept(4, 5, 10, 160, 16), true)
	lib.same(JumpReach.accept(4, 5, 8, 160, 16), false, "too fast")
	lib.same(JumpReach.accept(4, 6, 60, 160, 16), false, "one left out")
	lib.same(JumpReach.accept(4, 4, 60, 160, 16), false, "again")
end)

lib.test("rolls until half, and until nine in ten have it", function()
	lib.same(CollectionPace.rollsFor(0.01, 0.5), 69)
	lib.same(CollectionPace.rollsFor(0.01, 0.9), 230)
	lib.same(CollectionPace.rollsFor(0.5, 0.5), 1)
	lib.near(CollectionPace.without(0.01, 100), 36.6, 0.05)
end)

lib.test("the time for a whole collection agrees with 4,000 players who rolled it", function()
	local chances = { 0.6, 0.25, 0.1, 0.04, 0.01 }
	local pick, sum = lib.pick(11), 0
	for _ = 1, 4000 do
		local have, missing, rolls = {}, #chances, 0
		while missing > 0 do
			rolls += 1
			local at = pick(1, 1_000_000) / 1_000_000
			for i, p in chances do
				at -= p
				if at <= 1e-9 then
					missing -= if have[i] then 0 else 1
					have[i] = true
					break
				end
			end
		end
		sum += rolls
	end
	local worked = CollectionPace.all(chances)
	lib.near(worked, sum / 4000, 4, "formula and players")
	lib.near(worked, 105.5, 0.1)
	lib.near(CollectionPace.all({ 0.5, 0.5 }), 3, 0.01, "two sides of a coin")
	lib.near(CollectionPace.have(chances, 20), 3.62, 0.01)
end)

local RULES: Tension.Rules = { quiet = 40, build = 45, peakMost = 25, relief = 20 }

lib.test("ten minutes next to a monster that never leaves: warning before each scare, and rest after it", function()
	local s = Tension.new()
	local time: { [string]: number }, peaks = {}, 0
	for _ = 1, 6000 do
		local before = s
		s = Tension.step(s, 0.1, { threat = 1, seen = s.phase == "peak", safe = false }, RULES)
		time[s.phase] = (time[s.phase] or 0) + 0.1
		if s.phase == "peak" and before.phase ~= "peak" then
			peaks += 1
			assert(before.phase == "build" and before.since >= 14.5, "a scare without a warning")
		end
		assert(s.since <= 45.1, "a phase that doesn't end")
	end
	lib.same(peaks, 6)
	lib.near(time.quiet + time.relief, 360, 25, "seconds without a chase or a hint")
end)

lib.test("a monster that goes away between chases gives four or more peaks in ten minutes", function()
	local s = Tension.new()
	local peaks, before, longest = 0, "quiet", 0
	for _ = 1, 6000 do
		local near = if s.phase == "peak" then 1 elseif s.phase == "build" then 0.5 else 0
		s = Tension.step(s, 0.1, { threat = near, seen = s.phase == "peak", safe = false }, RULES)
		peaks += if s.phase == "peak" and before ~= "peak" then 1 else 0
		longest = if s.phase == "peak" then math.max(longest, s.since) else longest
		before = s.phase
	end
	lib.same(peaks, 5)
	assert(longest <= 25)
end)

lib.test("a safe room ends a chase at once and starts none", function()
	local s: Tension.State = { phase = "peak", level = 1, since = 3 }
	s = Tension.step(s, 0.1, { threat = 1, seen = true, safe = true }, RULES)
	lib.same(s.phase, "relief")
	local q = Tension.new()
	for _ = 1, 3000 do
		q = Tension.step(q, 0.1, { threat = 1, seen = true, safe = true }, RULES)
	end
	lib.same(q.phase, "quiet")
	lib.same(Tension.may(q).chase, false)
	lib.same(Tension.may({ phase = "peak", level = 1, since = 0 }).chase, true)
end)

lib.test("3,000 rounds: roles are shared out, and never the same twice in a row", function()
	local pick = lib.pick(5)
	local function roll(n: number): number
		return (pick(1, 1_000_000) - 1) / 1_000_000 * n
	end
	local ids = { "a", "b", "c", "d", "e", "f", "g", "h" }
	local waited: RoleDeal.Waited, last: { [string]: RoleDeal.Role } = {}, {}
	local killer: { [string]: number }, longest = {}, 0
	for _ = 1, 3000 do
		local roles, after = RoleDeal.deal(ids, waited, last, roll)
		local count = { killer = 0, guard = 0, guest = 0 }
		for id, role in roles do
			count[role] += 1
			if role ~= "guest" then
				assert(last[id] ~= role, "twice in a row")
			end
			longest = math.max(longest, after[id])
			killer[id] = (killer[id] or 0) + (if role == "killer" then 1 else 0)
		end
		lib.same(count.killer, 1)
		lib.same(count.guard, 1)
		waited, last = after, roles
	end
	for _, id in ids do
		lib.near(killer[id], 375, 45, id)
	end
	lib.same(longest, 14, "the longest anybody waited")
end)

lib.test("with three players a role can come twice, but there always is one", function()
	local last: { [string]: RoleDeal.Role } = { a = "killer", b = "killer", c = "killer" }
	local roles = RoleDeal.deal({ "a", "b", "c" }, {}, last, function()
		return 0
	end)
	lib.same(roles.a, "killer")
	lib.same(roles.b, "guard")
	lib.same(
		pcall(RoleDeal.deal, { "a", "b" }, {}, {}, function()
			return 0
		end),
		false
	)
end)

lib.test("a player is told their own role and nothing about the others", function()
	local roles: { [string]: RoleDeal.Role } = { a = "killer", b = "guard", c = "guest" }
	local view = RoleDeal.view(roles, "c", false)
	lib.same(view.c, "guest")
	lib.same(view.a, nil)
	lib.same(view.b, nil)
	lib.same(RoleDeal.view(roles, "c", true).a, "killer")
end)

lib.test("the round ends whoever dies or leaves", function()
	local roles: { [string]: RoleDeal.Role } = { a = "killer", b = "guard", c = "guest" }
	lib.same(RoleDeal.over(roles, {}, 60), nil)
	lib.same(RoleDeal.over(roles, { a = true }, 60), "guests")
	lib.same(RoleDeal.over(roles, { b = true, c = true }, 60), "killer")
	lib.same(RoleDeal.over(roles, { b = true }, 0), "guests")
	lib.same(RoleDeal.over(roles, { a = true, b = true, c = true }, 60), "guests")
end)

lib.test("a strict voter counts as much as a generous one", function()
	local ids = { "ann", "bo", "cy" }
	-- x gives high stars to all, y low ones. Both like bo best.
	local votes: { FairVote.Vote } = {
		{ from = "x", to = "ann", stars = 4 },
		{ from = "x", to = "bo", stars = 5 },
		{ from = "y", to = "bo", stars = 2 },
		{ from = "y", to = "cy", stars = 1 },
	}
	local rank = FairVote.rank(ids, votes, 2)
	lib.same(rank[1].id, "bo")
	lib.near(rank[1].score, 0.25, 1e-9)
	lib.near(rank[2].score, rank[3].score, 1e-9, "ann got 4 stars and cy 1, from voters who meant the same")
end)

lib.test("own votes, second votes, odd stars and strangers don't count", function()
	local rank = FairVote.rank({ "ann", "bo", "cy" }, {
		{ from = "ann", to = "ann", stars = 5 },
		{ from = "bo", to = "ann", stars = 3 },
		{ from = "bo", to = "cy", stars = 2 },
		{ from = "bo", to = "cy", stars = 5 },
		{ from = "ann", to = "bo", stars = 9 },
		{ from = "ann", to = "bo", stars = 2.5 },
		{ from = "ann", to = "zoe", stars = 5 },
	}, 2)
	lib.same(`{rank[1].id}{rank[2].id}{rank[3].id}`, "annbocy")
	lib.same(rank[1].votes, 1)
	lib.same(rank[2].votes, 0)
	lib.near(rank[3].score, -0.5 / 3, 1e-9)
end)

lib.test("a voter who gives everybody the same changes no score", function()
	local ids = { "ann", "bo", "cy", "di" }
	local votes: { FairVote.Vote } = {
		{ from = "ann", to = "bo", stars = 5 },
		{ from = "ann", to = "cy", stars = 2 },
		{ from = "bo", to = "ann", stars = 4 },
		{ from = "bo", to = "cy", stars = 3 },
	}
	local before = FairVote.rank(ids, votes, 3)
	for _, id in { "ann", "bo", "cy" } do
		table.insert(votes, { from = "di", to = id, stars = 1 })
	end
	for i, s in FairVote.rank(ids, votes, 3) do
		lib.same(s.id, before[i].id)
		lib.same(s.score, before[i].score)
	end
end)

lib.test("one friend's 5 stars don't beat many good votes", function()
	local votes: { FairVote.Vote } = {
		{ from = "friend", to = "solo", stars = 5 },
		{ from = "friend", to = "bad", stars = 1 },
	}
	for i = 1, 8 do
		table.insert(votes, { from = `v{i}`, to = "liked", stars = 5 })
		table.insert(votes, { from = `v{i}`, to = "bad", stars = 2 })
	end
	lib.same(FairVote.rank({ "solo", "liked", "bad" }, votes, 3)[1].id, "liked")
end)

lib.test("each outfit is seen once by all others, and first by one of them", function()
	local ids, first = { "a", "b", "c", "d", "e" }, {}
	for voter, id in ids do
		local order = FairVote.order(ids, voter)
		lib.same(#order, 4)
		lib.same(table.find(order, id), nil, "never oneself")
		lib.same(first[order[1]], nil, "first only once")
		first[order[1]] = true
	end
end)

lib.test("each phase of the horror allows what it says", function()
	local function may(phase: Tension.Phase)
		return Tension.may({ phase = phase, level = 1, since = 0 })
	end
	for phase, want in { quiet = "leave", build = "hint", peak = "chase", relief = "leave" } :: { [string]: string } do
		local m: any = may(phase :: any)
		for _, what in { "leave", "hint", "chase" } do
			lib.same(m[what], what == want, `{what} in {phase}`)
		end
	end
	lib.near(may("relief").music, 0.3, 1e-9)
	lib.same(may("peak").music, 1)
	local s = Tension.new()
	lib.same(s.level, 0)
	lib.same(s.since, 0)
	-- Out of view at level 0.8 or more the build is a third as long; below that it takes all of it.
	local calm: Tension.State = { phase = "build", level = 0.2, since = 44 }
	lib.same(Tension.step(calm, 0.5, { threat = 0, seen = false, safe = false }, RULES).phase, "build")
	lib.same(Tension.step(calm, 1, { threat = 0, seen = false, safe = false }, RULES).phase, "peak")
end)

lib.test("coins that are left shorten the next wait", function()
	local two: { TycoonPlan.Button } = { { name = "a", price = 10, adds = 2 }, { name = "b", price = 50, adds = 0 } }
	local waits = TycoonPlan.play(two, 30, 1)
	lib.same(waits[1].at, 0)
	lib.same(waits[2].wait, 15, "20 of 50 are there, 30 at 2 a second")
	lib.same(waits[2].at, 15)
	lib.same(#TycoonPlan.cliffs(waits, 15, 3), 0, "exactly the limit is fine")
end)

lib.test("the next voter starts one place further on", function()
	local ids = { "a", "b", "c", "d" }
	lib.same(table.concat(FairVote.order(ids, 1)), "bcd")
	lib.same(table.concat(FairVote.order(ids, 2)), "cda")
end)

lib.test("the edges of a wave: one point of health is alive, and the first shot comes at once", function()
	local path = WavePlan.path({ { x = 0, y = 0 }, { x = 100, y = 0 } })
	local tower: WavePlan.Tower = { x = 0, y = 0, range = 50, damage = 1, every = 1 }
	local r = WavePlan.play(path, { tower }, { { count = 1, gap = 1, start = 0, health = 2, speed = 10 } })
	lib.same(r.killed, 1)
	lib.same(r.leaked, 0)
	lib.near(r.seconds, 1.05, 0.051, "two shots, one second apart")
	local none = WavePlan.play(path, {}, { { count = 1, gap = 1, start = 0, health = 1, speed = 10 } })
	lib.same(none.leaked, 1)
	lib.same(none.closest, 1)
end)

lib.test("the last guest left still counts, and so does the last second", function()
	local roles: { [string]: RoleDeal.Role } = { k = "killer", g = "guard", a = "guest" }
	lib.same(RoleDeal.over(roles, { g = true }, 1), nil)
	lib.same(RoleDeal.over(roles, { g = true, a = true }, 1), "killer")
	lib.same(RoleDeal.over(roles, {}, 0), "guests")
end)

lib.test("with equal scores the one with more votes is first, then the name decides", function()
	local ranked = FairVote.rank({ "0", "a", "c" }, {
		{ from = "x", to = "a", stars = 5 },
		{ from = "x", to = "c", stars = 3 },
		{ from = "y", to = "a", stars = 3 },
		{ from = "y", to = "c", stars = 5 },
	}, 2)
	lib.same(ranked[1].id .. ranked[2].id .. ranked[3].id, "ac0")
end)

lib.test("a first round as a guest counts as one, and fear has a ceiling", function()
	local _, after = RoleDeal.deal({ "a", "b", "c" }, {}, {}, function()
		return 0
	end)
	lib.same((after.a or 0) + (after.b or 0) + (after.c or 0), 1)
	local s: Tension.State = { phase = "peak", level = 1, since = 0 }
	for _ = 1, 100 do
		s = Tension.step(s, 0.1, { threat = 1, seen = true, safe = false }, RULES)
	end
	lib.same(s.level, 1)
end)

lib.done("genres")
