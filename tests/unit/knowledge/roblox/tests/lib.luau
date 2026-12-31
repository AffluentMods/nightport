--!strict
-- The little a test needs: a name for each check, numbers that are nearly equal, and random numbers that are the same
-- on every run and every computer.
local lib = {}

local count = 0

function lib.test(name: string, run: () -> ())
	run()
	count += 1
	print("ok " .. name)
end

function lib.near(a: number, b: number, within: number, what: string?)
	assert(math.abs(a - b) <= within, `{what or "value"}: {a} is not within {within} of {b}`)
end

function lib.same(a: any, b: any, what: string?)
	assert(a == b, `{what or "value"}: {a} is not {b}`)
end

-- pick(a, b): a whole number from a to b, both included, like Random:NextInteger.
function lib.pick(seed: number): (number, number) -> number
	local state = (seed * 7919 + 12345) % 2147483647
	if state == 0 then
		state = 1
	end
	return function(a, b)
		state = state * 48271 % 2147483647
		return a + math.floor(state / 2147483647 * (b - a + 1))
	end
end

function lib.done(name: string)
	print(`{name}: {count} passed`)
end

return lib
