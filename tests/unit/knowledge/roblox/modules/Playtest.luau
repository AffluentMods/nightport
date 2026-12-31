--!strict
-- What a handful of testers can and can't tell. Gives the range a true share lies in, so that "6 of 10 finished" isn't
-- read as 60 percent.
local Playtest = {}

-- Wilson's interval at 95 percent. Fits small groups and shares near 0 or 1.
function Playtest.range(yes: number, of: number): (number, number)
	assert(of > 0 and yes >= 0 and yes <= of, "count again")
	local z = 1.96
	local p = yes / of
	local middle = (p + z * z / (2 * of)) / (1 + z * z / of)
	local half = z * math.sqrt(p * (1 - p) / of + z * z / (4 * of * of)) / (1 + z * z / of)
	return math.max(0, middle - half), math.min(1, middle + half)
end

-- goal: the share it needs. "yes" and "no" only when the whole range is on one side.
function Playtest.verdict(yes: number, of: number, goal: number): string
	local low, high = Playtest.range(yes, of)
	return if low >= goal then "yes" elseif high < goal then "no" else "ask more people"
end

-- How likely it is that a problem that hits this share of players shows up at least once.
function Playtest.found(share: number, testers: number): number
	return 1 - (1 - share) ^ testers
end

-- The middle of a list: one tester who went to lunch doesn't move it.
function Playtest.median(list: { number }): number
	assert(#list > 0, "nobody played")
	local sorted = table.clone(list)
	table.sort(sorted)
	local n = #sorted
	return if n % 2 == 1 then sorted[(n + 1) // 2] else (sorted[n // 2] + sorted[n // 2 + 1]) / 2
end

return Playtest
