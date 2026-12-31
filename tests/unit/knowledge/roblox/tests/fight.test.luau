--!strict
-- HitRewind, Combo, Status, Ballistic and AttackRing.
local AttackRing = require("../modules/AttackRing")
local Ballistic = require("../modules/Ballistic")
local Combo = require("../modules/Combo")
local HitRewind = require("../modules/HitRewind")
local Status = require("../modules/Status")
local lib = require("./lib")
local test, near, same = lib.test, lib.near, lib.same

local RULES = { reach = 7, halfAngle = math.rad(60), maxRewind = 0.25, slack = 1 }

-- A target runs sideways past an attacker at 16 studs a second, kept at 60 a second.
local function runner(untilT: number): HitRewind.History
	local h = HitRewind.history(1)
	for i = 0, math.floor(untilT * 60) do
		local t = i / 60
		HitRewind.record(h, t, 5, 0, -8 + 16 * t)
	end
	return h
end

test("at 200 ms, what the attacker saw is a hit in 100 of 100 swings, and in few without rewinding", function()
	local rewound, plain = 0, 0
	for i = 1, 100 do
		-- The attacker sees the target straight ahead at this moment; the claim arrives 0.2 s later.
		local seen = 0.5 + (i - 50) * 0.0005
		local now = seen + 0.2
		local h = runner(now)
		local tight = { reach = 5.5, halfAngle = math.rad(25), maxRewind = 0.25, slack = 0.5 }
		local me = { t = now, x = 0, y = 0, z = 0 }
		if HitRewind.judge(h, me, { x = 1, z = 0 }, seen, now, tight) then
			rewound += 1
		end
		if HitRewind.judge(h, me, { x = 1, z = 0 }, now, now, tight) then
			plain += 1
		end
	end
	same(rewound, 100, "with rewind")
	assert(plain <= 5, `without rewind {plain} hit`)
end)

test("a claim that can't be true is refused, and an old one is only as old as the limit", function()
	local h = runner(1)
	local me = { t = 1, x = 0, y = 0, z = 0 }
	local look = { x = 1, z = 0 }
	same(select(2, HitRewind.judge(h, me, look, 2, 1, RULES)), "from the future")
	same(select(2, HitRewind.judge(h, me, look, 0 / 0, 1, RULES)), "no time")
	same(select(2, HitRewind.judge(h, me, look, math.huge, 1, RULES)), "no time")
	same(select(2, HitRewind.judge(h, me, { x = -1, z = 0 }, 0.75, 1, RULES)), "outside the arc")
	local far = { t = 1, x = -20, y = 0, z = 0 }
	same(select(2, HitRewind.judge(h, far, look, 1, 1, RULES)), "too far")
	-- 0.5 s ago it was straight ahead; clamped to 0.25 s ago it is 4 studs past.
	local narrow = { reach = 7, halfAngle = math.rad(20), maxRewind = 0.25, slack = 1 }
	same(select(2, HitRewind.judge(h, me, look, 0.5, 1, narrow)), "outside the arc")
end)

