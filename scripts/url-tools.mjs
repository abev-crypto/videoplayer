import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url)),directory=join(root,'url-tools');
export const urlToolsManifest=JSON.parse(readFileSync(join(directory,'manifest.json'),'utf8'));
const hash=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
export async function prepareUrlTools(profile='release'){
  const runtime=join(directory,'runtime'),cache=join(directory,'cache');mkdirSync(runtime,{recursive:true});mkdirSync(cache,{recursive:true});
  for(const item of urlToolsManifest.downloads){
    const path=join(item.name.endsWith('.zip')?cache:runtime,item.name);
    if(!existsSync(path)||hash(path)!==item.sha256){const r=await fetch(item.url);if(!r.ok)throw Error(`URL helper download failed: ${r.status}`);const b=Buffer.from(await r.arrayBuffer());if(createHash('sha256').update(b).digest('hex')!==item.sha256)throw Error('URL helper digest mismatch');writeFileSync(path,b);}
  }
  if(!existsSync(join(runtime,'deno.exe'))||hash(join(runtime,'deno.exe'))!==urlToolsManifest.files['deno.exe'])execFileSync('tar.exe',['-xf',join(cache,'deno.zip'),'-C',runtime,'deno.exe'],{windowsHide:true});
  const target=join(root,'src-tauri/target',profile,'url-tools');mkdirSync(target,{recursive:true});
  for(const [name,digest]of Object.entries(urlToolsManifest.files)){const path=join(runtime,name);if(hash(path)!==digest)throw Error(`Invalid URL helper: ${name}`);const destination=join(target,name);if(!existsSync(destination)||hash(destination)!==digest)copyFileSync(path,destination);}
  for(const name of ['NOTICE.txt','manifest.json'])copyFileSync(join(directory,name),join(target,name));
  copyFileSync(join(directory,'NOTICE.txt'),join(runtime,'NOTICE.txt'));copyFileSync(join(directory,'manifest.json'),join(runtime,'manifest.json'));
}
