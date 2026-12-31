--!strict
-- SessionLock and RemoteGate.
local RemoteGate = require("../modules/RemoteGate")
local SessionLock = require("../modules/SessionLock")
local lib = require("./lib")
local test, near, same = lib.test, lib.near, lib.same

-- A made-up store. Like the real one it hands out copies; it calls the function twice, as a busy key might.
local function newStore()
	local held: { [string]: any } = {}
	local function copy(v: any): any
		if type(v) ~= "table" then
			return v
		end
		local out = {}
		for k, item in v do
			out[k] = copy(item)
		end
		return out
	end
	local store = {}
	function store.get(key: string): any
		return copy(held[key])
	end
	function store.set(key: string, v: any)
		held[key] = copy(v)
	end
	function store.update(key: string, change: (any) -> (any, string)): (any, string)
		change(copy(held[key]))
		local after, why = change(copy(held[key]))
		if after ~= nil then
			held[key] = copy(after)
		end
		return copy(after), why
	end
	return store
end

local function fresh(): any
	return { coins = 0 }
end

-- A player hops from server to server. The old server's last save lands late, sometimes long after the new server
-- asked. Gives what was earned and what is stored in the end.
local function hops(count: number, seed: number, locked: boolean): (number, number)
	local store, pick = newStore(), lib.pick(seed)
	local now, earned = 1000, 0
	local late: { due: number, run: () -> () }? = nil
	for n = 1, count do
		local id, data = `visit {n}`, nil
		while data == nil do
			if late and late.due <= now then
				late.run()
				late = nil
			end
			if locked then
				local saved, why = store.update("p", function(stored)
					return SessionLock.open(stored, id, now, 180, fresh)
				end)
				data = saved and saved.data
				assert(data or why == "held", why)
			else
				data = store.get("p") or fresh()
			end
			now += if data then 0 else 3
		end
		local gain = pick(1, 50)
		earned += gain
		data.coins += gain
		now += pick(5, 100)
		-- Leaving: the save takes 0 to 20 seconds, the next server is there after 2.
		late = {
			due = now + pick(0, 20),
			run = function()
				if locked then
					local _, why = store.update("p", function(stored)
						return SessionLock.save(stored, id, now, data, true)
					end)
					same(why, "ok")
				else
					store.set("p", data)
				end
			end,
		}
		now += 2
	end
	if late then
		late.run()
	end
	local stored = store.get("p")
	return earned, if locked then stored.data.coins else stored.coins
end

test("a thousand hops lose nothing, and the same hops without a lock do", function()
	for seed = 1, 10 do
		local earned, stored = hops(100, seed, true)
		same(stored, earned, `seed {seed}`)
	end
	local earned, stored = hops(100, 1, false)
	print(`  without a lock {stored} of {earned} coins are left`)
	assert(stored < 0.9 * earned, "the usual way is not good enough")
end)

test("a crashed server blocks for the time agreed, then costs what came after its last save", function()
	local first = SessionLock.open(nil, "A", 0, 180, fresh)
	assert(first)
	local saved = SessionLock.save(first, "A", 60, { coins = 10 }, false)
	assert(saved)
	-- A earns 5 more and crashes.
	same(select(2, SessionLock.open(saved, "B", 239, 180, fresh)), "held")
	local taken = SessionLock.open(saved, "B", 240, 180, fresh)
	assert(taken)
	same(taken.data.coins, 10)
	-- A wasn't dead, only cut off. Its save is refused, also the last one.
	local none, why = SessionLock.save(taken, "A", 250, { coins = 15 }, false)
	same(none, nil)
	same(why, "lost")
	same(select(2, SessionLock.save(taken, "A", 250, { coins = 15 }, true)), "lost")
end)

test("coming back to the same server is another visit, and a repeated last save does nothing", function()
	local a = SessionLock.open(nil, "visit 1", 0, 180, fresh)
	same(select(2, SessionLock.open(a, "visit 2", 5, 180, fresh)), "held")
	local closed = SessionLock.save(a, "visit 1", 6, { coins = 3 }, true)
	assert(closed)
	same(closed.lock, nil)
	same(closed.saves, 1)
	same(select(2, SessionLock.save(closed, "visit 1", 7, { coins = 0 }, true)), "lost")
	local b = SessionLock.open(closed, "visit 2", 8, 180, fresh)
	assert(b)
	same(b.data.coins, 3)
	-- An answer that got lost: opening again under the same name is no second visit.
	same(select(2, SessionLock.open(b, "visit 2", 9, 180, fresh)), "ok")
end)

test("a save that can't be read is left alone, and the times have to fit", function()
	for _, bad in { "text", 7, {}, { data = {} }, { saves = 1 } } :: { any } do
		local none, why = SessionLock.open(bad, "A", 0, 180, fresh)
		same(none, nil)
		same(why, "unreadable")
	end
	same(SessionLock.problems(60, 180), nil)
	assert(SessionLock.problems(180, 300))
end)

