local storage=game:GetService("ReplicatedStorage")
local input=game:GetService("UserInputService")
local player=game:GetService("Players").LocalPlayer
local module=storage:WaitForChild("ThreeLiveAuras")
local function bind(rig)
	local reader=require(module)(rig)
	local view=if script:GetAttribute("ThreeLiveReferenceView") then require(module.ReferenceView)(rig) else nil
	local function choose(index)
		local name=reader.equip(index)
		if view then
			local model=name and rig:FindFirstChild(name)
			if model then view.show(model) elseif index==0 then view.clear() end
		end
		return name
	end
	local keys={Enum.KeyCode.One,Enum.KeyCode.Two,Enum.KeyCode.Three,Enum.KeyCode.Four,Enum.KeyCode.Five,Enum.KeyCode.Six,Enum.KeyCode.Seven,Enum.KeyCode.Eight,Enum.KeyCode.Nine,Enum.KeyCode.Zero}
	local control=Instance.new("BindableFunction")
	control.Name="ChoisirAura"
	control.OnInvoke=choose
	control.Parent=rig
	local sync=Instance.new("BindableFunction")
	sync.Name="CalerAura"
	sync.OnInvoke=reader.seek
	sync.Parent=rig
	local photo=Instance.new("BindableFunction")
	photo.Name="RendreAuraHDR";photo.OnInvoke=reader.render;photo.Parent=rig
	local screen,token=nil,0
	local function closeView()
		token+=1
		if screen then screen:Destroy();screen=nil end
	end
	local function toggleView()
		if screen then closeView();return end
		local gui=Instance.new("ScreenGui");gui.Name="Three Live HDR";gui.IgnoreGuiInset=true;gui.ResetOnSpawn=false
		local label=Instance.new("ImageLabel");label.Name="Rendu";label.Size=UDim2.fromScale(1,1);label.BackgroundColor3=Color3.new();label.BorderSizePixel=0;label.ScaleType=Enum.ScaleType.Fit;label.Parent=gui
		screen=gui;gui.Parent=game.Players.LocalPlayer:WaitForChild("PlayerGui");token+=1
		local stamp=token
		task.spawn(function()
			local image
			local ok,err=pcall(function()
				while stamp==token do
					local v=workspace.CurrentCamera.ViewportSize
					local aspect=if v.X>2 and v.Y>2 then v.X/v.Y else 1.5
					local w,h=160,math.clamp(math.floor(160/aspect+.5),32,200)
					local start=os.clock()
					local bytes,size=reader.render({width=w,height=h,avatar=true,floor=true,liveCamera=v.X>2 and v.Y>2})
					if stamp~=token then break end
					if not image or image.Size~=size then
						if image then image:Destroy() end
						image=assert(game.AssetService:CreateEditableImage({Size=size}));label.ImageContent=Content.fromObject(image)
					end
					image:WritePixelsBuffer(Vector2.zero,size,bytes)
					gui:SetAttribute("FrameSeconds",os.clock()-start)
					gui:SetAttribute("PresentedFrames",(gui:GetAttribute("PresentedFrames") or 0)+1)
					task.wait()
				end
			end)
			if image then image:Destroy() end
			if not ok and stamp==token then closeView();warn("Three Live HDR · "..tostring(err)) end
		end)
	end
	local preview=Instance.new("BindableFunction")
	preview.Name="ApercuAuraHDR";preview.OnInvoke=function(enabled)
		if enabled==nil or (enabled==true)~=(screen~=nil) then toggleView() end
		return screen~=nil
	end
	preview.Parent=rig
	local connection=input.InputBegan:Connect(function(key,handled)
		if input:GetFocusedTextBox() or game.GuiService.MenuIsOpen then return end
		if key.KeyCode==Enum.KeyCode.H then toggleView();return end
		if handled then return end
		local index=table.find(keys,key.KeyCode)
		if index or key.KeyCode==Enum.KeyCode.Backspace then closeView() end
		if index and module:FindFirstChild("T"..index) then choose(index)
		elseif key.KeyCode==Enum.KeyCode.Backspace then choose(0) end
	end)
	local alive=true
	local default=module:GetAttribute("DefaultAura")
	if default and module:FindFirstChild("T"..default) then task.defer(function()
		if not alive then return end
		choose(default)
		local distance=script:GetAttribute("PreviewCameraDistance")
		if alive and distance then
			local previous=player.CameraMinZoomDistance
			player.CameraMinZoomDistance=math.clamp(distance,previous,player.CameraMaxZoomDistance)
			game:GetService("RunService").PreRender:Wait()
			player.CameraMinZoomDistance=previous
		end
	end) end
	return function()
		alive=false
		closeView();preview:Destroy();photo:Destroy()
		connection:Disconnect()
		reader.clear()
		if view then view.destroy() end
		control:Destroy()
		sync:Destroy()
	end
end

local cleanup,current
local function detach(rig)
	if current~=rig then return end
	current=nil
	if cleanup then cleanup();cleanup=nil end
end
local function attach(rig)
	if current==rig then return end
	if current then detach(current) end
	current=rig
	for _,name in {"Humanoid","HumanoidRootPart","UpperTorso","LowerTorso","Head","LeftFoot","RightFoot"} do
		if not rig:WaitForChild(name,15) or current~=rig then return end
	end
	if rig.Humanoid.RigType==Enum.HumanoidRigType.R15 then cleanup=bind(rig) end
end
local added,removing
if module:GetAttribute("UsePlayerCharacter") then
	added=player.CharacterAdded:Connect(attach)
	removing=player.CharacterRemoving:Connect(detach)
	if player.Character then task.spawn(attach,player.Character) end
else
	local target=module:FindFirstChild("TargetRig")
	local rig=target and target.Value or workspace:WaitForChild("ThreeLiveR15Stage"):WaitForChild("R15 Invocateur")
	attach(rig)
end
script.Destroying:Connect(function()
	if added then added:Disconnect();removing:Disconnect() end
	if current then detach(current) end
end)
