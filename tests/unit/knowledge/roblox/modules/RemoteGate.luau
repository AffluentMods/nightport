--!strict
-- One gate in front of all remotes: how often, how many arguments, what they are. Each remote is a line in a table, so
-- a remote without a line lets nothing through. What the player may do right now is the game's own check, afterwards.
local RemoteGate = {}

export type Arg = {
	kind: "number" | "whole" | "text" | "one" | "list",
	min: number?, -- numbers
	max: number?, -- numbers; bytes of a text; entries of a list
	of: { [string]: any }?, -- "one": the ids there are, as keys
	each: Arg?, -- "list"
}
export type Rule = { args: { Arg }, burst: number, perSecond: number }
type Bucket = { tokens: number, at: number }
export type Gate = {
	rules: { [string]: Rule },
	users: { [number]: { [string]: Bucket } },
	refused: { [number]: { [string]: number } },
}

function RemoteGate.new(rules: { [string]: Rule }): Gate
	return { rules = rules, users = {}, refused = {} }
end

function RemoteGate.fits(v: any, arg: Arg): boolean
	if arg.kind == "number" or arg.kind == "whole" then
		-- NaN is no number to any comparison: written this way it fails, written as v < min or v > max it passes.
		local ok = type(v) == "number" and v >= (arg.min or -1e9) and v <= (arg.max or 1e9)
		return ok and (arg.kind == "number" or v % 1 == 0)
	elseif arg.kind == "text" then
		-- The length first: it costs nothing, reading a text of a megabyte does.
		return type(v) == "string" and #v <= (arg.max or 100) and utf8.len(v) ~= nil
	elseif arg.kind == "one" then
		return type(v) == "string" and arg.of ~= nil and arg.of[v] ~= nil
	end
	local each = arg.each
	if type(v) ~= "table" or not each then
		return false
	end
	local n = 0
	for key, item in v do
		n += 1
		if n > (arg.max or 20) or type(key) ~= "number" or not RemoteGate.fits(item, each) then
			return false
		end
	end
	return n == #v -- no holes, and no keys that aren't places
end

local function spend(g: Gate, user: number, name: string, rule: Rule, now: number): boolean
	local mine = g.users[user] or {}
	g.users[user] = mine
	local b = mine[name] or { tokens = rule.burst, at = now }
	mine[name] = b
	b.tokens = math.min(rule.burst, b.tokens + math.max(0, now - b.at) * rule.perSecond)
	b.at = math.max(b.at, now)
	if b.tokens < 1 then
		return false
	end
	b.tokens -= 1
	return true
end

-- args: table.pack(...). A call that is wrong has cost its token all the same.
function RemoteGate.ask(g: Gate, user: number, name: string, now: number, args: { n: number, [number]: any }): string
	local rule = g.rules[name]
	local answer = "ok"
	if not rule then
		answer = "no such remote"
	elseif not spend(g, user, name, rule, now) then
		answer = "too often"
	elseif args.n ~= #rule.args then
		answer = "wrong count"
	else
		for i, arg in rule.args do
			if not RemoteGate.fits(args[i], arg) then
				answer = `argument {i}`
				break
			end
		end
	end
	if answer ~= "ok" then
		local mine = g.refused[user] or {}
		g.refused[user] = mine
		local why = `{name}: {answer}`
		mine[why] = (mine[why] or 0) + 1
	end
	return answer
end

function RemoteGate.leave(g: Gate, user: number)
	g.users[user], g.refused[user] = nil, nil
end

return RemoteGate
