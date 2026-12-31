--!strict
-- Checks translations before they ship: nothing missing, the same values in every language, and a stretched fake
-- language that shows on day one which screens are too tight.
local LocaleAudit = {}

export type Row = { key: string, source: string, to: { [string]: string } }

-- The values in a text, such as {AmountCash:fixed}, sorted.
function LocaleAudit.values(text: string): { string }
	local out = {}
	for v in string.gmatch(text, "{([%w_]+[:%w_]*)}") do
		table.insert(out, v)
	end
	table.sort(out)
	return out
end

function LocaleAudit.problems(rows: { Row }, languages: { string }): { string }
	local out = {}
	local seen: { [string]: boolean } = {}
	for _, row in rows do
		if seen[row.key] then
			table.insert(out, `{row.key}: there twice`)
		end
		seen[row.key] = true
		local want = table.concat(LocaleAudit.values(row.source), " ")
		for _, language in languages do
			local text = row.to[language]
			if text == nil or text == "" then
				table.insert(out, `{row.key}: nothing in {language}`)
			elseif table.concat(LocaleAudit.values(text), " ") ~= want then
				table.insert(out, `{row.key}: other values in {language}`)
			end
		end
	end
	return out
end

local MARKS = { a = "á", e = "é", i = "í", o = "ó", u = "ú", A = "Á", E = "É", I = "Í", O = "Ó", U = "Ú" }

-- Longer by the given share, with accents, and in brackets that show when an end is cut off. Values stay as they are.
function LocaleAudit.stretch(text: string, more: number): string
	local out: { string } = {}
	local letters, at = 0, 1
	while at <= #text do
		local value = string.match(text, "^{[^}]*}", at)
		local c = value or string.sub(text, at, at)
		table.insert(out, if value then value else MARKS[c] or c)
		letters += if value then 0 else 1
		at += #c
	end
	return `[{table.concat(out)}{string.rep("~", math.ceil(letters * more))}]`
end

return LocaleAudit
