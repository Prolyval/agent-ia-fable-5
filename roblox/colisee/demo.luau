local fs=require("@lune/fs")
local roblox=require("@lune/roblox")
local args=require("@lune/process").args
local scene=roblox.deserializePlace(fs.readFile(args[1]))
local pack=roblox.deserializeModel(fs.readFile(args[2]))[1]
local store=scene:GetService("ReplicatedStorage")
assert(store.ThreeLiveStrikes:GetAttribute("ThreeLiveStrikeSchema")==1)
store.ThreeLiveStrikes:Destroy()
for _,item in pack:GetChildren() do item.Parent=store end
assert(store.ThreeLiveStrikes:GetAttribute("ThreeLiveStrikeSchema")==2)
local demo=scene:GetService("StarterPlayer").StarterPlayerScripts.EssaiAttaques
local code=demo.Source
local marker="local function cast(index)"
local pos=assert(code:find(marker,1,true))
code=code:sub(1,pos-1)..[[local aura=require(game.ReplicatedStorage.ThreeLiveAuras)(rig)
local equipped
script.Destroying:Connect(function()
 token+=1
 if current then current:Destroy() end
 aura.clear()
end)
]]..code:sub(pos)
local prepare=assert(code:find(" local h=lib.Prepare",1,true))
code=code:sub(1,prepare-1)..[[ if equipped~=index then
  equipped=nil
  aura.equip(index,workspace:GetServerTimeNow())
  if token~=serial then return end
  equipped=index
 end
]]..code:sub(prepare)
demo.Source=code:gsub("task.delay%(1,cast,7%)","task.delay(1,cast,8)")
fs.writeFile(args[3],roblox.serializePlace(scene))
local copy=roblox.deserializePlace(fs.readFile(args[3]))
assert(copy:GetService("ReplicatedStorage").ThreeLiveStrikes:GetAttribute("ThreeLiveStrikeBuild")==store.ThreeLiveStrikes:GetAttribute("ThreeLiveStrikeBuild"))
