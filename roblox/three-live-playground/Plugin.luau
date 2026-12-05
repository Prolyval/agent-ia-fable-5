if not plugin or game:GetService("RunService"):IsRunning() then return end
local pluginTool=plugin
local src=script.ThreeLive23
local store=game:GetService("ReplicatedStorage")
local toolbar=pluginTool:CreateToolbar("Three Live · Playground")
local installButton=toolbar:CreateButton("ThreeLivePlaygroundHDRInstall","Installer Sakura Tempest et les trois sorts HDR dans la place","","Importer les sorts HDR")
local previewButton=toolbar:CreateButton("ThreeLivePlaygroundHDRTest","Jouer un sort au sol devant la caméra ou sur la sélection","","Essayer un sort")
local labels={{"sakura","Sakura Tempest"},{"crimson","Crimson Fissure"},{"chrono","Chrono Tide"},{"nova","Nova Burst"}}
local current,token=nil,0
local function stop()
 token+=1;if current then current:Destroy();current=nil end
end
local function install()
 local old=store:FindFirstChild(src.Name)
 if old then
  assert(old:IsA("ModuleScript") and old:FindFirstChild("crimson") and old:FindFirstChild("Runes"),"Un autre objet utilise le nom ThreeLive23")
  if old:GetAttribute("ThreeLiveVersion")==src:GetAttribute("ThreeLiveVersion") and old:FindFirstChild("sakura") then return old end
 end
 local copy=src:Clone();local history=game:GetService("ChangeHistoryService")
 local rec=history:TryBeginRecording("ThreeLiveHDRInstall","Importer Sakura et les sorts HDR")
 if not rec then copy:Destroy();error("Une autre opération Studio est en cours") end
 local ok,err=pcall(function()
  if old then old.Parent=nil end
  copy.Parent=store
 end)
 if not ok then
  copy:Destroy();if old then old.Parent=store end
  history:FinishRecording(rec,Enum.FinishRecordingOperation.Cancel);error(err)
 end
 history:FinishRecording(rec,Enum.FinishRecordingOperation.Commit)
 return copy
end
installButton.Click:Connect(install)
pluginTool.Unloading:Connect(stop)
previewButton.Click:Connect(function()
 local menu=pluginTool:CreatePluginMenu("ThreeLiveHDRPreview","Sorts Playground")
 local choices={}
 for _,row in labels do choices[menu:AddNewAction("ThreeLiveHDR_"..row[1],row[2])]=row[1] end
 local action=menu:ShowAsync();local id=if action then choices[action] else nil;menu:Destroy()
 if not id then return end
 stop();local ticket=token;local lib=require(install())
 local selected=game.Selection:Get()[1];local camera=workspace.CurrentCamera
 local center=if selected and (selected:IsA("Model") or selected:IsA("BasePart")) then selected:GetPivot().Position else camera.Focus.Position
 local params=RaycastParams.new()
 if selected and selected:IsA("Model") then params.FilterType=Enum.RaycastFilterType.Exclude;params.FilterDescendantsInstances={selected} end
 local hit=workspace:Raycast(center+Vector3.yAxis*3,-Vector3.yAxis*512,params)
 local h=lib.Prepare(id)
 if token~=ticket then h:Destroy();return end
 current=h;h:Play(CFrame.new((if hit then hit.Position else center)+Vector3.yAxis*.035),1)
 task.delay(h.Duration+.25,function()if current==h then stop() end end)
end)
