--!optimize 2
local Asset=game:GetService("AssetService")
local Encode=game:GetService("EncodingService")
local Http=game:GetService("HttpService")
local Run=game:GetService("RunService")
local Catalog={}
local sakuraMeshes=require(script.Sakura)
local nativePoses=require(script.NativePoses)
local streams=require(script.Streams)
local bloomUsers=0
local bloom
local function acquireBloom(profile)
 local camera=workspace.CurrentCamera
 if not camera or not profile.enabled then return false end
 if not bloom or not bloom.Parent then
  bloom=Instance.new("BloomEffect");bloom.Name="ThreeLive · diffusion"
  bloom.Intensity=profile.effectiveBloom;bloom.Threshold=profile.bloomThreshold
  bloom.Size=math.clamp(math.round(56*profile.bloomRadius),0,56);bloom.Parent=camera
 end
 bloomUsers+=1;return true
end
local function srgb(v)return if v<=.0031308 then 12.92*v else 1.055*v^(1/2.4)-.055 end
local function sourceColor(v,start,mult)
 return Color3.new(srgb(math.clamp(v[start]*mult,0,1)),srgb(math.clamp(v[start+1]*mult,0,1)),srgb(math.clamp(v[start+2]*mult,0,1)))
end
local function setLamp(light,v,origin,scale)
 light.Enabled=v~=nil and #v>=8 and v[7]>.0001 and v[8]>0
 if not light.Enabled then light.Brightness=0;return end
 local radius=v[8];local decay=v[9] or 2
 -- Match the source falloff at two scene-space distances using the native range and intensity.
 local a,b=radius*.14,radius*.40
 local function power(d)return (1-(d/radius)^4)^2/math.max(.01,d^decay) end
 local ratio=math.sqrt(power(b)/power(a))
 local range=(b-ratio*a)/(1-ratio)
 light.Range=range*scale
 local peak=math.max(1,v[4],v[5],v[6])
 light.Brightness=peak*v[7]*power(a)/math.max(.0001,(1-a*scale/light.Range)^2)
 light.Color=sourceColor(v,4,1/peak);light.Parent.Position=origin:PointToWorldSpace(Vector3.new(v[1],v[2],v[3])*scale)
 light:SetAttribute("ThreeIntensity",v[7]);light:SetAttribute("ThreeDistance",radius);light:SetAttribute("ThreeDecay",decay)
end
local function decode(item)
 local encoded
 if item:IsA("StringValue") then encoded=item.Value else
  local chunks=item:GetChildren()
  table.sort(chunks,function(a,b)return a.Name<b.Name end)
  local pieces={}
  for i,chunk in chunks do pieces[i]=chunk.Value end
  encoded=table.concat(pieces)
 end
 return Encode:DecompressBuffer(Encode:Base64Decode(buffer.fromstring(encoded)),Enum.CompressionAlgorithm.Zstd)
end
local function asContent(texture)
 return if typeof(texture)=="Content" then texture else Content.fromObject(texture)
end
local sharedTextures,bakingTextures
local function staticTextures()
 while bakingTextures do task.wait() end
 if sharedTextures then return sharedTextures end
 bakingTextures=true
 local assets={}
 local ok,value=pcall(function()
  local function make(size,draw)
   local image=assert(Asset:CreateEditableImage({Size=Vector2.one*size}))
   table.insert(assets,image);draw(image);return image
  end
  return {
   white=make(8,function(im)im:DrawRectangle(Vector2.zero,im.Size,Color3.new(1,1,1),0,Enum.ImageCombineType.Overwrite)end),
   rune=make(768,function(im)im:WritePixelsBuffer(Vector2.zero,im.Size,decode(script.Runes))end),
  }
 end)
 bakingTextures=false
 if not ok then for _,image in assets do image:Destroy() end;error(value,2) end
 sharedTextures=value;return value
end
local function partFor(mesh,image)
 local p=Asset:CreateMeshPartAsync(Content.fromObject(mesh),{CollisionFidelity=Enum.CollisionFidelity.Box})
 p.Anchored=true;p.CanCollide=false;p.CanTouch=false;p.CanQuery=false;p.CastShadow=false;p.DoubleSided=true
 p.Color=Color3.new(1,1,1);p.Material=Enum.Material.Neon;p.Transparency=.025
 p.TextureContent=asContent(image)
 return p
