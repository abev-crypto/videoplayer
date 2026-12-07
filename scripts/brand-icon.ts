import {chromium} from 'playwright';
import {writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {brandSvg} from '../src/domain/brandGeometry.ts';

const root=fileURLToPath(new URL('../',import.meta.url));
writeFileSync(root+'public/favicon.svg',brandSvg+'\n');
mkdirSync(root+'output/design/brand',{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
 const frames:Array<{size:number;png:Buffer}>=[];
 for(const size of [16,24,32,48,64,128,256]) {
  const page=await browser.newPage({viewport:{width:size,height:size},deviceScaleFactor:1});
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{width:100vw;height:100vh;display:block}</style>${brandSvg}`);
  const png=await page.screenshot({omitBackground:true});frames.push({size,png});
  writeFileSync(root+`output/design/brand/icon-${size}.png`,png);await page.close();
 }
 const header=Buffer.alloc(6+16*frames.length);header.writeUInt16LE(1,2);header.writeUInt16LE(frames.length,4);
 let offset=header.length;
 frames.forEach(({size,png},i)=>{const entry=6+i*16;header[entry]=header[entry+1]=size===256?0:size;header.writeUInt16LE(1,entry+4);header.writeUInt16LE(32,entry+6);header.writeUInt32LE(png.length,entry+8);header.writeUInt32LE(offset,entry+12);offset+=png.length;});
 writeFileSync(root+'src-tauri/icons/icon.ico',Buffer.concat([header,...frames.map(f=>f.png)]));
} finally {await browser.close();}
