--!optimize 2
local Http=game:GetService("HttpService")
local Assets=game:GetService("AssetService")
local masks={}
local function texture(module,shape,seed,decode)
 local sources=module.Masks[shape]
 local index=if shape=="CHIP" then math.clamp(math.floor(seed*8),0,7) else 0
 local source=sources[tostring(index)]
 if not masks[source] then
  local image=assert(Assets:CreateEditableImage({Size=Vector2.one*64}),"Budget image des particules épuisé")
  image:WritePixelsBuffer(Vector2.zero,image.Size,decode(source.Value))
  masks[source]=image
 end
 return masks[source]
end
local function smooth(a,b,t)
 local x=math.clamp((t-a)/(b-a),0,1)
 return x*x*(3-2*x)
end
local function linear(hex)
 local c=Color3.fromHex(hex)
 local function f(x)return if x<=.04045 then x/12.92 else ((x+.055)/1.055)^2.4 end
 return Vector3.new(f(c.R),f(c.G),f(c.B))
end
local function srgb(x)
 return if x<=.0031308 then math.max(x,0)*12.92 else 1.055*math.min(1,x)^(1/2.4)-.055
end
return function(module,kit,container,decode)
 local anchor=Instance.new("Part")
 anchor.Size=Vector3.one*.01;anchor.Transparency=1;anchor.Anchored=true;anchor.CanCollide=false;anchor.CanQuery=false;anchor.CanTouch=false;anchor.Parent=container
 local active,groups={},{}
 for _,cfg in kit.trail do groups[cfg.name]=cfg end
 local hot,mid,deep=linear(kit.palette.hot),linear(kit.palette.mid),linear(kit.palette.deep)
 local function emit(row,position,birth,scale)
  local cfg=groups[row[2]]
  local attach=Instance.new("Attachment")
  local start=position+Vector3.new(row[3],row[4],row[5])*scale
  attach.Position=start;attach.Parent=anchor
  local gui=Instance.new("BillboardGui");gui.Adornee=attach;gui.LightInfluence=0;gui.ClipsDescendants=false;gui.Parent=attach
  local img=Instance.new("ImageLabel");img.Size=UDim2.fromScale(1,1);img.BackgroundTransparency=1
  img.ImageContent=Content.fromObject(texture(module,cfg.shape,row[14],decode))
  img.Parent=gui
  table.insert(active,{attach=attach,gui=gui,img=img,birth=birth,scale=scale,cfg=cfg,start=start,
   vel=Vector3.new(row[6],row[7],row[8]),size=row[9],life=row[10],tint=Vector3.new(row[11],row[12],row[13]),seed=row[14],spin=row[15]})
 end
 local function step(now)
  for i=#active,1,-1 do
   local p=active[i];local age=math.max(now-p.birth,0);local t=age/p.life
   if t>=1 then
    p.attach:Destroy();active[i]=active[#active];active[#active]=nil
   else
    local k=math.max(p.cfg.drag,.001);local seed=p.seed
    local wobble=Vector3.new(math.sin(age*3.1+seed*41),math.cos(age*2.3+seed*17),math.sin(age*2.7+seed*73))
    p.attach.Position=p.start+p.scale*(p.vel*((1-math.exp(-k*age))/k)+Vector3.new(unpack(p.cfg.gravity))*(age*age*.5)+wobble*(p.cfg.turbulence*age*.55))
    local size=p.size*p.scale*(1-.6*t)*smooth(0,.08,t)
    p.gui.Size=UDim2.fromScale(size,size)
    p.img.Rotation=-(p.spin*age+seed*6.2831)*180/math.pi
    local c=hot:Lerp(mid,smooth(0,.34,t)):Lerp(deep,smooth(.3,.68,t)):Lerp(deep,smooth(.64,1,t))*p.tint*(1.3*kit.config.trailGlow)
    p.img.ImageColor3=Color3.new(srgb(c.X),srgb(c.Y),srgb(c.Z))
    p.img.ImageTransparency=1-smooth(0,.08,t)*(1-smooth(.55,1,t))
   end
  end
  return #active
 end
 return {emit=emit,step=step}
end

