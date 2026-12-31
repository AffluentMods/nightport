--!strict
-- GoalLadder, RunDeck and Playtest.
local GoalLadder = require("../modules/GoalLadder")
local Playtest = require("../modules/Playtest")
local RunDeck = require("../modules/RunDeck")
local lib = require("./lib")
local test, near, same = lib.test, lib.near, lib.same

local function goal(id: string, need: number, have: number, rate: number, motive: string): GoalLadder.Goal
	return { id = id, need = need, have = have, perMinute = rate, motive = motive, open = true }
end

test("one goal for now, one for this session, one to come back for, with different motives", function()
	local goals = {
		goal("Ten coins", 10, 6, 5, "collect"),
		goal("Red hat", 100, 60, 5, "collect"),
		goal("Beat the tower", 1, 0, 0.1, "mastery"),
		goal("Full museum", 60, 10, 0.5, "collect"),
		goal("House with friends", 40, 0, 0.5, "together"),
		goal("Done already", 5, 5, 1, "choice"),
		goal("Never moves", 5, 1, 0, "choice"),
	}
	local text = {}
	for _, p in GoalLadder.pick(goals) do
		table.insert(text, `{p.slot}: {p.id}`)
	end
	same(table.concat(text, ", "), "now: Ten coins, session: Beat the tower, return: House with friends")
	same(#GoalLadder.holes(goals), 0)
end)

test("a player who has everything shows where the content ends", function()
	local late = { goal("Full museum", 60, 10, 0.5, "collect") }
	same(table.concat(GoalLadder.holes(late), " "), "now session")
	same(GoalLadder.minutes(goal("x", 5, 9, 0, "choice")), 0)
	same(GoalLadder.minutes(goal("x", 5, 1, 0, "choice")), math.huge)
end)

local CARDS: { RunDeck.Card } = {
	{ id = "Fog", weight = 2, changes = "sight" },
	{ id = "Night", weight = 3, changes = "sight" },
	{ id = "Fast enemies", weight = 4, changes = "enemies" },
	{ id = "Many enemies", weight = 3, changes = "enemies", against = { "Low ammo" } },
	{ id = "Low ammo", weight = 3, changes = "supplies" },
	{ id = "Rich chests", weight = -2, changes = "supplies" },
	{ id = "Low gravity", weight = 0, changes = "movement" },
	{ id = "Ice", weight = 2, changes = "movement" },
	{ id = "Rising water", weight = 3, changes = "map" },
	{ id = "Closed bridge", weight = 1, changes = "map" },
}

test("200 rounds: cards fit together, difficulty is near the wish, and rounds in a row differ", function()
	local byId = {}
	for _, c in CARDS do
		byId[c.id] = c
	end
	local recent: { RunDeck.Run } = {}
	local seen, near6, repeated = {}, 0, 0
	for seed = 1, 200 do
		local run = RunDeck.draw(CARDS, 3, 6, recent, lib.pick(seed))
		same(#run.cards, 3)
		local changes = {}
		for _, id in run.cards do
			local c = byId[id]
			assert(not changes[c.changes], "two cards change the same thing")
			changes[c.changes] = true
		end
		assert(not (table.find(run.cards, "Many enemies") and table.find(run.cards, "Low ammo")))
		near6 += if math.abs(run.difficulty - 6) <= 1 then 1 else 0
		seen[table.concat(run.cards, "+")] = true
		if recent[1] then
			for _, id in recent[1].cards do
				repeated += if table.find(run.cards, id) then 1 else 0
			end
		end
		same(
			table.concat(RunDeck.draw(CARDS, 3, 6, recent, lib.pick(seed)).cards, "+"),
			table.concat(run.cards, "+"),
			"the same seed"
		)
		table.insert(recent, 1, run)
	end
	local kinds = 0
	for _ in seen do
		kinds += 1
	end
	print(`  {kinds} different rounds, {near6} of 200 near the wish, {repeated} of 600 cards twice in a row`)
	assert(kinds >= 12, `{kinds} kinds`)
	assert(near6 >= 180, `{near6}`)
	assert(repeated <= 60, `{repeated}`)
end)

test("the range of a small test is wide, and the numbers are Wilson's", function()
	local low, high = Playtest.range(6, 10)
	near(low, 0.3127, 0.001)
	near(high, 0.8318, 0.001)
	local none, some = Playtest.range(0, 10)
	near(none, 0, 1e-9)
	near(some, 0.2775, 0.001)
	same(Playtest.verdict(6, 10, 0.5), "ask more people")
	same(Playtest.verdict(10, 10, 0.5), "yes")
	same(Playtest.verdict(1, 12, 0.5), "no")
end)

test("five testers find most common problems and few rare ones", function()
	near(Playtest.found(0.31, 5), 0.8436, 0.001)
	near(Playtest.found(0.05, 5), 0.2262, 0.001)
	same(Playtest.median({ 40, 55, 3600 }), 55)
	same(Playtest.median({ 4, 2 }), 3)
	same(pcall(Playtest.range, 5, 4), false)
end)

lib.done("goals")