local ITEMS = { Apple = 5, Boat = 900 }
local RULES: { [string]: RemoteGate.Rule } = {
	Buy = {
		args = { { kind = "one", of = ITEMS }, { kind = "whole", min = 1, max = 99 } },
		burst = 4,
		perSecond = 2,
	},
	Aim = { args = { { kind = "number", min = -1, max = 1 } }, burst = 30, perSecond = 20 },
	Say = { args = { { kind = "text", max = 12 } }, burst = 2, perSecond = 0.5 },
	Sort = {
		args = { { kind = "list", max = 3, each = { kind = "one", of = ITEMS } } },
		burst = 5,
		perSecond = 1,
	},
}

test("what a cheater sends is refused by name, and what a player sends passes", function()
	local cases: { { any } } = {
		{ "ok", "Buy", "Apple", 3 },
		{ "argument 1", "Buy", "Crown", 1 },
		{ "argument 1", "Buy", { "Apple" }, 1 },
		{ "argument 2", "Buy", "Apple", -5 },
		{ "argument 2", "Buy", "Apple", 1.5 },
		{ "argument 2", "Buy", "Apple", 0 / 0 },
		{ "argument 2", "Buy", "Apple", math.huge },
		{ "argument 2", "Buy", "Apple", "3" },
		{ "wrong count", "Buy", "Apple" },
		{ "wrong count", "Buy", "Apple", 1, "more" },
		{ "ok", "Aim", 0.5 },
		{ "argument 1", "Aim", 0 / 0 },
		{ "argument 1", "Aim", -math.huge },
		{ "ok", "Say", "Ahoy, Zoë" },
		{ "argument 1", "Say", string.rep("a", 1e6) },
		{ "argument 1", "Say", "\xff\xfe" },
		{ "ok", "Sort", { "Boat", "Apple" } },
		{ "ok", "Sort", {} },
		{ "argument 1", "Sort", { "Boat", "Crown" } },
		{ "argument 1", "Sort", { "Boat", "Boat", "Boat", "Boat" } },
		{ "argument 1", "Sort", { [1] = "Boat", [3] = "Boat" } },
		{ "argument 1", "Sort", { first = "Boat" } },
		{ "argument 1", "Sort", "Boat" },
		{ "no such remote", "GiveCoins", 1e9 },
	}
	for i, c in cases do
		-- A new gate for each, so that no case pays for another.
		local g = RemoteGate.new(RULES)
		local args = table.pack(table.unpack(c, 3))
		same(RemoteGate.ask(g, 1, c[2], 0, args :: any), c[1], `case {i}`)
	end
end)

test("a flood gets the burst and then the rate, a player next to it notices nothing", function()
	local g = RemoteGate.new(RULES)
	local flood, normal, refused = 0, 0, 0
	for n = 0, 9999 do
		local now = n / 1000 -- a thousand calls a second for ten seconds
		if RemoteGate.ask(g, 1, "Buy", now, table.pack("Apple", 1) :: any) == "ok" then
			flood += 1
		else
			refused += 1
		end
		if n % 1000 == 0 and RemoteGate.ask(g, 2, "Buy", now, table.pack("Apple", 1) :: any) == "ok" then
			normal += 1
		end
	end
	near(flood, 4 + 2 * 10, 1, "of the flood")
	same(normal, 10)
	same(g.refused[1]["Buy: too often"], refused)
	same(g.refused[2], nil)
	same(RemoteGate.ask(g, 1, "Aim", 10, table.pack(0) :: any), "ok", "another remote has its own count")
end)

test("wrong calls cost as much as right ones, a clock that goes back gives nothing, and leaving clears it", function()
	local g = RemoteGate.new(RULES)
	for _ = 1, 4 do
		same(RemoteGate.ask(g, 1, "Buy", 5, table.pack("Crown", 1) :: any), "argument 1")
	end
	same(RemoteGate.ask(g, 1, "Buy", 5, table.pack("Apple", 1) :: any), "too often")
	same(RemoteGate.ask(g, 1, "Buy", 1, table.pack("Apple", 1) :: any), "too often")
	same(RemoteGate.ask(g, 1, "Buy", 5, table.pack("Apple", 1) :: any), "too often", "back at 5 nothing was earned")
	-- An hour of quiet saves up the burst and no more.
	for _ = 1, 4 do
		same(RemoteGate.ask(g, 1, "Buy", 3600, table.pack("Apple", 1) :: any), "ok")
	end
	same(RemoteGate.ask(g, 1, "Buy", 3600, table.pack("Apple", 1) :: any), "too often")
	RemoteGate.leave(g, 1)
	same(next(g.users), nil)
	same(next(g.refused), nil)
end)

lib.done("server")
