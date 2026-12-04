local fs=require("@lune/fs")
local r=require("@lune/roblox")
local serde=require("@lune/serde")
local args=require("@lune/process").args
local root,data,destination=args[1].."/",args[2].."/",args[3].."/"
local index=serde.decode("json",fs.readFile(data.."package-index.json"))
local function obj(kind,name,parent)
	local o=r.Instance.new(kind);o.Name=name;o.Parent=parent;return o
end
local function contents(folder,name,file)
	local container=obj("Folder",name,folder)
	local s=fs.readFile(data..file)
	for i=1,#s,140000 do
		local item=obj("StringValue",string.format("%05d",(i-1)/140000),container)
		item.Value=s:sub(i,i+139999)
	end
end
local aura=obj("ModuleScript","ThreeLiveAuras",nil)
aura.Source=fs.readFile(root.."Runtime.luau")
aura:SetAttribute("ThreeLiveSchema",3)
aura:SetAttribute("ThreeLiveBuild",index.build)
aura:SetAttribute("BloomStrength",index.bloom[1])
aura:SetAttribute("BloomRadius",index.bloom[2])
aura:SetAttribute("BloomThreshold",index.bloom[3])
local client=obj("ModuleScript","ClientTemplate",aura);client.Source=fs.readFile(root.."Client.luau")
obj("ModuleScript","ShaderRuntime",aura).Source=fs.readFile(root.."ShaderRuntime.luau")
for _,name in {"Motion","HDR","Raster","Avatar","LiveMaterials"} do obj("ModuleScript",name,aura).Source=fs.readFile(root..name..".luau") end
local worker=obj("LocalScript","MaterialWorker",aura.LiveMaterials)
worker.Enabled=false
worker.Source=fs.readFile(root.."MaterialWorker.client.luau")
local view=obj("ModuleScript","ReferenceView",aura)
view.Source=fs.readFile(root.."ReferenceView.luau")
contents(view,"Albedo","stage-color.b64");contents(view,"Roughness","stage-roughness.b64")
for _,entry in index.entries do
	local id=entry.id
	local f=obj("Folder","T"..id,aura)
	f:SetAttribute("AuraId",id);f:SetAttribute("AuraName",entry.name)
	contents(f,"Data","a"..id..".b64")
	obj("ModuleScript","Shaders",f).Source=fs.readFile(data.."s"..id..".luau")
	for i=1,entry.spatialFields or 0 do contents(f,"F"..i,"spatial"..id.."_"..i..".b64") end
	for _,m in entry.maps do contents(f,"M"..m,"m"..id.."_"..m..".b64") end
	for _,m in entry.caches do contents(f,"C"..m,"c"..id.."_"..m..".b64") end
	obj("ModuleScript","Frames",f).Source=fs.readFile(data.."frames"..id..".luau")
	obj("ModuleScript","Motion",f).Source=fs.readFile(data.."motion"..id..".luau")
	if entry.faces then contents(f,"Faces","faces"..id..".b64") end
end
fs.writeFile(data.."module.rbxm",r.serializeModel({aura}))
if args[4] and args[5] then
	local plugin=r.deserializeModel(fs.readFile(args[4]))[1]
	obj("ModuleScript","AuraToolbar",plugin).Source=fs.readFile(root.."Plugin.luau")
	aura:Clone().Parent=plugin
	plugin.Source="if plugin then require(script.AuraToolbar)(plugin,script.ThreeLiveAuras) end\n"..plugin.Source
	fs.writeFile(destination.."Three-Live-Auras-v3.rbxm",r.serializeModel({plugin}))
	local scene=r.deserializePlace(fs.readFile(args[5]))
	aura:Clone().Parent=scene:GetService("ReplicatedStorage")
	local l=obj("LocalScript","ThreeLiveAuraPlayer",scene:GetService("StarterPlayer").StarterPlayerScripts)
	l.Source=client.Source
	l:SetAttribute("ThreeLiveReferenceView",true)
	fs.writeFile(destination.."R15-Auras-v3.rbxl",r.serializePlace(scene))
end
print(index.build,#index.entries.." auras")