test("history is interpolated, stays short, and forgets what was before a respawn", function()
	local h = runner(10)
	assert(#h.poses <= 63, `{#h.poses} poses kept`)
	local pose = HitRewind.at(h, 9.5 + 1 / 120)
	assert(pose)
	near(pose.z, -8 + 16 * (9.5 + 1 / 120), 1e-6)
	HitRewind.record(h, 5, 0, 0, 0)
	assert(h.poses[#h.poses].t > 9, "a clock that goes back is ignored")
	HitRewind.cut(h)
	HitRewind.record(h, 11, 500, 0, 0)
	local gone = HitRewind.judge(h, { t = 11, x = 5, y = 0, z = 0 }, { x = 1, z = 0 }, 10.9, 11, RULES)
	same(gone, false, "a hit on the place before the respawn")
end)

local MOVES: Combo.Moves = {
	One = { startup = 0.12, active = 0.1, recovery = 0.4, cancel = 0.1, next = "Two" },
	Two = { startup = 0.16, active = 0.1, recovery = 0.6 },
}

-- Plays presses at given times with a given frame length; every event as text.
local function play(presses: { number }, frame: number, seconds: number): string
	local s = Combo.new("One")
	local out = {}
	local i = 1
	for n = 1, math.ceil(seconds / frame) do
		local now = n * frame
		while presses[i] and presses[i] <= now do
			for _, e in Combo.step(s, MOVES, presses[i]) do
				table.insert(out, string.format("%s %s %.3f", e.kind, e.move, e.at))
			end
			Combo.press(s, presses[i])
			i += 1
		end
		for _, e in Combo.step(s, MOVES, now) do
			table.insert(out, string.format("%s %s %.3f", e.kind, e.move, e.at))
		end
	end
	return table.concat(out, "|")
end

test("a chain is the same at 15, 30, 60 and 144 frames, and in one step of three seconds", function()
	local presses = { 0.05, 0.3, 1.4 }
	local want = play(presses, 1 / 60, 3)
	assert(string.find(want, "start One 0.050|open One 0.170|close One 0.270|start Two 0.370", 1, true), want)
	assert(string.find(want, "done Two 1.230|start One 1.400", 1, true), want)
	for _, frame in { 1 / 15, 1 / 30, 1 / 144, 3 } do
		same(play(presses, frame, 3), want, `frame {frame}`)
	end
end)

test("an early press counts, a much too early one doesn't, mashing gives no free move", function()
	-- The next move may start at 0.32: a press at 0.15 waits for it, one at 0.05 is dropped.
	assert(string.find(play({ 0, 0.15 }, 1 / 60, 2), "start Two 0.320", 1, true))
	assert(not string.find(play({ 0, 0.05 }, 1 / 60, 2), "start Two", 1, true))
	local mash = {}
	for i = 0, 40 do
		table.insert(mash, i * 0.05)
	end
	local starts = select(2, string.gsub(play(mash, 1 / 60, 2), "start", ""))
	assert(starts <= 4, `{starts} moves in two seconds`)
end)

test("a hit that interrupts ends the move and forgets the press", function()
	local s = Combo.new("One")
	Combo.press(s, 0)
	Combo.step(s, MOVES, 0.05)
	Combo.press(s, 0.06)
	Combo.interrupt(s)
	same(#Combo.step(s, MOVES, 5), 0, "events after the interruption")
end)

local KINDS: { [string]: Status.Kind } = {
	Burn = { seconds = 3, again = "refresh", every = 0.5, damage = 4 },
	Bleed = { seconds = 4, again = "stack", maxStacks = 3, every = 1, damage = 2 },
	Shield = { seconds = 2, again = "ignore" },
	Stun = { seconds = 1.2, again = "refresh", stun = true },
}

test("a burn does the same damage at any frame rate, and in one late step", function()
	for _, frame in { 1 / 144, 1 / 60, 1 / 20, 0.7, 10 } do
		local s = Status.new()
		Status.apply(s, KINDS, "Burn", 0)
		local total, ticks = 0, 0
		for n = 1, math.ceil(4 / frame) do
			for _, t in Status.step(s, KINDS, n * frame) do
				total += t.damage
				ticks += 1
			end
		end
		same(ticks, 6, `ticks at {frame}`)
		same(total, 24, `damage at {frame}`)
		same(next(s.effects), nil, "it ends")
	end
end)

test("each rule for a second helping holds", function()
	local s = Status.new()
	Status.apply(s, KINDS, "Burn", 0)
	Status.apply(s, KINDS, "Burn", 0.4)
	same(Status.step(s, KINDS, 0.5)[1].at, 0.5, "a refresh doesn't push the next tick away")
	near(s.effects.Burn.till, 3.4, 1e-9)
	for _ = 1, 5 do
		Status.apply(s, KINDS, "Bleed", 0.5)
	end
	same(s.effects.Bleed.stacks, 3, "stacks")
	Status.apply(s, KINDS, "Shield", 0.5)
	same(Status.apply(s, KINDS, "Shield", 1), false, "a second shield")
	near(s.effects.Shield.till, 2.5, 1e-9)
end)

test("stuns get shorter, stop working, and come back after a rest", function()
	local s = Status.new()
	local lengths, now = {}, 0
	for _ = 1, 5 do
		Status.step(s, KINDS, now)
		local _, seconds = Status.apply(s, KINDS, "Stun", now)
		table.insert(lengths, seconds)
		now += 1.5
	end
	same(table.concat(lengths, " "), "1.2 0.6 0.3 0 0")
	assert(not Status.stunned(s, KINDS, now))
	local _, later = Status.apply(s, KINDS, "Stun", 3 + 12)
	same(later, 1.2, "after 12 seconds")
end)

test("a shot is where the formula says, and its casts leave no hole", function()
	local s =
		{ from = { x = 0, y = 10, z = 0 }, velocity = { x = 200, y = 20, z = 0 }, gravity = 100, born = 5, life = 2 }
	near(Ballistic.at(s, 6).x, 200, 1e-9)
	near(Ballistic.at(s, 6).y, 10 + 20 - 50, 1e-9)
	for _, frame in { 1 / 60, 1 / 10, 0.5 } do
		local at, count = Ballistic.at(s, 5), 0
		local before = 4.9
		while before < 7.5 do
			for _, p in Ballistic.pieces(s, before, before + frame, 8) do
				near(p.a.x, at.x, 1e-9)
				near(p.a.y, at.y, 1e-9)
				local length = math.sqrt((p.b.x - p.a.x) ^ 2 + (p.b.y - p.a.y) ^ 2)
				assert(length <= 8 + 1e-6, `a cast of {length} studs`)
				at = p.b
				count += 1
			end
			before += frame
		end
		near(at.x, 400, 1e-6, "end of its life")
		assert(count >= 50)
	end
end)

test("aiming ahead meets a moving target, and says when it can't", function()
	local from, target, moving = { x = 0, y = 0, z = 0 }, { x = 60, y = 5, z = 10 }, { x = 0, y = 0, z = 18 }
	local aim, t = Ballistic.lead(from, target, moving, 90, 60)
	assert(aim)
	local length = math.sqrt(aim.x ^ 2 + (aim.y - 0.5 * 60 * t * t) ^ 2 + aim.z ^ 2)
	near(length / t, 90, 1e-6, "speed along the straight way")
	-- Fly it: straight to the point plus gravity.
	local v = { x = aim.x / t, y = aim.y / t, z = aim.z / t }
	local hit = Ballistic.at({ from = from, velocity = v, gravity = 60, born = 0, life = 10 }, t)
	near(hit.x, target.x + moving.x * t, 1e-6)
	near(hit.y, target.y + moving.y * t, 1e-6)
	near(hit.z, target.z + moving.z * t, 1e-6)
	same(Ballistic.lead(from, target, { x = 200, y = 0, z = 0 }, 50, 0), nil)
end)

test("twelve enemies stand in eight places, and nobody changes place without a reason", function()
	local r = AttackRing.new(8, 6)
	local agents = {}
	for i = 1, 12 do
		agents[i] = { id = i, x = 30 + i, z = i % 4 }
	end
	local first = AttackRing.assign(r, agents, 0, 0)
	local used, n = {}, 0
	for _, slot in first do
		assert(not used[slot], "two in one place")
		used[slot] = true
		n += 1
	end
	same(n, 8)
	local changes = 0
	for step = 1, 60 do
		local now = AttackRing.assign(r, agents, 0.02 * step, 0)
		for id, slot in now do
			changes += if first[id] ~= slot then 1 else 0
		end
	end
	same(changes, 0, "changes while the target takes a small step")
	table.remove(agents, 1)
	local after = AttackRing.assign(r, agents, 1.2, 0)
	same(after[1], nil, "a dead one holds no place")
end)

test("never more than two attack at once, and everybody gets a turn", function()
	local t = AttackRing.turns(2, 1)
	local all, had = { 1, 2, 3, 4, 5, 6 }, {}
	for tick = 0, 100 do
		local now = tick * 0.1
		for _, id in AttackRing.grant(t, all, now) do
			had[id] = (had[id] or 0) + 1
		end
		local busy = 0
		for _ in t.till do
			busy += 1
		end
		assert(busy <= 2, `{busy} at once`)
	end
	for _, id in all do
		assert((had[id] or 0) >= 3, `{id} had {had[id] or 0} turns`)
	end
	AttackRing.forget(t, 1)
	same(t.last[1], nil)
end)

lib.done("fight")
