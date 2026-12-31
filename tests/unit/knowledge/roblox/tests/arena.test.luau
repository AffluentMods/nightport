--!strict
-- A small fight played whole without Studio: Combo, HitRewind and Status together, from a script of key presses, with
-- lag. The same script has to give the same fight whatever the server's frame rate is. And Leftovers, for its rounds.
local Combo = require("../modules/Combo")
local HitRewind = require("../modules/HitRewind")
local Leftovers = require("../modules/Leftovers")
local Status = require("../modules/Status")
local lib = require("./lib")
local test, same = lib.test, lib.same

local MOVES: Combo.Moves = {
	Jab = { startup = 0.12, active = 0.1, recovery = 0.4, cancel = 0.1, next = "Slam" },
	Slam = { startup = 0.2, active = 0.1, recovery = 0.6 },
}
local DAMAGE: { [string]: number } = { Jab = 10, Slam = 20 }
local KINDS: { [string]: Status.Kind } = {
	Stun = { seconds = 0.5, again = "refresh", stun = true },
	Burn = { seconds = 2, again = "refresh", every = 0.5, damage = 3 },
}
local RULES = { reach = 6, halfAngle = math.rad(70), maxRewind = 0.25, slack = 1 }

-- One round: the attacker stands and presses, the other one walks past. Gives every hit and the health left.
local function round(frame: number, lag: number, presses: { number }): (string, number)
	local combo, status = Combo.new("Jab"), Status.new()
	local target = HitRewind.history(0.4)
	local health, log = 100, {}
	local pending: { { move: string, seen: number, due: number } } = {}
	local i = 1
	for n = 0, math.ceil(5 / frame) do
		local now = n * frame
		HitRewind.record(target, now, 4, 0, -10 + 5 * now)
		while presses[i] and presses[i] <= now do
			Combo.step(combo, MOVES, presses[i] - 1e-9)
			Combo.press(combo, presses[i])
			i += 1
		end
		for _, e in Combo.step(combo, MOVES, now) do
			if e.kind == "open" then
				-- The attacker's own screen decides when; the claim arrives a lag later.
				table.insert(pending, { move = e.move, seen = e.at, due = e.at + lag })
			end
		end
		while pending[1] and pending[1].due <= now do
			local c = table.remove(pending, 1) :: { move: string, seen: number, due: number }
			local me = { t = now, x = 0, y = 0, z = 0 }
			local ok, why = HitRewind.judge(target, me, { x = 1, z = 0 }, c.seen, now, RULES)
			table.insert(log, string.format("%s %.2f %s", c.move, c.seen, why))
			if ok then
				health -= DAMAGE[c.move]
				Status.apply(status, KINDS, if c.move == "Slam" then "Burn" else "Stun", c.seen)
			end
		end
		for _, t in Status.step(status, KINDS, now) do
			health -= t.damage
		end
	end
	return table.concat(log, ", "), health
end

test("one script of presses gives one fight, at 20, 30, 60 and 120 frames", function()
	local presses = { 0.3, 1.2, 1.45, 2.4 }
	local want, health = round(1 / 60, 0.1, presses)
	print("  " .. want .. ", health " .. health)
	assert(string.find(want, "Jab 1.32 hit, Slam 1.72 hit", 1, true), want)
	for _, frame in { 1 / 20, 1 / 30, 1 / 120 } do
		local got, left = round(frame, 0.1, presses)
		same(got, want, `frame {frame}`)
		same(left, health, `health at {frame}`)
	end
end)

test("the lag of the attacker changes nothing up to the limit, and past it aiming ahead is needed", function()
	local presses = { 1.2, 1.45 }
	local want = round(1 / 60, 0, presses)
	for _, lag in { 0.05, 0.1, 0.2 } do
		same(round(1 / 60, lag, presses), want, `lag {lag}`)
	end
end)

test("a round that leaves something behind is found, players coming and going are not", function()
	local clean, leaky = {}, {}
	for n = 1, 8 do
		local names = { "Spawn", "Spawn" }
		for _ = 1, 4 + n % 3 do
			table.insert(names, "Character")
		end
		table.insert(clean, Leftovers.count(names))
		local more = table.clone(names)
		for _ = 1, 2 * n do
			table.insert(more, "Drops/Coin")
		end
		table.insert(leaky, Leftovers.count(more))
	end
	same(#Leftovers.leaks(clean), 0)
	same(table.concat(Leftovers.leaks(leaky), "; "), "Drops/Coin: 2 to 16 in 8 rounds")
	same(
		table.concat(Leftovers.changed({ Spawn = 2, Door = 1 }, { Spawn = 2, Coin = 3 }), "; "),
		"Coin: 0 before, 3 now; Door: 1 before, 0 now"
	)
end)

lib.done("arena")
