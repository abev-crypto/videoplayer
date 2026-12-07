import {createServer} from 'node:http';
import {open, stat, mkdir} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';

// Serve one original without transcoding. Limit the same physical byte range
// in both trials, independently of Windows file caching.
const path=process.argv[2];
if(!path) throw Error('Pass the path of a 4K ProRes MOV lasting at least ten seconds.');
const {size}=await stat(path);
const MiB=1024*1024;
const server=createServer(async (req,res)=>{
  if(req.url!='/clip.mov'){res.writeHead(404).end();return;}
  const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  const start=range?Number(range[1]):0, end=range?.[2]?Math.min(size-1,Number(range[2])):size-1;
  if(start>end){res.writeHead(416,{'Content-Range':'bytes */'+size}).end();return;}
  res.writeHead(range?206:200,{'Content-Type':'video/quicktime','Accept-Ranges':'bytes','Content-Length':end-start+1,
    ...(range?{'Content-Range':`bytes ${start}-${end}/${size}`}:{})});
  if(req.method==='HEAD'){res.end();return;}
  const file=await open(path);
  try{
    for(let at=start;at<=end&&!res.destroyed;){
      const count=Math.min(MiB,end-at+1), data=Buffer.allocUnsafe(count);
      const {bytesRead}=await file.read(data,0,count,at);
      if(!bytesRead)break;
      if(at>=80*MiB && at<600*MiB)await wait(16);
      if(res.destroyed)break;
      if(!res.write(data.subarray(0,bytesRead)))await new Promise(done=>{
        const finish=()=>{res.off('drain',finish);res.off('close',finish);done();};
        res.once('drain',finish);res.once('close',finish);
      });
      at+=bytesRead;
    }
    res.end();
  }catch(error){res.destroy(error);}finally{await file.close();}
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const dir=resolve('output','prores-underrun-'+Date.now());await mkdir(dir,{recursive:true});
try{
 const child=spawn(process.execPath,['scripts/cargo.mjs','test','--lib','prores_input_underrun_comparison','--','--ignored','--nocapture'],{
   stdio:'inherit',env:{...process.env,FRAME_UNDERRUN_URL:'http://127.0.0.1:'+server.address().port+'/clip.mov',FRAME_UNDERRUN_REPORT:join(dir,'result.json')}});
 const [code]=await once(child,'exit');process.exitCode=code??1;
 console.log(dir);
}finally{server.closeAllConnections();server.close();}
