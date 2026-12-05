-- lune run extraire-catalogues.luau <plugin combiné.rbxm> <pack Colisée.rbxm> <ThreeLiveKitParRang.luau>
local fs = require("@lune/fs")
local roblox = require("@lune/roblox")
local luau = require("@lune/luau")
local args = require("@lune/process").args
assert(#args == 3 and args[1] ~= args[2], "Indiquer le plugin, un nouveau fichier de destination et la table de correspondance")
local plugin = roblox.deserializeModel(fs.readFile(args[1]))[1]
local folder = roblox.Instance.new("Folder")
folder.Name = "ThreeLiveColisee"
local auras = plugin.ThreeLiveAuras:Clone()
local strikes = plugin.ThreeLiveStrikes:Clone()
assert(auras:GetAttribute("ThreeLiveSchema") == 3 and strikes:GetAttribute("ThreeLiveStrikeSchema") == 1)
auras.Parent = folder
strikes.Parent = folder
local mapping = roblox.Instance.new("ModuleScript")
mapping.Name = "ThreeLiveKitParRang"
mapping.Source = fs.readFile(args[3])
mapping.Parent = folder
local byTier = luau.load(mapping.Source)()
assert(#byTier == 10)
local seen = {}
for rank, key in byTier do
    local aura = auras["T"..rank]
    assert(aura:GetAttribute("AuraId") == rank and aura.Data and aura.Motion)
    local kit = strikes[key]
    assert(not seen[key] and kit.Config and kit.wrap.Topology and kit.impact.Topology)
    seen[key] = true
    print(rank, aura:GetAttribute("AuraName"), key)
end
assert(strikes.Trails and strikes.Masks)
for _, item in folder:GetDescendants() do
    if item:IsA("BaseScript") then
        assert(item == auras.LiveMaterials.MaterialWorker and item:IsA("LocalScript"), "Script inattendu dans les catalogues")
    end
end
fs.writeFile(args[2], roblox.serializeModel({folder}))
local readback = roblox.deserializeModel(fs.readFile(args[2]))[1]
assert(#readback:GetChildren() == 3 and readback.ThreeLiveKitParRang.Source == mapping.Source)
local function compare(a, b)
    assert(a.Name == b.Name and a.ClassName == b.ClassName)
    assert(#a:GetChildren() == #b:GetChildren())
    if a:IsA("LuaSourceContainer") then assert(a.Source == b.Source) end
    if a:IsA("StringValue") then assert(a.Value == b.Value) end
    for key, value in a:GetAttributes() do assert(value == b:GetAttribute(key)) end
    for _, child in a:GetChildren() do compare(child, b[child.Name]) end
end
compare(plugin.ThreeLiveAuras, readback.ThreeLiveAuras)
compare(plugin.ThreeLiveStrikes, readback.ThreeLiveStrikes)
print("Auras", auras:GetAttribute("ThreeLiveBuild"), "Attaques", strikes:GetAttribute("ThreeLiveStrikeBuild"))
