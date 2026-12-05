--!optimize 2
local Streams = {}

-- Each patch is an absolute rectangle. Checkpoints allow forward skips and arbitrary seeks.
function Streams.texture(folder, image, interval, decode)
 local current = -1
 local buffers, slots, nextSlot = {}, {}, 1
 local function paint(prefix, index)
  local packet = decode(folder[string.format("%s%03d", prefix, index)])
  local count = buffer.readu16(packet, 0)
  local offset = 2
  for _ = 1, count do
   local x, y = buffer.readu16(packet,offset), buffer.readu16(packet,offset+2)
   local w, h = buffer.readu16(packet,offset+4), buffer.readu16(packet,offset+6)
   local bytes = w*h*4
   local scratch = buffers[bytes]
   if not scratch then
    local oldSize = slots[nextSlot]
    if oldSize then buffers[oldSize]=nil end
    scratch=buffer.create(bytes);buffers[bytes]=scratch;slots[nextSlot]=bytes;nextSlot=nextSlot%8+1
   end
   buffer.copy(scratch,0,packet,offset+8,bytes)
   image:WritePixelsBuffer(Vector2.new(x,y),Vector2.new(w,h),scratch)
   offset += 8 + bytes
  end
 end
 return function(index)
  if current == index then return end
  local anchor = index-index%interval
  if current < 0 or index < current or index-current > index-anchor+1 then
   image:DrawRectangle(Vector2.zero,image.Size,Color3.new(),1,Enum.ImageCombineType.Overwrite)
   paint("K",anchor)
   current = anchor
  end
  for i=current+1,index do paint("T",i) end
  current = index
 end
end

function Streams.light(data, hz)
 local stride = 25*4
 local count = buffer.len(data)/stride
 local lamps = {table.create(9),table.create(9)}
 local rune, flash = table.create(3),table.create(4)
 return function(time, meta)
  local phase = math.clamp(time*hz,0,count-1)
  local i = math.floor(phase)
  local a, b, t = i*stride, math.min(i+1,count-1)*stride, phase-i
  local function value(channel)
   local offset = channel*4
   local first = buffer.readf32(data,a+offset)
   return first + (buffer.readf32(data,b+offset)-first)*t
  end
  for k=1,2 do for j=1,9 do lamps[k][j]=value((k-1)*9+j-1) end end
  for j=1,3 do rune[j]=value(17+j) end
  for j=1,4 do flash[j]=value(20+j) end
  meta.lights,meta.rune,meta.flash=lamps,rune,flash
 end
end
return Streams
