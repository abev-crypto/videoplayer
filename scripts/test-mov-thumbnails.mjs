import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareRustEnvironment} from './rust-env.mjs';

// Direct COM plus actual Shell-provided streams. This script never creates or
// changes Shell registration, defaults, isolation settings, or Windows caches.
const root=fileURLToPath(new URL('..',import.meta.url));
const output=join(root,'output','mov-thumbnails-'+Date.now());mkdirSync(output,{recursive:true});
const engine=process.env.FRAME_FFMPEG_PATH||join(root,'src-tauri/target/release/tools/ffmpeg.exe');
const dll=join(root,'windows-thumbnail/target/release/frame_thumbnail_provider.dll');
function run(command,args,options={}){
 const result=spawnSync(command,args,{cwd:root,windowsHide:true,encoding:'utf8',...options});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error(`${command} failed (${result.status}):\n${result.stdout}\n${result.stderr}`);
 return result;
}
if(!process.argv.includes('--no-build')){
 run('cargo',['test','--manifest-path','windows-thumbnail/Cargo.toml','--lib'],{env:prepareRustEnvironment()});
 run('cargo',['build','--manifest-path','windows-thumbnail/Cargo.toml','--release','--lib','--bin','verify'],{env:prepareRustEnvironment()});
}
const mp4=join(output,'H264-日本語.mp4'),mov=join(output,'ProRes-日本語.mov'),rotated=join(output,'Rotated-日本語.mov'),sar=join(output,'Anamorphic-日本語.mp4'),fragmented=join(output,'Fragmented-日本語.mp4'),avi=join(output,'FFV1-日本語.avi');
const common=['-hide_banner','-loglevel','error','-nostdin','-y'];
run(engine,[...common,'-f','lavfi','-i','testsrc2=s=320x180:r=30:d=1','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',mp4]);
run(engine,[...common,'-f','lavfi','-i','testsrc2=s=640x360:r=30:d=1','-c:v','prores_ks','-profile:v','4','-pix_fmt','yuva444p10le',mov]);
run(engine,[...common,'-display_rotation:v:0','90','-i',mp4,'-c','copy',rotated]);
run(engine,[...common,'-f','lavfi','-i','testsrc2=s=320x180:r=30:d=1','-vf','setsar=4/3','-c:v','libx264','-preset','ultrafast',sar]);
run(engine,[...common,'-i',mp4,'-c','copy','-movflags','frag_keyframe+empty_moov',fragmented]);
run(engine,[...common,'-i',mp4,'-c:v','ffv1',avi]);
const files=[mp4,mov,rotated,sar,fragmented,avi,...process.env.FRAME_MOV_SOURCE?[process.env.FRAME_MOV_SOURCE]:[]];
const before=files.map(path=>{const stat=statSync(path);return{path,bytes:stat.size,modifiedMs:stat.mtimeMs};});
// The verifier treats presence of an optional mode flag as enabled.
// Supply only the direct-only flag, so all four initializer modes are exercised.
const verifyEnvironment={...process.env,FRAME_FFMPEG_PATH:engine,FRAME_VERIFY_OUTPUT_DIR:output,FRAME_VERIFY_DIRECT_ONLY:'1',FRAME_VERIFY_SIZE:'397'};
for(const name of ['FRAME_VERIFY_FILE_ONLY','FRAME_VERIFY_STREAM_ONLY','FRAME_VERIFY_SOURCE_ONLY'])delete verifyEnvironment[name];
const result=run(join(root,'windows-thumbnail/target/release/verify.exe'),[dll,engine,...files],{env:verifyEnvironment});
writeFileSync(join(output,'verify.log'),result.stdout+result.stderr);process.stdout.write(result.stdout);
assert.match(result.stdout,/no Shell registration was created/);
for(const source of before){const after=statSync(source.path);assert.equal(after.size,source.bytes);assert.equal(after.mtimeMs,source.modifiedMs);}
const dimensions=(index,mode)=>{const bytes=readFileSync(join(output,`direct-${index}-${mode}.bmp`));return{width:bytes.readInt32LE(18),height:Math.abs(bytes.readInt32LE(22))};};
for(const mode of ['exclusive-stream','stream','shell-stream','file']){
 const portrait=dimensions(2,mode);assert.ok(portrait.height>portrait.width*1.7,JSON.stringify(portrait));
 const anamorphic=dimensions(3,mode);assert.ok(Math.abs(anamorphic.width/anamorphic.height-64/27)<.025,JSON.stringify(anamorphic));
}
writeFileSync(join(output,'result.json'),JSON.stringify({checks:files.length*4+2,initializerModes:['exclusive-stream','stream','shell-stream','file'],sources:before,sourceUnchanged:true,rotationAndSarPreserved:true,registrationChanged:false,windowsThumbnailCacheCleared:false,provider:dll},null,2));
console.log('PASS MOV/MP4 stream, rotation/SAR and source immutability proof: '+output);
