return function(source, explicitImport)
 local store=game:GetService("ReplicatedStorage")
 local existing=store:FindFirstChild(source.Name)
 if existing then
  local schema=existing:GetAttribute("ThreeLiveStrikeSchema")
  assert(existing:IsA("ModuleScript") and (schema==1 or schema==2) and existing:FindFirstChild("Trails"),"Nom de catalogue déjà utilisé")
  if existing:GetAttribute("ThreeLiveStrikeBuild")==source:GetAttribute("ThreeLiveStrikeBuild") then return existing end
  if not explicitImport then return existing end
 end
 local replacement=source:Clone()
 if existing then
  local storage=game:GetService("ServerStorage")
  local backups=storage:FindFirstChild("ThreeLiveVersionsPrecedentes")
  assert(not backups or backups:IsA("Folder"),"Le dossier de sauvegarde est indisponible")
  if not backups then
   backups=Instance.new("Folder")
   backups.Name="ThreeLiveVersionsPrecedentes"
   backups.Parent=storage
  end
  existing.Parent=backups
 end
 replacement.Parent=store
 return replacement
end
