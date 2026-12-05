return function(plugin,embedded)
 local store=game:GetService("ReplicatedStorage")
 local toolbar=plugin:CreateToolbar("Three Live · Attaques")
 local installButton=toolbar:CreateButton("ThreeLiveInstallStrikes","Installer les kits de compétence dans ReplicatedStorage","","Importer les attaques")
 local testButton=toolbar:CreateButton("ThreeLiveTestStrikes","Choisir un kit et le lancer depuis la sélection","","Tester une attaque")
 local active;local pending=0
 local function install()
  local lib=store:FindFirstChild(embedded.Name)
  if lib then assert(lib:IsA("ModuleScript") and lib:GetAttribute("ThreeLiveStrikeSchema")==1,"Nom déjà utilisé");return lib end
  lib=embedded:Clone();lib.Parent=store;return lib
 end
 installButton.Click:Connect(install)
 local function stop()
  pending+=1;if active then active:Destroy();active=nil end
 end
 plugin.Unloading:Connect(stop)
 testButton.Click:Connect(function()
  local lib=require(install())
  local menu=plugin:CreatePluginMenu("ThreeLiveCastMenu","Compétences")
  local actions={}
  for _,id in lib.List() do actions[menu:AddNewAction("ThreeLiveCast_"..id,id)]=id end
  local answer=menu:ShowAsync();local id=if answer then actions[answer] else nil;menu:Destroy()
  if not id then return end
  stop();local token=pending
  local current=workspace.CurrentCamera
  local selection=game.Selection:Get()
  local first=selection[1]
  local cf=if first and (first:IsA("Model") or first:IsA("BasePart")) then first:GetPivot() else current.CFrame*CFrame.new(0,-1,-10)
  local start=cf.Position+Vector3.yAxis*1.3
  local target=selection[2]
  local finish=if target and (target:IsA("Model") or target:IsA("BasePart")) then target:GetPivot().Position else start+cf.LookVector*7
  if (finish-start).Magnitude<.02 then finish=start+cf.LookVector end
  local h=lib.Prepare(id);if token~=pending then h:Destroy();return end;active=h
  local cfg=lib.Settings(id)
  local function at(u)local p=start:Lerp(finish,u)+Vector3.yAxis*math.sin(math.pi*u)*1.1*cfg.config.arcHeight;return CFrame.lookAt(p,p+(finish-start).Unit) end
  h:Charge(at(0));task.wait(cfg.timing.CHARGE);if token~=pending then return end
  local clock=os.clock();h:Launch(function()return at(math.clamp((os.clock()-clock)/cfg.timing.FLIGHT,0,1)) end)
  task.wait(cfg.timing.FLIGHT);if token==pending then h:Hit(finish) end
 end)
end
