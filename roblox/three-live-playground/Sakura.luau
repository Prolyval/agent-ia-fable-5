-- Vertex positions are the output of the source vertex shaders in cast-local space.
return function(info,keep,bounds,fix,partFor,makeAppearance,texture,frozen)
 local blocks={};local immutable={};local asset=game.AssetService
 for k,b in info.blocks do
  if frozen and frozen[k] then
   for _,poses in frozen[k] do
    local p=keep(Instance.new("MeshPart"))
    p.Name=b.name;p.Anchored=true;p.CanCollide=false;p.CanTouch=false;p.CanQuery=false;p.CastShadow=false;p.DoubleSided=true
    p.Color=Color3.new(1,1,1);p.Material=Enum.Material.Neon;p.Transparency=.025
    p:SetAttribute("Layer",k);p:SetAttribute("VertexOffset",b.offset);p:SetAttribute("RenderOrder",b.order)
    table.insert(immutable,{layer=k,poses=poses,part=p,appearance=makeAppearance(p,texture)})
   end
   continue
  end
  local pieces={};blocks[k]=pieces
  local step=math.max(1,math.min(math.floor(6200/b.vertices),math.floor(15000/(#b.faces/3))))
  for start=0,b.instances-1,step do
   local n=math.min(step,b.instances-start);local mesh=keep(assert(asset:CreateEditableMesh(),"Budget EditableMesh pour "..b.name))
   local verts=table.create(n*b.vertices);local uvs=table.create(n*b.vertices)
   for instance=start,start+n-1 do
    local x=b.rect[1]+(instance%b.cols)*b.rect[3];local y=b.rect[2]+math.floor(instance/b.cols)*b.rect[4]
    local offset=(instance-start)*b.vertices
    for j=1,b.vertices do
     local uv=(j-1)*2;local idx=offset+j
     verts[idx]=mesh:AddVertex(Vector3.zero)
     uvs[idx]=mesh:AddUV(Vector2.new((x+.5+math.clamp(b.uv[uv+1],0,1)*(b.rect[3]-1))/info.size,(y+.5+(1-math.clamp(b.uv[uv+2],0,1))*(b.rect[4]-1))/info.size))
    end
    for j=1,#b.faces,3 do
     local a,c,d=offset+b.faces[j]+1,offset+b.faces[j+1]+1,offset+b.faces[j+2]+1
     if a~=c and a~=d and c~=d then local fid=mesh:AddTriangle(verts[a],verts[c],verts[d]);mesh:SetFaceUVs(fid,{uvs[a],uvs[c],uvs[d]}) end
    end
   end
   bounds(mesh,16);mesh=keep(fix(mesh));local p=keep(partFor(mesh,texture));local sa=makeAppearance(p,texture)
   p.Name=b.name;p:SetAttribute("Layer",k);p:SetAttribute("VertexOffset",b.offset+start*b.vertices);p:SetAttribute("RenderOrder",b.order)
   local billboard=b.name=="SakuraHeartFlare" or b.name=="SakuraHorizonFlare" or b.name=="SakuraSparks"
   table.insert(pieces,{mesh=mesh,verts=verts,part=p,base=p.Size,offset=b.streamOffset+start*b.vertices,appearance=sa,billboard=billboard,ids={},points={}})
  end
 end
 local previous,previousDense;local previousStart=0
 local previousRotation
 local function position(frame,byte)return Vector3.new(buffer.readi16(frame,byte),buffer.readi16(frame,byte+2),buffer.readi16(frame,byte+4))/512 end
 return function(core,coreAt,meta,changed,model,origin,scale,camera,pose,dense)
  for _,item in immutable do
   local k=item.layer
   local template=item.poses[pose]
   if not meta.visible[k] or not template then item.part.Parent=nil;continue end
   if item.template~=template then
    item.part:ApplyMesh(template);item.template=template
   end
   item.appearance.EmissiveStrength=meta.emission[k]
   item.part.CFrame=origin;item.part.Size=template.Size*scale;item.part.Parent=model
  end
  local a=meta.camera
  local reference=CFrame.fromMatrix(Vector3.zero,Vector3.new(a[1],a[2],a[3]),Vector3.new(a[5],a[6],a[7]),Vector3.new(a[9],a[10],a[11]))
  local rotation=if camera then origin.Rotation:Inverse()*camera.CFrame.Rotation*reference:Inverse() else CFrame.identity
  local moved=not previousRotation or rotation.LookVector:Dot(previousRotation.LookVector)<.999999 or rotation.RightVector:Dot(previousRotation.RightVector)<.999999
  for k,pieces in blocks do
   local isDense=info.blocks[k].dense
   local frame=if isDense then dense else core
   local at=if isDense then 0 else coreAt
   local old=if isDense then previousDense else previous
   local oldAt=if isDense then 0 else previousStart
   for _,piece in pieces do
    if not meta.visible[k] then piece.part.Parent=nil;continue end
    local force=piece.part.Parent==nil or not old
    if changed or force or (moved and piece.billboard) then
     if piece.billboard then
      for j=1,#piece.verts,4 do
       local byte=at+(piece.offset+j-1)*6
       local p,q,r,s=position(frame,byte),position(frame,byte+6),position(frame,byte+12),position(frame,byte+18)
       local center=(p+q+r+s)*.25
       local points=piece.points
       points[j]=center+rotation:VectorToWorldSpace(p-center);points[j+1]=center+rotation:VectorToWorldSpace(q-center)
       points[j+2]=center+rotation:VectorToWorldSpace(r-center);points[j+3]=center+rotation:VectorToWorldSpace(s-center)
      end
      piece.mesh:BatchSetValues(piece.verts,piece.points)
     else
      local ids,points=piece.ids,piece.points
      table.clear(ids);table.clear(points)
      for j,v in piece.verts do
       local byte=(piece.offset+j-1)*6;local a=at+byte;local b=oldAt+byte
       if force or buffer.readu32(frame,a)~=buffer.readu32(old,b) or buffer.readu16(frame,a+4)~=buffer.readu16(old,b+4) then
        local nextId=#ids+1;ids[nextId]=v;points[nextId]=position(frame,a)
       end
      end
      if #ids>0 then piece.mesh:BatchSetValues(ids,points) end
     end
     piece.appearance.EmissiveStrength=meta.emission[k]
    end
    piece.part.CFrame=origin;piece.part.Size=piece.base*scale;piece.part.Parent=model
   end
  end
  previous=core;previousStart=coreAt;previousDense=dense;previousRotation=rotation
 end
end
