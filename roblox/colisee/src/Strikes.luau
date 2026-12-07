--!optimize 2
local Assets=game:GetService("AssetService")
local Http=game:GetService("HttpService")
local Encoding=game:GetService("EncodingService")
local Run=game:GetService("RunService")
local Trails=require(script.Trails)
local M={}
local function decode(s)
 return Encoding:DecompressBuffer(Encoding:Base64Decode(buffer.fromstring(s)),Enum.CompressionAlgorithm.Zstd)
end
local function blob(entry)
 if entry:IsA("StringValue") then return decode(entry.Value) end
 local chunks=entry:GetChildren();table.sort(chunks,function(a,b)return a.Name<b.Name end)
 local pieces=table.create(#chunks)
 for i,c in chunks do pieces[i]=c.Value end
 return decode(table.concat(pieces))
end
local function samplePos(frame,n)
 return Vector3.new(buffer.readi16(frame,n),buffer.readi16(frame,n+2),buffer.readi16(frame,n+4))/256
end
local function rgb(frame,n)
 return Color3.fromRGB(buffer.readu8(frame,n),buffer.readu8(frame,n+1),buffer.readu8(frame,n+2))
end
local function clip(folder,keep)
 local info=Http:JSONDecode(buffer.tostring(blob(folder.Topology)))
 assert(info.layout==nil or info.layout==2,"Disposition des poses inconnue")
 local stride=if info.layout==2 then 6 else 10
 local model=keep(Instance.new("Model"));model.Name=folder.Name
 local meshes,parts,stream={}, {}, {}
 local first=blob(folder["0"])
 for _,batch in info.batches do
  local m=keep(assert(Assets:CreateEditableMesh(),"Budget EditableMesh épuisé"))
  local colorCount=batch.colorCount or batch.count
  local colorStart=if info.layout==2 then info.count*6+batch.colorStart*4 else batch.start*10+6
  local colorStride=if info.layout==2 then 4 else 10
  local verts,colors=table.create(batch.count),table.create(colorCount)
  for i=1,colorCount do
   local n=colorStart+(i-1)*colorStride
   colors[i]=m:AddColor(rgb(first,n),buffer.readu8(first,n+3)/255)
  end
  for i=1,batch.count do
   local n=(batch.start+i-1)*stride
   verts[i]=m:AddVertex(samplePos(first,n))
   if i%2500==0 then task.wait() end
  end
  -- Fixed symmetric bounds keep moving vertices centred on the projectile at every pose.
  local bound=Vector3.one*info.extent
  local lo=m:AddVertex(-bound);local hi=m:AddVertex(bound);local mid=m:AddVertex(Vector3.zero)
  local mask=m:AddColor(Color3.new(),0);m:SetFaceColors(m:AddTriangle(lo,hi,mid),{mask,mask,mask})
  local faces=batch.faces
  for i=1,#faces,3 do
   local a,b,c=faces[i],faces[i+1],faces[i+2]
   if a~=b and b~=c and a~=c then
    local face=m:AddTriangle(verts[a],verts[b],verts[c])
    if batch.colorRefs then a,b,c=batch.colorRefs[a],batch.colorRefs[b],batch.colorRefs[c] end
    m:SetFaceColors(face,{colors[a],colors[b],colors[c]})
   end
   if i%9000==1 and i>1 then task.wait() end
  end
  -- The topology never changes in play. Release the expandable builder before the next batch.
  local fixed=keep(assert(Assets:CreateEditableMeshAsync(Content.fromObject(m),{FixedSize=true}),"Budget du maillage fixe épuisé"))
  m:Destroy();m=fixed
  local p=keep(Assets:CreateMeshPartAsync(Content.fromObject(m),{CollisionFidelity=Enum.CollisionFidelity.Box}))
  p.Color=Color3.new(1,1,1);p.Material=if batch.add then Enum.Material.Neon else Enum.Material.SmoothPlastic
  p.Anchored=true;p.CanCollide=false;p.CanTouch=false;p.CanQuery=false;p.CastShadow=false;p.DoubleSided=true;p.Parent=model
  local billboards={}
  for i,center in batch.centers do if center~=0 then table.insert(billboards,i) end end
  table.insert(meshes,{m=m,verts=verts,colors=colors,start=batch.start,centers=batch.centers,billboards=billboards,
   colorStart=colorStart,colorStride=colorStride});table.insert(parts,{part=p,size=p.Size})
 end
 local prev=first;local last=0;local lastRight,lastUp
 local referenceRight=Vector3.new(unpack(info.right));local referenceUp=Vector3.new(unpack(info.up))
 local function draw(t,cf,scale,parent)
  local idx=math.clamp(math.floor(t/info.duration*info.intervals+.5),0,info.intervals)
  local camera=workspace.CurrentCamera
  local right=if camera then cf:VectorToObjectSpace(camera.CFrame.RightVector) else referenceRight
  local up=if camera then cf:VectorToObjectSpace(camera.CFrame.UpVector) else referenceUp
  local changedView=not lastRight or (lastRight-right).Magnitude>.0002 or (lastUp-up).Magnitude>.0002
  if idx~=last or changedView then
   local frame=if idx==last then prev else stream[idx]
   if not frame then frame=blob(folder[tostring(idx)]);table.clear(stream);stream[idx]=frame end
   for _,b in meshes do
    local poseChanged=idx~=last
    local indices=if poseChanged then b.verts else b.billboards
    for k,item in indices do
     local i=if poseChanged then k else item
     local vid=b.verts[i]
     local n=(b.start+i-1)*stride
     local center=b.centers[i]
     if center~=0 then
      local pivot=samplePos(frame,(b.start+center-1)*stride)
      local delta=samplePos(frame,n)-pivot
      b.m:SetPosition(vid,pivot+right*delta:Dot(referenceRight)+up*delta:Dot(referenceUp))
     elseif buffer.readu32(frame,n)~=buffer.readu32(prev,n) or buffer.readu16(frame,n+4)~=buffer.readu16(prev,n+4) then b.m:SetPosition(vid,samplePos(frame,n)) end
    end
    if poseChanged then
     for i,id in b.colors do
      local n=b.colorStart+(i-1)*b.colorStride
      local value,old=buffer.readu32(frame,n),buffer.readu32(prev,n)
      if value~=old then
       if bit32.band(value,0xffffff)~=bit32.band(old,0xffffff) then b.m:SetColor(id,rgb(frame,n)) end
       if bit32.rshift(value,24)~=bit32.rshift(old,24) then b.m:SetColorAlpha(id,bit32.rshift(value,24)/255) end
      end
     end
    end
   end
   prev=frame;last=idx;lastRight=right;lastUp=up
  end
  for _,p in parts do p.part.CFrame=cf;if p.scale~=scale then p.part.Size=p.size*scale;p.scale=scale end end
  model.Parent=parent
  return idx+1
 end
 return {draw=draw,hide=function()model.Parent=nil end,duration=info.duration}
end
-- Find the first key strictly after the cursor, including when seeking back.
local function upperBound(rows,cursor)
 local lo,hi=1,#rows+1
 while lo<hi do
  local mid=math.floor((lo+hi)/2)
  if rows[mid][1]<=cursor then lo=mid+1 else hi=mid end
 end
 return lo
end
local function sampleLight(track,age)
 local keys=track.keys
 local cursor=math.clamp(age/track.duration,0,1)*track.intervals
 local n=upperBound(keys,cursor)
 local a,b=keys[math.max(1,n-1)],keys[math.min(n,#keys)]
 local u=if a==b then 0 else (cursor-a[1])/(b[1]-a[1])
 return a[2]+(b[2]-a[2])*u,a[3]+(b[3]-a[3])*u,
  Color3.fromHex(a[4]):Lerp(Color3.fromHex(b[4]),u),
  Vector3.new(a[5],a[6],a[7]):Lerp(Vector3.new(b[5],b[6],b[7]),u)
end
function M.List()
 local keys={}
 for _,f in script:GetChildren() do if f:FindFirstChild("Config") then table.insert(keys,f.Name) end end
 table.sort(keys);return keys
end
function M.Settings(id)
 return Http:JSONDecode(buffer.tostring(blob(script[id].Config)))
end
local function readPose(value)
 if typeof(value)=="function" then value=value() end
 if typeof(value)=="CFrame" then return value end
 if typeof(value)=="Vector3" then return CFrame.new(value) end
 if typeof(value)=="Instance" and value.Parent then
  if value:IsA("Attachment") then return value.WorldCFrame end
  if value:IsA("BasePart") then return value.CFrame end
  if value:IsA("Model") then return value:GetPivot() end
 end
 return nil
end
function M.Prepare(id,scale)
 local folder=assert(script:FindFirstChild(id),"Compétence absente: "..tostring(id))
 assert(folder:FindFirstChild("Config"),"Kit invalide")
 scale=scale or 1;assert(type(scale)=="number" and scale>0 and scale<1000,"Échelle invalide")
 local kit=Http:JSONDecode(buffer.tostring(blob(folder.Config)))
 local bag={};local conn;local dead=false
 local function keep(v)table.insert(bag,v);return v end
 local function destroy()
  if dead then return end;dead=true
  if conn then conn:Disconnect() end
  for i=#bag,1,-1 do bag[i]:Destroy() end;table.clear(bag)
 end
 local ok,result=pcall(function()
  local container=keep(Instance.new("Folder"));container.Name="ThreeLive_"..id
  local wrap=clip(folder.wrap,keep);local impact=clip(folder.impact,keep)
  local trails=Trails(script,kit,container,decode)
  local lamp=keep(Instance.new("Part"));lamp.Name="Lumière";lamp.Anchored=true;lamp.CanQuery=false;lamp.CanTouch=false;lamp.CanCollide=false;lamp.CastShadow=false;lamp.Transparency=1;lamp.Size=Vector3.one*.01;lamp.Parent=container
  local light=Instance.new("PointLight");light.Parent=lamp
  local phase="ready";local start=0;local origin,previous,lastPose,contactPose;local elapsed=0
  local turn=CFrame.Angles(0,math.pi,0)
  local arrival=kit.timing.CHARGE+kit.timing.FLIGHT
  local function emit(rows,pos,now)for _,row in rows do trails.emit(row,pos,now,scale) end end
  local function update(atTime)
   if dead or phase=="ready" then return end
   local now=atTime or os.clock();local age=now-start;local pose=readPose(origin)
   if not pose then destroy();return end
   local idx,sample;local hit=phase=="hit"
   if hit then
    if contactPose and age<wrap.duration-arrival then
     wrap.draw(arrival+age,contactPose*turn,scale,container)
    else wrap.hide() end
    if age<impact.duration then idx=impact.draw(age,pose,scale,container) else impact.hide() end
   else
    lastPose=pose
    if phase=="charge" then sample=math.min(age,kit.timing.CHARGE)
    else
     local flight=kit.timing.FLIGHT
     sample=kit.timing.CHARGE+(if age<=flight then age else age%flight)
     local lo=math.max(elapsed,age-math.max(2,flight))
     for cycle=math.floor(lo/flight),math.floor(age/flight) do
      local rows=kit.emission.flight
      for i=upperBound(rows,lo-cycle*flight),#rows do
       local row=rows[i]
       local t=cycle*flight+row[1]
       if t>age then break end
       if t>lo and t<=age then
        local u=math.clamp((t-elapsed)/math.max(age-elapsed,.00001),0,1)
        trails.emit(row,previous:Lerp(pose.Position,u),start+t,scale)
       end
      end
     end
    end
    -- The source faces local +Z, Roblox projectiles point down local -Z.
    idx=wrap.draw(sample,pose*turn,scale,container)
   end
   local channel=if hit then "impact" else "wrap"
   local track=kit.lightTracks and kit.lightTracks[channel]
   light.Enabled=idx~=nil
   if idx and track then
    local power,range,color,offset=sampleLight(track,if hit then age else sample)
    lamp.CFrame=pose*CFrame.new(offset*scale)
    light.Color=color;light.Range=math.clamp(range*scale,0,60);light.Brightness=power
   elseif idx then
    local l=kit.phases[channel].light[idx]
    lamp.CFrame=pose;light.Enabled=l~=nil
    if l then light.Color=Color3.fromHex(l[3]);light.Range=math.clamp(l[2]*scale,0,60);light.Brightness=l[1] end
   end
   local remaining=trails.step(now);elapsed=age;previous=pose.Position
   if hit and age>=impact.duration and remaining==0 then destroy() end
  end
  local handle={}
  local function begin(name,where)
   assert(not dead,"Lancer terminé")
   local cf=assert(readPose(where),"Cible du VFX absente")
   origin=where;phase=name;previous=cf.Position;elapsed=0;start=os.clock()
   container.Parent=workspace
   if not conn then conn=Run.Heartbeat:Connect(function()
    local good,why=pcall(update);if not good then destroy();warn("Three Live "..id..": "..tostring(why)) end
   end) end
   return cf
  end
  function handle:Charge(where)assert(phase=="ready","Charge déjà commencée");begin("charge",where);update(start) end
  function handle:Launch(projectile)
   assert(phase=="ready" or phase=="charge","Lancement déjà traité")
   local cf=begin("flight",projectile);emit(kit.emission.launch,cf.Position,start);update(start)
  end
  function handle:Hit(position,ground)
   if dead or phase=="hit" then return end
   local cf=assert(readPose(position),"Point de contact absent")
   if phase=="flight" then
    local last=readPose(origin) or lastPose
    contactPose=CFrame.new(cf.Position)*last.Rotation
   end
   begin("hit",readPose(ground) or CFrame.new(cf.Position));emit(kit.emission.hit,cf.Position,start);update(start)
  end
  function handle:Destroy()destroy() end
  function handle:IsAlive()return not dead end
  return handle
 end)
 if not ok then destroy();error(result,2) end
 return result
end
return M

