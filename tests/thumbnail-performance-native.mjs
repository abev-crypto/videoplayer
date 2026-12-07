// Real COM DLL requests with the same warmed source regions and decoder binary.
// This is provider acceptance; actual Explorer/Shell display is a separate check.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {openSync,readSync,closeSync,statSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
const sources=JSON.parse(process.env.FRAME_SCRUB_SOURCES||'[]');
assert.ok(Array.isArray(sources)&&sources.length&&sources.every(path=>typeof path==='string'&&path.trim()),'Set FRAME_SCRUB_SOURCES to a JSON array of local video paths.');
const root=resolve('.'),output=join(root,'output','thumbnail-performance-'+Date.now());
mkdirSync(output,{recursive:true});
const verifier=join(root,'windows-thumbnail/target/release/verify.exe');
const engine=join(root,'src-tauri/target/release/tools/ffmpeg.exe');
const candidate=join(root,'windows-thumbnail/target/release/frame_thumbnail_provider.dll');
const baseline=process.env.FRAME_THUMBNAIL_BASELINE_DLL;
const size=Number(process.env.FRAME_VERIFY_SIZE||480),report={size,scope:'Direct file COM; OS source data warmed equally; not actual Explorer display acceptance',sources:[]};
function warm(path){
 const length=statSync(path).size,handle=openSync(path,'r'),buffer=Buffer.alloc(1024*1024);
 try{for(const[start,end]of[[0,Math.min(length,256*1024*1024)],[Math.max(0,length-16*1024*1024),length]]){
  for(let position=start;position<end;){const count=readSync(handle,buffer,0,Math.min(buffer.length,end-position),position);if(!count)break;position+=count;}
 }}finally{closeSync(handle);}
}
try{for(let index=0;index<sources.length;index++){
 const source=sources[index],before=statSync(source),item={source,runs:[]};report.sources.push(item);
 for(const[name,dll]of [['baseline',baseline],['candidate',candidate]]){
  if(!dll)continue;warm(source);const folder=join(output,`${index}-${name}`);mkdirSync(folder);
  const log=execFileSync(verifier,[dll,engine,source],{encoding:'utf8',windowsHide:true,env:{...process.env,FRAME_FFMPEG_PATH:engine,
   FRAME_VERIFY_OUTPUT_DIR:folder,FRAME_VERIFY_DIRECT_ONLY:'1',FRAME_VERIFY_FILE_ONLY:'1',FRAME_VERIFY_SIZE:String(size)}});
  writeFileSync(join(folder,'verification.log'),log);
  const firstMs=Number(log.match(/INFO file thumbnail completed in(\d+)ms/)?.[1]);
  const cachedMs=Number(log.match(/INFO file repeat thumbnail completed in(\d+)ms/)?.[1]);
  assert.ok(Number.isFinite(firstMs)&&Number.isFinite(cachedMs));item.runs.push({name,dll,firstMs,cachedMs});
  console.log(JSON.stringify({source,name,firstMs,cachedMs}));
 }
 assert.equal(statSync(source).size,before.size);assert.equal(statSync(source).mtimeMs,before.mtimeMs);
}}finally{writeFileSync(join(output,'result.json'),JSON.stringify(report,null,2));console.log('Thumbnail performance evidence: '+output);}
