local r=require("@lune/roblox")
local fs=require("@lune/fs")
local serde=require("@lune/serde")
local args=require("@lune/process").args
local here,data,dest=args[1].."/",args[2].."/",args[3].."/"
local index=serde.decode("json",fs.readFile(data.."index.json"))
local function obj(class,name,parent)
 local o=r.Instance.new(class);o.Name=name;o.Parent=parent;return o
end
local function blob(parent,key,value)
 if #value<140000 then obj("StringValue",key,parent).Value=value;return end
 local f=obj("Folder",key,parent)
 for i=1,#value,140000 do obj("StringValue",string.format("%05d",(i-1)/140000),f).Value=value:sub(i,i+139999) end
end
local module=obj("ModuleScript","ThreeLiveStrikes",nil)
module.Source=fs.readFile(here.."Strikes.luau");module:SetAttribute("ThreeLiveStrikeSchema",2)
module:SetAttribute("ThreeLiveStrikeBuild",fs.readFile(data.."build.txt"))
obj("ModuleScript","Trails",module).Source=fs.readFile(here.."Trails.luau")
local masks=obj("Folder","Masks",module)
for name,images in serde.decode("json",fs.readFile(data.."masks.json")) do
 local f=obj("Folder",name,masks)
 for i,s in images do obj("StringValue",tostring(i-1),f).Value=s end
end
for _,kit in index do
 local f=obj("Folder",kit.id,module);blob(f,"Config",fs.readFile(data..kit.id.."/config.b64"))
 for _,phase in {"wrap","impact"} do
  local p=obj("Folder",phase,f);local dir=data..kit.id.."/"..phase.."/"
  blob(p,"Topology",fs.readFile(dir.."Topology.b64"))
  for i=0,kit.phases[phase].frames-1 do blob(p,tostring(i),fs.readFile(dir..i..".b64")) end
 end
end
fs.writeFile(dest.."module.rbxm",r.serializeModel({module}))
if args[4] then
 local plugin=r.deserializeModel(fs.readFile(args[4]))[1]
 assert(not plugin:FindFirstChild("ThreeLiveStrikes"),"Choisir le plugin de base v3")
 if args[5] then
  local newAura=r.deserializeModel(fs.readFile(args[5]))[1]
  assert(newAura.Name=="ThreeLiveAuras" and newAura:GetAttribute("ThreeLiveSchema")==3)
  plugin.ThreeLiveAuras:Destroy()
  newAura.Parent=plugin
 end
 module:Clone().Parent=plugin
 obj("ModuleScript","InstallStrikes",plugin).Source=fs.readFile(here.."InstallStrikes.luau")
 obj("ModuleScript","StrikeToolbar",plugin).Source=fs.readFile(here.."StrikeToolbar.luau")
 plugin.Source="if plugin and not game:GetService('RunService'):IsRunning() then require(script.StrikeToolbar)(plugin,script.ThreeLiveStrikes) end\n"..plugin.Source
 local aura=plugin.AuraToolbar
 local gate='if #objects==1 and package:IsA("ModuleScript") and package.Name=="ThreeLiveStrikes" and package:GetAttribute("ThreeLiveStrikeSchema")==2 then require(script.Parent.InstallStrikes)(package,true);package:Destroy();return "attaques" end\n'
 local text=fs.readFile(here.."Plugin.luau");local at=assert(string.find(text,"assert(#objects==1",1,true))
 aura.Source=(text:sub(1,at-1)..gate..text:sub(at)):gsub("for i=1,240 do","for i=1,1800 do"):gsub("49331","49334")
 fs.writeFile(dest.."qa-AuraToolbar.luau",aura.Source)
 fs.writeFile(dest.."Three-Live-Auras-et-Attaques-v5.rbxm",r.serializeModel({plugin}))
end