end
local function bounds(m,s)
 local col=m:AddColor(Color3.new(),0)
 local f=m:AddTriangle(m:AddVertex(-Vector3.one*s),m:AddVertex(Vector3.one*s),m:AddVertex(Vector3.zero))
 m:SetFaceColors(f,{col,col,col})
end
local function vector(a,n)return Vector3.new(a[n],a[n+1],a[n+2]) end
local function fix(m)
 local fixed=assert(Asset:CreateEditableMeshAsync(Content.fromObject(m),{FixedSize=true}),"Budget de maillages atteint")
 m:Destroy();return fixed
end
local function still(item,info,image,keep)
 local m=keep(assert(Asset:CreateEditableMesh()))
 local verts,uvs={},{}
 local rc=item.rect
 for i=1,#item.pos,3 do table.insert(verts,m:AddVertex(vector(item.pos,i))) end
 for i=1,#item.uv,2 do
  table.insert(uvs,m:AddUV(Vector2.new((rc[1]+.5+math.clamp(item.uv[i],0,1)*(rc[3]-1))/info.size,(rc[2]+.5+(1-math.clamp(item.uv[i+1],0,1))*(rc[4]-1))/info.size)))
 end
 for i=1,#item.faces,3 do
  local a,b,c=item.faces[i]+1,item.faces[i+1]+1,item.faces[i+2]+1
  if a~=b and a~=c and b~=c then local face=m:AddTriangle(verts[a],verts[b],verts[c]);m:SetFaceUVs(face,{uvs[a],uvs[b],uvs[c]}) end
 end
 bounds(m,2);m=keep(fix(m))
 local p=keep(partFor(m,image))
 p.Name=item.kind;p:SetAttribute("RenderOrder",item.order)
 return {part=p,base=p.Size,kind=item.kind}
end
local function dynamic(info,keep)
 local texture=keep(assert(Asset:CreateEditableImage({Size=Vector2.new(96,32)})))
 local pixels=buffer.create(96*32*4)
 for y=0,31 do for x=0,95 do
  local kind=math.floor(x/32);local u=((x%32+.5)/32)*2-1;local v=((y+.5)/32)*2-1
  local alpha
  if kind==0 then alpha=(1-math.abs(u))^.8
  elseif kind==1 then alpha=math.max(0,1-math.abs(u)*3.4)*(1-math.abs(v))
  else local a=math.atan2(v,u);alpha=math.clamp((.69+.17*math.sin(5*a)+.08*math.sin(9*a)-(u*u+v*v)^.5)*9,0,1) end
  local off=(y*96+x)*4;buffer.writeu32(pixels,off,0xffffff+math.floor(alpha*255+.5)*0x1000000)
 end end
 texture:WritePixelsBuffer(Vector2.zero,texture.Size,pixels)
 local m=keep(assert(Asset:CreateEditableMesh()));local uvSets={}
 for kind=0,2 do local a=(kind*32+.5)/96;local b=(kind*32+31.5)/96
  uvSets[kind]={m:AddUV(Vector2.new(a,.015625)),m:AddUV(Vector2.new(b,.015625)),m:AddUV(Vector2.new(a,.984375)),m:AddUV(Vector2.new(b,.984375))}
 end
 local slots={}
 for i=1,info.capacity do
  local points={};for j=1,4 do points[j]=m:AddVertex(Vector3.zero) end
  local c=m:AddColor(Color3.new(1,1,1),0)
  local a=m:AddTriangle(points[1],points[2],points[3]);local b=m:AddTriangle(points[3],points[2],points[4])
  m:SetFaceColors(a,{c,c,c});m:SetFaceColors(b,{c,c,c})
  slots[i]={points=points,color=c,a=a,b=b,kind=-1}
 end
 bounds(m,32);m=keep(fix(m))
 local p=keep(partFor(m,texture));p.Name="Rubans et particules";p:SetAttribute("RenderOrder",15)
 return {m=m,part=p,slots=slots,uv=uvSets,last=0,base=p.Size}
