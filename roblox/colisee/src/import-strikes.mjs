import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const [source,output,lune,base]=process.argv.slice(2);
if(!source||!output||!lune)throw Error('node import-strikes.mjs <projet Playground> <destination> <lune> [plugin v3]');
function run(exe,args){
 const proc=spawnSync(exe,args,{stdio:'inherit',windowsHide:true});
 if(proc.error)throw proc.error;if(proc.status!==0)throw Error('Échec de '+path.basename(args[0]));
}
const raw=path.join(output,'raw'),native=path.join(output,'native');
run(process.execPath,[path.join(here,'extract.mjs'),source,raw]);
run(process.execPath,[path.join(here,'organize.mjs'),source,raw,native]);
run(path.resolve(lune),['run',path.join(here,'pack-strikes.luau'),here,native,output,...(base?[base]:[])]);

