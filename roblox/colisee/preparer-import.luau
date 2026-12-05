-- À exécuter en mode Édition via le MCP, après avoir lancé servir-pack.mjs.
local http = game:GetService("HttpService")
local encoding = game:GetService("EncodingService")
local storage = game:GetService("ServerStorage")
assert(not game:GetService("RunService"):IsRunning(), "Arrêter le test Play avant l’import")
local stageName = "ThreeLiveColisee"
local digest = "8275212a73bdeb158a35a57b16b101285264e29bdb0ca827ade8bb4863f73c49"
local existing = storage:FindFirstChild(stageName)
if existing then
    assert(existing:GetAttribute("PackSHA256") == digest and existing:FindFirstChild("ThreeLiveAuras")
        and existing:FindFirstChild("ThreeLiveStrikes") and existing:FindFirstChild("ThreeLiveKitParRang"),
        "Un autre dossier de préparation existe dans ServerStorage. L’inspecter avant de continuer.")
    return existing:GetFullName()
end
local enabled = http.HttpEnabled
local ok, result = xpcall(function()
    if not enabled then http.HttpEnabled = true end
    local base = "http://127.0.0.1:49335"
    local length = tonumber(http:GetAsync(base.."/length", true))
    assert(length == 79115246, "Taille du pack Colisée v4 inattendue")
    local bytes = buffer.create(length)
    for offset = 0, length-1, 320000 do
        local part = encoding:Base64Decode(buffer.fromstring(http:GetAsync(base.."/chunk/"..offset, true)))
        assert(buffer.len(part) == math.min(320000,length-offset), "Bloc incomplet")
        buffer.copy(bytes,offset,part)
    end
    local hash = encoding:ComputeBufferHash(bytes, Enum.HashAlgorithm.Sha256)
    local hex = {}
    for i=0,buffer.len(hash)-1 do hex[i+1] = string.format("%02x",buffer.readu8(hash,i)) end
    assert(table.concat(hex) == digest, "Empreinte du pack incorrecte")
    local roots = game:GetService("SerializationService"):DeserializeInstancesAsync(bytes)
    local pack = roots[1]
    assert(#roots == 1 and pack:IsA("Folder") and pack.Name == stageName)
    assert(pack.ThreeLiveAuras:GetAttribute("ThreeLiveBuild") == "ceacbef3723c604d4578")
    assert(pack.ThreeLiveStrikes:GetAttribute("ThreeLiveStrikeBuild") == "a70d401ffdd06609de8b88f6948d8aecac8a6790639584c732ba2e56e36f0579")
    assert(pack.ThreeLiveKitParRang:IsA("ModuleScript") and not storage:FindFirstChild(stageName))
    pack:SetAttribute("PackSHA256",digest)
    pack.Parent = storage
    return pack:GetFullName()
end,debug.traceback)
if not enabled then http.HttpEnabled = false end
assert(ok,result)
return result
