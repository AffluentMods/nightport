--!strict
-- Values that can change while servers run. Each has a default and limits in code, so a typing mistake on a web page
-- can't break the game. Pure.
export type Number = { kind: "number", default: number, min: number, max: number }
export type Boolean = { kind: "boolean", default: boolean }
export type Choice = { kind: "choice", default: string, of: { string } }
export type Switch = Number | Boolean | Choice
local Switches = {}

-- The value to use, and what was wrong with the one that came.
function Switches.read(switch: Switch, value: any): (any, string?)
	if value == nil then
		return switch.default, "missing"
	elseif switch.kind == "number" then
		if type(value) ~= "number" or value ~= value then
			return switch.default, "not a number"
		end
		local safe = math.clamp(value, switch.min, switch.max)
		return safe, if safe ~= value then "outside the limits" else nil
	elseif switch.kind == "boolean" then
		if type(value) ~= "boolean" then
			return switch.default, "not true or false"
		end
		return value, nil
	end
	if type(value) ~= "string" or not table.find(switch.of, value) then
		return switch.default, "not one of the choices"
	end
	return value, nil
end

-- All of them at once, taken at a moment that suits the game: between two rounds, not inside one.
function Switches.take(all: { [string]: Switch }, get: (string) -> any): ({ [string]: any }, { string })
	local values, problems = {}, {}
	for name, switch in all do
		local ok, raw = pcall(get, name)
		local value, problem = Switches.read(switch, if ok then raw else nil)
		values[name] = value
		if problem then
			table.insert(problems, `{name}: {if ok then problem else "could not be read"}`)
		end
	end
	table.sort(problems)
	return values, problems
end

return Switches
