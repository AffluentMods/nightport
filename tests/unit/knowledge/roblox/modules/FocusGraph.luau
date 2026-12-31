--!strict
-- Which button a stick or D-pad goes to from each button, for a screen whose buttons aren't in a neat grid, and a
-- proof that none is left out.
local FocusGraph = {}

export type Box = { x: number, y: number, w: number, h: number }
export type Graph = { [string]: { [string]: string } }

local WAYS: { [string]: { number } } = { Up = { 0, -1 }, Down = { 0, 1 }, Left = { -1, 0 }, Right = { 1, 0 } }

function FocusGraph.build(boxes: { [string]: Box }): Graph
	local names = {}
	for name in boxes do
		table.insert(names, name)
	end
	table.sort(names)
	local graph: Graph = {}
	for _, from in names do
		local a = boxes[from]
		graph[from] = {}
		for way, dir in WAYS do
			local best: string? = nil
			local bestCost = math.huge
			for _, to in names do
				local b = boxes[to]
				local dx = b.x + b.w / 2 - a.x - a.w / 2
				local dy = b.y + b.h / 2 - a.y - a.h / 2
				local along = dx * dir[1] + dy * dir[2]
				local aside = math.abs(dx * dir[2]) + math.abs(dy * dir[1])
				-- Ahead, and not much more aside. Aside costs double, so a row is followed before it is left.
				if to ~= from and along > 0 and aside <= 2 * along and along + 2 * aside < bestCost then
					best, bestCost = to, along + 2 * aside
				end
			end
			if best then
				graph[from][way] = best
			end
		end
	end
	return graph
end

-- What can't be reached from the first button. It has to be empty before a menu ships.
function FocusGraph.lost(graph: Graph, first: string): { string }
	local seen = { [first] = true }
	local queue, head = { first }, 1
	while head <= #queue do
		for _, to in graph[queue[head]] do
			if not seen[to] then
				seen[to] = true
				table.insert(queue, to)
			end
		end
		head += 1
	end
	local out = {}
	for name in graph do
		if not seen[name] then
			table.insert(out, name)
		end
	end
	table.sort(out)
	return out
end

return FocusGraph
