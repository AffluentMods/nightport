--!strict
-- Finds what gives an unfinished place away, from a plain list of what is in it. A Studio plugin or a build step makes
-- the list; this only reads it.
local PlaceLint = {}

export type Thing = {
	path: string,
	class: string,
	name: string,
	text: string?, -- of anything that shows text
	hasSound: boolean?, -- for buttons: something plays when it is used
	hasAction: boolean?, -- for buttons: something is connected
	material: string?,
	color: string?, -- hex
	size: { number }?,
	anchored: boolean?,
}
export type Finding = { rule: string, path: string, blocks: boolean }

local DEFAULTS =
	{ "Part", "Model", "Folder", "Script", "LocalScript", "ModuleScript", "TextButton", "Frame", "MeshPart" }
local FILLER =
	{ "lorem ipsum", "todo", "placeholder", "coming soon", "asdf", "change me", "your text", "label", "button" }

function PlaceLint.check(things: { Thing }): { Finding }
	local out: { Finding } = {}
	for _, t in things do
		local function say(rule: string, blocks: boolean)
			table.insert(out, { rule = rule, path = t.path, blocks = blocks })
		end
		if table.find(DEFAULTS, t.name) then
			say("default-name", false)
		end
		if t.text then
			-- Whole words only: "Todor" is a name. "Label" and "Button" count when they are all there is.
			local words = string.gsub(string.lower(t.text), "[^%w]+", " ")
			for i, f in FILLER do
				local alone = i > #FILLER - 2
				if words == f or (not alone and string.find(" " .. words .. " ", " " .. f .. " ", 1, true)) then
					say("filler-text", true)
					break
				end
			end
		end
		if t.class == "TextButton" or t.class == "ImageButton" then
			if t.hasAction == false then
				say("dead-button", true)
			elseif t.hasSound == false then
				say("silent-button", false)
			end
		end
		local size = t.size
		if size and t.name == "Baseplate" and size[1] >= 256 and size[3] >= 256 then
			say("baseplate", true)
		end
		if t.class == "Part" and t.material == "Plastic" and t.color == "a3a2a5" then
			say("default-look", false)
		end
		if size and t.anchored == false and size[1] * size[2] * size[3] > 1000 then
			say("loose-scenery", true)
		end
	end
	table.sort(out, function(a, b)
		if a.blocks ~= b.blocks then
			return a.blocks
		end
		return if a.rule == b.rule then a.path < b.path else a.rule < b.rule
	end)
	return out
end

-- A few of the small things are normal; a place full of them isn't done.
function PlaceLint.verdict(found: { Finding }, things: number): string
	for _, f in found do
		if f.blocks then
			return "not ready"
		end
	end
	return if #found > math.max(3, 0.02 * things) then "looks unfinished" else "clean"
end

return PlaceLint
