--!strict
-- One handler for every developer product. Server only. `Saves` is your own profile store with a session lock.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReceiptBook = require("../modules/ReceiptBook")

export type Saves = {
	get: (Player) -> ReceiptBook.Profile?,
	-- Writes the profile now. The version that is in the store, or nil when the write failed or the lock was lost.
	save: (Player) -> number?,
}
local ReceiptServer = {}

function ReceiptServer.start(saves: Saves, grants: { [number]: (any) -> boolean? })
	return MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, function(receipt: any)
		local later = Enum.ReceiptDecision.NotProcessedYet
		local player = Players:GetPlayerByUserId(receipt.PlayerId)
		local profile = player and saves.get(player)
		if not player or not profile then
			return later
		end
		local id = tostring(receipt.PurchaseId)
		local answer = ReceiptBook.take(profile, id, grants[receipt.ProductId])
		if answer == "refused" or answer == "full" then
			warn(`Receipt {id}: product {receipt.ProductId} was not granted ({answer})`)
			return later
		end
		-- "again" saves too: the first delivery may have granted in memory and failed to save.
		local saved = saves.save(player)
		if saved and ReceiptBook.mayAnswer(profile, id, saved) then
			return Enum.ReceiptDecision.Processed
		end
		return later
	end)
end

return ReceiptServer
