--!strict
-- Checks a game's colors against its own style sheet: few families, players and dangers that stand out from the ground
-- by lightness and not only by hue, and shares of the screen. Colors are 0 to 255, as Color3.fromRGB takes them.
local StyleAudit = {}

export type Color = { r: number, g: number, b: number }
export type Swatch = { name: string, color: Color, role: "ground" | "actor" | "danger" | "goal", share: number }
export type Lab = { L: number, a: number, b: number }

local function linear(c: number): number
	local v = c / 255
	return if v <= 0.04045 then v / 12.92 else ((v + 0.055) / 1.055) ^ 2.4
end

-- WCAG contrast between two colors, from 1 to 21. For text and signs.
function StyleAudit.contrast(a: Color, b: Color): number
	local function light(c: Color): number
		return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
	end
	local la, lb = light(a), light(b)
	return (math.max(la, lb) + 0.05) / (math.min(la, lb) + 0.05)
end

-- OKLab: distances and lightness close to what an eye sees.
function StyleAudit.lab(c: Color): Lab
	local r, g, b = linear(c.r), linear(c.g), linear(c.b)
	local l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ^ (1 / 3)
	local m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ^ (1 / 3)
	local s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ^ (1 / 3)
	return {
		L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
		a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
		b = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
	}
end

-- Groups of hues at least 30 degrees apart. Greys have no hue and count for none.
function StyleAudit.families(colors: { Color }): number
	local hues = {}
	for _, c in colors do
		local lab = StyleAudit.lab(c)
		if math.sqrt(lab.a ^ 2 + lab.b ^ 2) > 0.04 then
			table.insert(hues, math.deg(math.atan2(lab.b, lab.a)) % 360)
		end
	end
	if #hues == 0 then
		return 0
	end
	table.sort(hues)
	local breaks = 0
	for i, h in hues do
		if (hues[i + 1] or hues[1] + 360) - h >= 30 then
			breaks += 1
		end
	end
	return math.max(1, breaks)
end

function StyleAudit.problems(swatches: { Swatch }, maxFamilies: number, minLightness: number): { string }
	local out = {}
	local colors, total, loud = {}, 0, 0
	for _, s in swatches do
		table.insert(colors, s.color)
		total += s.share
		if s.role ~= "ground" then
			loud += s.share
		end
	end
	local families = StyleAudit.families(colors)
	if families > maxFamilies then
		table.insert(out, `{families} color families, and the style sheet allows {maxFamilies}`)
	end
	if loud > 0.25 * total then
		table.insert(out, `{math.round(100 * loud / total)}% of the screen asks for attention, so nothing gets it`)
	end
	for _, s in swatches do
		for _, g in swatches do
			-- Only ground there is a lot of: a small patch hides nobody.
			if s.role ~= "ground" and g.role == "ground" and g.share >= 0.1 * total then
				local gap = math.abs(StyleAudit.lab(s.color).L - StyleAudit.lab(g.color).L)
				if gap < minLightness then
					table.insert(out, string.format("%s is lost on %s: lightness differs by %.2f", s.name, g.name, gap))
				end
			end
		end
	end
	return out
end

return StyleAudit
