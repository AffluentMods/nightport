--!strict
-- A player's base as cells on their plot: what may stand where, and a save that comes back whole. Knows no Instances:
-- the server builds what this says.
local PlotSave = {}

export type Kind = { w: number, d: number, h: number }
export type Piece = { kind: string, x: number, y: number, z: number, turn: number } -- the low corner; turn 0 to 3
export type Plot = { size: number, height: number, pieces: { Piece }, cells: { [number]: number }, unknown: { any } }

local VERSION = 2

function PlotSave.new(size: number, height: number): Plot
	return { size = size, height = height, pieces = {}, cells = {}, unknown = {} }
end

local function whole(v: any, low: number, high: number): boolean
	return type(v) == "number" and v == math.floor(v) and v >= low and v <= high
end

-- The cells a piece takes, or why it can't be there. Everything in it may come from a client.
function PlotSave.fits(p: Plot, kinds: { [string]: Kind }, piece: Piece): ({ number }?, string)
	local kind = if type(piece.kind) == "string" then kinds[piece.kind] else nil
	if not kind then
		return nil, "unknown piece"
	end
	if not whole(piece.turn, 0, 3) then
		return nil, "bad turn"
	end
	local w, d = kind.w, kind.d
	if piece.turn % 2 == 1 then
		w, d = d, w
	end
	if
		not whole(piece.x, 0, p.size - w)
		or not whole(piece.z, 0, p.size - d)
		or not whole(piece.y, 0, p.height - kind.h)
	then
		return nil, "outside the plot"
	end
	local cells = {}
	local held = piece.y == 0
	for x = piece.x, piece.x + w - 1 do
		for z = piece.z, piece.z + d - 1 do
			for y = piece.y, piece.y + kind.h - 1 do
				local cell = (y * p.size + z) * p.size + x
				if p.cells[cell] then
					return nil, "something is there"
				end
				table.insert(cells, cell)
			end
			held = held or p.cells[((piece.y - 1) * p.size + z) * p.size + x] ~= nil
		end
	end
	if not held then
		return nil, "nothing under it"
	end
	return cells, "ok"
end

function PlotSave.place(p: Plot, kinds: { [string]: Kind }, piece: Piece): (boolean, string)
	local cells, why = PlotSave.fits(p, kinds, piece)
	if not cells then
		return false, why
	end
	table.insert(p.pieces, table.clone(piece))
	for _, cell in cells do
		p.cells[cell] = #p.pieces
	end
	return true, "ok"
end

-- Short on purpose: one key holds one player's whole save.
function PlotSave.save(p: Plot): { v: number, p: { any } }
	local out: { any } = {}
	for _, piece in p.pieces do
		table.insert(out, { piece.kind, piece.x, piece.y, piece.z, piece.turn } :: { any })
	end
	for _, raw in p.unknown do
		table.insert(out, raw)
	end
	return { v = VERSION, p = out }
end

-- Lower pieces first, so nothing hangs in the air on the way. A piece this version doesn't know is kept for the next
-- save, never thrown away: it may be from an update this server doesn't have yet.
function PlotSave.load(raw: any, kinds: { [string]: Kind }, size: number, height: number): (Plot?, string)
	if raw == nil then
		return PlotSave.new(size, height), "new"
	end
	if type(raw) ~= "table" or type(raw.p) ~= "table" or type(raw.v) ~= "number" then
		return nil, "unreadable" -- never answer this with an empty plot: it would be saved over the real one
	end
	if raw.v > VERSION then
		return nil, "from a newer version"
	end
	local plot = PlotSave.new(size, height)
	local order: { { piece: Piece, i: number, raw: any } } = {}
	for i, r in raw.p do
		-- Version 1 had no turn.
		local now = if raw.v == 1 and type(r) == "table" then { r[1], r[2], r[3], r[4], 0 } :: { any } else r
		if type(now) == "table" and type(now[3]) == "number" then
			local piece = { kind = now[1], x = now[2], y = now[3], z = now[4], turn = now[5] }
			table.insert(order, { piece = piece, i = i, raw = now })
		else
			table.insert(plot.unknown, now)
		end
	end
	table.sort(order, function(a, b)
		return if a.piece.y == b.piece.y then a.i < b.i else a.piece.y < b.piece.y
	end)
	for _, o in order do
		if not PlotSave.place(plot, kinds, o.piece) then
			table.insert(plot.unknown, o.raw)
		end
	end
	return plot, "ok"
end

return PlotSave
