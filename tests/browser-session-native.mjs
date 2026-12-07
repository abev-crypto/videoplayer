import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright';
const root=resolve('.'),folder=join(root,'output/playwright','browser-session-'+Date.now());mkdirSync(folder,{recursive:true});
assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true})),0,'Close Videotape before native browser-session acceptance.');
const fixture=join(folder,'fixture.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i','testsrc2=s=320x180:r=30:d=5','-c:v','libx264','-preset','ultrafast','-movflags','+faststart',fixture],{windowsHide:true});
// Synthetic, isolated Firefox profile. No real browser or account is accessed.
const profile=join(folder,'synthetic-profile');mkdirSync(profile);const db=new DatabaseSync(join(profile,'cookies.sqlite'));
db.exec('CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT, name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, isSecure INTEGER)');
db.prepare('INSERT INTO moz_cookies VALUES (1,?,?,?,?,?,?,?)').run('','videotape_test','fixture_only','127.0.0.1','/',Math.floor(Date.now()/1000)+3600,0);db.close();
const bytes=readFileSync(fixture),requests=[];
const server=createServer((req,res)=>{const authorized=req.headers.cookie?.includes('videotape_test=fixture_only')??false;requests.push({authorized,method:req.method});if(!authorized){res.writeHead(403);res.end('Sign-in required');return;}const range=/bytes=(\d+)-(\d*)/.exec(req.headers.range||''),start=range?Number(range[1]):0,end=range?.[2]?Math.min(bytes.length-1,Number(range[2])):bytes.length-1;res.writeHead(range?206:200,{'Content-Type':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes',...(range?{'Content-Range':`bytes ${start}-${end}/${bytes.length}`}:{})});res.end(req.method==='HEAD'?undefined:bytes.subarray(start,end+1));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}/private.mp4`;
const data=join(process.env.APPDATA,'local.frame.reviewplayer'),backups=['window-settings.json','recent-files.json','browser-session.json'].map(name=>{const path=join(data,name);return{path,bytes:existsSync(path)?readFileSync(path):null};});
let child,browser,page,failure;const report={checks:[],requests,syntheticProfileOnly:true},wait=ms=>new Promise(r=>setTimeout(r,ms));
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
try{
 child=spawn(join(root,'src-tauri/target/release/frame-review-player.exe'),[fixture],{windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9267'}});
 for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:9267/json/version')).ok)break;}catch{}await wait(100);}
 browser=await chromium.connectOverCDP('http://127.0.0.1:9267');page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(25000);await page.locator('.primary-slot .native-video-picture').waitFor();await invoke('patch_ui_preferences',{patch:{controlsStyle:'classic',barsVisibility:'always'}});
 const plus=await page.getByRole('button',{name:'Add video tab (Ctrl+T)',exact:true}).boundingBox();await page.evaluate(({url,x,y})=>{const data=new DataTransfer();data.setData('text/uri-list',url);const target=document.elementFromPoint(x,y);for(const type of ['dragover','drop'])target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,dataTransfer:data}));},{url,x:plus.x+plus.width/2,y:plus.y+plus.height/2});
 await page.getByRole('textbox',{name:'Error message',exact:true}).waitFor();assert.ok(requests.some(r=>!r.authorized));assert.equal(requests.some(r=>r.authorized),false);
 await page.getByRole('button',{name:'Retry with browser sign-in',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Retry with browser sign-in',exact:true});await dialog.getByRole('combobox',{name:'URL sign-in browser',exact:true}).selectOption('firefox');await dialog.getByRole('textbox',{name:'URL sign-in profile',exact:true}).fill(profile);await dialog.getByRole('button',{name:'Retry with browser sign-in',exact:true}).click();await dialog.waitFor({state:'detached'});
 await page.getByRole('tab',{name:'private',exact:true}).waitFor();await page.locator('.busy-indicator').waitFor({state:'detached'});assert.ok(requests.some(r=>r.authorized));assert.deepEqual(await invoke('get_browser_session'),{browser:'firefox',profile});
 report.checks.push('Actual anonymous HTTP 403 offers browser retry; the bundled extractor reads only the synthetic profile, authenticates and opens a native video tab');
 const text=readFileSync(join(data,'browser-session.json'),'utf8');assert.ok(!text.includes('fixture_only'));assert.ok(!text.includes('videotape_test'));report.checks.push('Only browser/profile choice persists; synthetic cookie values never enter ordinary settings');
 const after=requests.length;await assert.rejects(invoke('open_path',{path:url+'?new-anonymous',operationId:'cookie-test-anonymous'}));assert.ok(requests.slice(after).every(r=>!r.authorized));report.checks.push('Subsequent ordinary opens stay anonymous even after remembering the browser choice');
 await page.screenshot({path:join(folder,'authenticated.png')});
}catch(error){failure=error;report.error=String(error);if(page&&!page.isClosed())report.message=await page.locator('.notification-text').inputValue().catch(()=>null);}
finally{if(page&&!page.isClosed()){try{await invoke('native_shutdown');await invoke('plugin:window|destroy',{label:'main'});}catch{}}await browser?.close().catch(()=>{});if(child&&child.exitCode===null)await new Promise(r=>{child.once('exit',r);setTimeout(r,5000);});for(const b of backups){if(b.bytes)writeFileSync(b.path,b.bytes);else if(existsSync(b.path))unlinkSync(b.path);}server.closeAllConnections();await new Promise(r=>server.close(r));writeFileSync(join(folder,'result.json'),JSON.stringify(report,null,2));console.log('Browser-session evidence: '+folder);for(const check of report.checks)console.log('PASS '+check);}
if(failure)throw failure;