end
function Catalog.Prepare(id,onProgress)
 local folder=assert(script:FindFirstChild(id),"Sort inconnu")
 local info=Http:JSONDecode(buffer.tostring(decode(folder.Top)))
 local sampleLight=streams.light(decode(folder.Light),info.lightHz)
 local frozen=if info.blocks and Run:IsRunning() and Run:IsClient() then nativePoses(folder,info,decode,bounds,onProgress) else nil
 local items={};local connection;local dead=false;local activeBloom=false
 local function releaseBloom()
  if activeBloom then activeBloom=false;bloomUsers-=1;if bloomUsers==0 and bloom then bloom:Destroy();bloom=nil end end
 end
 local function keep(v)table.insert(items,v);return v end
 local h={Duration=info.duration,Frames=info.frames}
 function h:Destroy()
  if dead then return end;dead=true;if connection then connection:Disconnect() end;releaseBloom()
  for i=#items,1,-1 do items[i]:Destroy() end;table.clear(items)
 end
 local ok,err=pcall(function()
  local model=keep(Instance.new("Model"));model.Name="ThreeLive_"..id
  local img=keep(assert(Asset:CreateEditableImage({Size=Vector2.one*info.size}),"Budget image atteint"))
  local white,runeImg
  if Run:IsRunning() and Run:IsClient() then
   local textures=staticTextures();white=textures.white;runeImg=textures.rune
  else
   white=keep(assert(Asset:CreateEditableImage({Size=Vector2.one*8})))
   white:DrawRectangle(Vector2.zero,white.Size,Color3.new(1,1,1),0,Enum.ImageCombineType.Overwrite)
   runeImg=keep(assert(Asset:CreateEditableImage({Size=Vector2.one*768})))
   runeImg:WritePixelsBuffer(Vector2.zero,runeImg.Size,decode(script.Runes))
  end
  local templates={}
  local function appearance(part,texture)
   if not templates[texture] then
    local s=keep(Asset:CreateSurfaceAppearanceAsync({ColorMap=asContent(texture),EmissiveMask=asContent(white)}))
    s.AlphaMode=Enum.AlphaMode.Transparency;templates[texture]=s
   end
   local sa=templates[texture]:Clone();part.TextureContent=Content.none;sa.Parent=part;return sa
  end
  local flash
  if game.Players.LocalPlayer then
   local gui=keep(Instance.new("ScreenGui"));gui.Name="ThreeLiveImpact";gui.ResetOnSpawn=false;gui.IgnoreGuiInset=true;gui.DisplayOrder=1;gui.Enabled=false
   flash=Instance.new("Frame");flash.Size=UDim2.fromScale(1,1);flash.BorderSizePixel=0;flash.Parent=gui;gui.Parent=game.Players.LocalPlayer:WaitForChild("PlayerGui")
  end
  local extent=info.runes.size/2
  local rune=still({rect={0,0,768,768},pos={-extent,0,-extent,extent,0,-extent,-extent,0,extent,extent,0,extent},
   uv={0,1,1,1,0,0,1,0},faces={0,2,1,2,3,1},kind="Cercle runique",order=1},{size=768},runeImg,keep)
  rune.part.Parent=model
  local runeMaterial=appearance(rune.part,runeImg)
  local surfaces={};for i,m in info.meshes do surfaces[i]=still(m,info,img,keep);surfaces[i].part:SetAttribute("Surface",i);surfaces[i].sa=appearance(surfaces[i].part,img) end
  local drawTree=if info.blocks then sakuraMeshes(info,keep,bounds,fix,partFor,appearance,img,frozen) else nil
  local dyn=if not drawTree then dynamic(info,keep) else nil
  if dyn then dyn.sa=appearance(dyn.part,dyn.part.TextureContent.Object);dyn.part.Parent=model end
  local lamps={}
  for i=1,2 do local a=Instance.new("Part");a.Size=Vector3.one*.05;a.Transparency=1;a.Anchored=true;a.CanCollide=false;a.CanQuery=false;a.CanTouch=false;a.Parent=model
   local l=Instance.new("PointLight");l.Parent=a;lamps[i]=l end
  local last=-1;local meta;local frame,dense;local start,n
  local paint=streams.texture(folder,img,info.keyInterval,decode)
  local lastOrigin,lastScale,lastCamera,lastView,lastFov
  function h:Seek(time,origin,scale,camera)
   assert(not dead,"Lecteur fermé");origin=origin or CFrame.identity;scale=scale or 1;camera=camera or workspace.CurrentCamera
   local index=math.clamp(math.floor(time*info.fps+.00001),0,info.frames-1)
   local changed=index~=last
   if not activeBloom then activeBloom=acquireBloom(info.post) end
   if changed then
    frame=decode(folder[string.format("%03d",index)])
    local header=buffer.readu32(frame,0);n=buffer.readu32(frame,4);start=8+header
    meta=Http:JSONDecode(buffer.readstring(frame,8,header))
    paint(index)
    if info.blocks and not frozen then dense=decode(folder[string.format("F%03d",index)]) end
    last=index
   end
   sampleLight(time,meta)
   local peak=math.max(1,table.unpack(meta.rune));runeMaterial.Color=sourceColor(meta.rune,1,1/peak);runeMaterial.EmissiveStrength=peak
   if flash then
    local v=meta.flash;flash.Parent.Enabled=v[4]>.001
    if flash.Parent.Enabled then flash.BackgroundColor3=sourceColor(v,1,1);flash.BackgroundTransparency=1-.75*math.clamp(v[4],0,1) end
   end
   for i,l in lamps do setLamp(l,meta.lights[i],origin,scale) end
   local cf,view,fov=camera and camera.CFrame,camera and camera.ViewportSize,camera and camera.FieldOfView
   if not changed and origin==lastOrigin and scale==lastScale and cf==lastCamera and view==lastView and fov==lastFov and model.Parent then return model,meta end
   lastOrigin,lastScale,lastCamera,lastView,lastFov=origin,scale,cf,view,fov
   rune.part.CFrame=origin*CFrame.new(0,.008*scale,0);rune.part.Size=rune.base*scale
   if drawTree then drawTree(frame,start+n,meta,changed,model,origin,scale,camera,index+1,dense) end
   for i,item in surfaces do
    local t=meta.poses[tostring(i)] or meta.poses[i]
    if not t then item.part.Parent=nil;continue end
    local cf=origin*CFrame.new(t[1]*scale,t[2]*scale,t[3]*scale,t[4],t[5],t[6],t[7])
    local size=vector(t,8)*scale
    if item.kind=="screen" and camera then
     local view=camera.ViewportSize;local height=2.5*math.tan(math.rad(camera.FieldOfView)/2)*1.04
     cf=camera.CFrame*CFrame.new(0,0,-1.25);size=Vector3.new(height*view.X/math.max(1,view.Y),height,1)
    elseif item.kind=="billboard" and camera then cf=CFrame.new(cf.Position)*camera.CFrame.Rotation end
    item.sa.EmissiveStrength=meta.emission[i];item.part.Size=item.base*size;item.part.CFrame=cf;item.part.Parent=model
   end
   if changed and dyn then
    local count=n/29;local m=dyn.m
    for i=1,count do
     local off=start+(i-1)*29;local s=dyn.slots[i]
     for j=1,4 do local at=off+(j-1)*6;m:SetPosition(s.points[j],Vector3.new(buffer.readi16(frame,at),buffer.readi16(frame,at+2),buffer.readi16(frame,at+4))/512) end
     m:SetColor(s.color,Color3.fromRGB(buffer.readu8(frame,off+24),buffer.readu8(frame,off+25),buffer.readu8(frame,off+26)))
     m:SetColorAlpha(s.color,buffer.readu8(frame,off+27)/255)
     local kind=buffer.readu8(frame,off+28)
     if kind~=s.kind then local uv=dyn.uv[kind];m:SetFaceUVs(s.a,{uv[1],uv[2],uv[3]});m:SetFaceUVs(s.b,{uv[3],uv[2],uv[4]});s.kind=kind end
    end
    for i=count+1,dyn.last do m:SetColorAlpha(dyn.slots[i].color,0) end
    dyn.last=count
   end
   if dyn then dyn.part.CFrame=origin;dyn.part.Size=dyn.base*scale;dyn.sa.EmissiveStrength=meta.dynamicGain end
   model.Parent=workspace
   return model,meta
  end
  function h:Play(origin,scale)
   if connection then connection:Disconnect() end;self:Seek(0,origin,scale)
   local elapsed=0;connection=Run.Heartbeat:Connect(function(dt)
    elapsed+=dt
    if elapsed>=info.duration then connection:Disconnect();connection=nil;model.Parent=nil;releaseBloom();if flash then flash.Parent.Enabled=false end;return end
    self:Seek(elapsed,origin,scale)
   end)
  end
 end)
 if not ok then h:Destroy();error(err,2) end
 return h
end
return Catalog
