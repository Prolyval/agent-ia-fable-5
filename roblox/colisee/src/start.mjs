import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
let source=process.argv[2]||path.join(here,'aura-tiers');
if(!['js/auras','src/abilities/shots','vfx-playground-2/src/abilities/shots'].some(p=>fs.existsSync(path.join(source,p)))){
  const picker=[
    'Add-Type -AssemblyName System.Windows.Forms',
    '$d=New-Object Windows.Forms.FolderBrowserDialog',
    "$d.Description='Choisir vfx-playground-2 pour les attaques, ou aura-tiers pour les auras v3'",
    'if($d.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);[Console]::Write($d.SelectedPath) }'
  ].join(';');
  const select=spawnSync('powershell.exe',['-NoProfile','-STA','-Command',picker],{encoding:'utf8',windowsHide:true});
  if(select.error)throw select.error;
  if(select.status!==0)throw Error(select.stderr||'Sélection du dossier interrompue');
  source=select.stdout.trim();
  if(!source)process.exit(0);
}
process.argv=[process.execPath,path.join(here,'serve.mjs'),path.resolve(source),path.join(here,'lune.exe')];
await import('./serve.mjs');