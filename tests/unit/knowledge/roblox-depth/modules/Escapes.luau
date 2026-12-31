--!strict
-- Counts the places where a file tells the checkers to look away, and compares them with the list you accepted. Pure:
-- the source comes in as text.
export type Counts = { [string]: number }
local Escapes = {}

-- Patterns, not a parser: a match inside a string or a comment counts too. Better one too many than one too few.
local KINDS: { [string]: string } = {
	any = "::%s*any%f[^%w_]",
	anyType = "[%w_%)]%s*:%s*any%f[^%w_]",
	nocheck = "%-%-!nocheck",
	nonstrict = "%-%-!nonstrict",
	nolint = "%-%-!nolint",
	selene = "%-%-%s*selene:%s*allow",
	stylua = "%-%-%s*stylua:%s*ignore",
}

function Escapes.count(source: string): Counts
	local out: Counts = {}
	for kind, pattern in KINDS do
		local _, n = string.gsub(source, pattern, "")
		if n > 0 then
			out[kind] = n
		end
	end
	if not string.find(source, "^%-%-!strict") and not out.nocheck and not out.nonstrict then
		out.notStrict = 1
	end
	return out
end

-- found and accepted: by file. worse: fails the build. better: lower the accepted number, so that it can't come back.
function Escapes.compare(found: { [string]: Counts }, accepted: { [string]: Counts }): ({ string }, { string })
	local worse, better = {}, {}
	for file, counts in found do
		for kind, n in counts do
			local ok = (accepted[file] or {})[kind] or 0
			if n > ok then
				table.insert(worse, `{file}: {kind} {ok} -> {n}`)
			end
		end
	end
	for file, counts in accepted do
		for kind, n in counts do
			local now = (found[file] or {})[kind] or 0
			if now < n then
				table.insert(better, `{file}: {kind} {n} -> {now}`)
			end
		end
	end
	table.sort(worse)
	table.sort(better)
	return worse, better
end

return Escapes
