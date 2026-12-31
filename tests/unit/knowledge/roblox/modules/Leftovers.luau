--!strict
-- Finds what a round leaves behind. Count the things in the game after each reset; whatever grows round after round is
-- a leak, and whatever differs from the first count is a round that didn't really end.
local Leftovers = {}

export type Count = { [string]: number }

-- names: one entry for each thing there is, such as "Workspace.Drops/Coin" or "connections".
function Leftovers.count(names: { string }): Count
	local out: Count = {}
	for _, name in names do
		out[name] = (out[name] or 0) + 1
	end
	return out
end

function Leftovers.changed(before: Count, after: Count): { string }
	local out = {}
	for name, n in after do
		local was = before[name] or 0
		if n ~= was then
			table.insert(out, `{name}: {was} before, {n} now`)
		end
	end
	for name, was in before do
		if after[name] == nil then
			table.insert(out, `{name}: {was} before, 0 now`)
		end
	end
	table.sort(out)
	return out
end

-- counts: one for each round, at the same moment of it. Growing in at least three of four rounds, and never less than
-- at the start, is a leak; a number that goes up and down with the players isn't.
function Leftovers.leaks(counts: { Count }): { string }
	assert(#counts >= 5, "five rounds or more, or chance looks like a leak")
	local names: { [string]: boolean } = {}
	for _, c in counts do
		for name in c do
			names[name] = true
		end
	end
	local out = {}
	for name in names do
		local grew = 0
		for i = 2, #counts do
			grew += if (counts[i][name] or 0) > (counts[i - 1][name] or 0) then 1 else 0
		end
		local first, last = counts[1][name] or 0, counts[#counts][name] or 0
		if grew >= 0.75 * (#counts - 1) and last > first then
			table.insert(out, `{name}: {first} to {last} in {#counts} rounds`)
		end
	end
	table.sort(out)
	return out
end

return Leftovers
