--!strict
local Escapes = require("../modules/Escapes")
local FakeStore = require("../modules/FakeStore")
local Switches = require("../modules/Switches")
local lib = require("./lib")

lib.test("a value saved is a copy, as in the real store", function()
	local store = FakeStore.new()
	local mine = { coins = 5 }
	store:UpdateAsync("a", function()
		return mine
	end)
	mine.coins = 99
	lib.same(store:GetAsync("a").coins, 5)
	store:GetAsync("a").coins = 7
	lib.same(store:GetAsync("a").coins, 5)
	lib.same(
		pcall(store.UpdateAsync, store, "a", function()
			return { run = print }
		end),
		false
	)
end)

lib.test("nothing written, written without an answer, and nil that cancels", function()
	local store = FakeStore.new()
	local function one(old: any): any
		return (old or 0) + 1
	end
	store:next({ failBefore = true }, { failAfter = true })
	lib.same(pcall(store.UpdateAsync, store, "a", one), false)
	lib.same(store.values.a, nil)
	lib.same(pcall(store.UpdateAsync, store, "a", one), false)
	lib.same(store.values.a, 1, "it is there although the call failed")
	lib.same(
		store:UpdateAsync("a", function()
			return nil
		end),
		nil
	)
	lib.same(store.values.a, 1)
	lib.same(store.writes, 1)
end)

lib.test("the bug it is made for: a grant inside the function runs twice", function()
	local store = FakeStore.new()
	local coins = 0
	store:next({
		rival = function()
			return nil
		end,
	})
	store:UpdateAsync("receipt", function(done)
		if done then
			return true
		end
		coins += 100 -- changes something outside: wrong
		return true
	end)
	lib.same(coins, 200, "100 were paid for")
	-- The same with everything inside the value.
	local safe = FakeStore.new()
	safe:next({
		rival = function(old)
			return old
		end,
	})
	safe:UpdateAsync("player", function(old)
		local p = old or { coins = 0, receipts = {} }
		if not p.receipts.r1 then
			p.receipts.r1 = true
			p.coins += 100
		end
		return p
	end)
	lib.same(safe.values.player.coins, 100)
	lib.same(safe.calls, 2)
end)

local BAD = [[
local a = b :: any
local function f(x: any): any
	return x
end
-- selene: allow(unused_variable)
]]

lib.test("places that look away are counted, and words that only look like them aren't", function()
	local c = Escapes.count(BAD)
	lib.same(c.any, 1)
	lib.same(c.anyType, 2)
	lib.same(c.selene, 1)
	lib.same(c.notStrict, 1)
	lib.same(next(Escapes.count("--!strict\nlocal t = { anything = 1 }\nlocal many: number = 2\n")), nil)
	lib.same(Escapes.count("--!nocheck\nreturn 1").nocheck, 1)
	lib.same(Escapes.count("--!nocheck\nreturn 1").notStrict, nil)
end)

lib.test("the accepted list only gets shorter", function()
	local accepted = { ["a.luau"] = { any = 2 }, ["b.luau"] = { any = 1 } }
	local worse, better = Escapes.compare({ ["a.luau"] = { any = 3 }, ["c.luau"] = { nocheck = 1 } }, accepted)
	lib.same(table.concat(worse, " | "), "a.luau: any 2 -> 3 | c.luau: nocheck 0 -> 1")
	lib.same(table.concat(better, " | "), "b.luau: any 1 -> 0")
	lib.same(#Escapes.compare(accepted, accepted), 0)
end)

local ALL: { [string]: Switches.Switch } = {
	bossHealth = { kind = "number", default = 500, min = 100, max = 5000 },
	newShop = { kind = "boolean", default = false },
	event = { kind = "choice", default = "none", of = { "none", "winter" } },
}

lib.test("a wrong value from outside never reaches the game", function()
	local from: { [string]: any } = { bossHealth = 5, newShop = "true", event = "wintr" }
	local values, problems = Switches.take(ALL, function(name)
		return from[name]
	end)
	lib.same(values.bossHealth, 100)
	lib.same(values.newShop, false)
	lib.same(values.event, "none")
	lib.same(
		table.concat(problems, " | "),
		"bossHealth: outside the limits | event: not one of the choices | newShop: not true or false"
	)
	from = { bossHealth = 0 / 0, newShop = true, event = "winter" }
	values, problems = Switches.take(ALL, function(name)
		return from[name]
	end)
	lib.same(values.bossHealth, 500)
	lib.same(values.newShop, true)
	lib.same(values.event, "winter")
	lib.same(#problems, 1)
end)

lib.test("no service, no problem: every value is there", function()
	local values, problems = Switches.take(ALL, function()
		error("offline")
	end)
	lib.same(values.bossHealth, 500)
	lib.same(problems[1], "bossHealth: could not be read")
	lib.same(#problems, 3)
end)

lib.done("tools")
