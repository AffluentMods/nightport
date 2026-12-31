--!strict
-- One search from the goal outward gives every place its way there, so fifty enemies cost what one does.
local FlowField = {}

export type Grid = { w: number, h: number, cost: { number } } -- cost of entering a cell; math.huge is a wall
export type Field = { w: number, h: number, dist: { number }, next: { number } }

local DIAGONAL = math.sqrt(2)

function FlowField.grid(w: number, h: number): Grid
	return { w = w, h = h, cost = table.create(w * h, 1) }
end

function FlowField.index(w: number, x: number, y: number): number
	return (y - 1) * w + x
end

-- The goals are cells: the player's, or every cell around a gate.
function FlowField.build(g: Grid, goals: { number }): Field
	local size = g.w * g.h
	local dist = table.create(size, math.huge)
	local nextCell = table.create(size, 0)
	-- A binary heap of cells by distance. An entry that got better since is skipped when it comes up.
	local heap: { { d: number, i: number } } = {}
	local function push(d: number, i: number)
		table.insert(heap, { d = d, i = i })
		local n = #heap
		while n > 1 and heap[n].d < heap[n // 2].d do
			heap[n], heap[n // 2] = heap[n // 2], heap[n]
			n //= 2
		end
	end
	local function pop(): { d: number, i: number }
		local top = heap[1]
		local last = table.remove(heap) :: { d: number, i: number }
		if #heap > 0 then
			heap[1] = last
			local n = 1
			while true do
				local least = n
				for child = 2 * n, 2 * n + 1 do
					if heap[child] and heap[child].d < heap[least].d then
						least = child
					end
				end
				if least == n then
					break
				end
				heap[n], heap[least] = heap[least], heap[n]
				n = least
			end
		end
		return top
	end
	for _, i in goals do
		if g.cost[i] < math.huge then
			dist[i] = 0
			push(0, i)
		end
	end
	while #heap > 0 do
		local top = pop()
		local i = top.i
		if top.d <= dist[i] then
			local x, y = (i - 1) % g.w + 1, (i - 1) // g.w + 1
			for dy = -1, 1 do
				for dx = -1, 1 do
					local nx, ny = x + dx, y + dy
					if (dx ~= 0 or dy ~= 0) and nx >= 1 and nx <= g.w and ny >= 1 and ny <= g.h then
						local n = FlowField.index(g.w, nx, ny)
						local diagonal = dx ~= 0 and dy ~= 0
						-- No cutting a corner: both cells beside a diagonal step have to be open.
						local open = g.cost[n] < math.huge
							and (
								not diagonal
								or (
									g.cost[FlowField.index(g.w, nx, y)] < math.huge
									and g.cost[FlowField.index(g.w, x, ny)] < math.huge
								)
							)
						if open then
							-- An agent walks from n into i, so the cost of i counts.
							local d = dist[i] + g.cost[i] * (if diagonal then DIAGONAL else 1)
							if d < dist[n] then
								dist[n], nextCell[n] = d, i
								push(d, n)
							end
						end
					end
				end
			end
		end
	end
	return { w = g.w, h = g.h, dist = dist, next = nextCell }
end

-- The next cell on the way, 0 at a goal, nil where there is no way.
function FlowField.step(f: Field, i: number): number?
	return if f.dist[i] == math.huge then nil else f.next[i]
end

return FlowField
