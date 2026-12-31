--!strict
-- Lists an open place for PlaceLint. For Studio's command bar or a plugin. Type-checked against the engine's
-- definitions, not run in Studio. Whether a button is connected can't be seen from outside, so that stays unknown.
local PlaceLint = require("../modules/PlaceLint")

local PlaceScan = {}

function PlaceScan.list(roots: { Instance }): { PlaceLint.Thing }
	local out: { PlaceLint.Thing } = {}
	for _, root in roots do
		for _, o in root:GetDescendants() do
			local t: PlaceLint.Thing = { path = o:GetFullName(), class = o.ClassName, name = o.Name }
			if o:IsA("BasePart") then
				t.size = { o.Size.X, o.Size.Y, o.Size.Z }
				t.anchored = o.Anchored
				t.material = o.Material.Name
				t.color = o.Color:ToHex()
			elseif o:IsA("TextLabel") or o:IsA("TextButton") or o:IsA("TextBox") then
				t.text = o.Text
			end
			table.insert(out, t)
		end
	end
	return out
end

return PlaceScan
