import test from 'node:test';
import assert from 'node:assert/strict';
import {videoInformation} from '../src/domain/videoInfo.ts';
import {thumbnailPalette,thumbnailPaletteKey} from '../src/domain/thumbnailPalette.ts';
import {followView,restingViewVelocity} from '../src/domain/viewPresentation.ts';
import type {MediaInfo} from '../src/shared/contracts.ts';
const media={id:'A',path:'C:/A.mov',name:'A.mov',size:100,width:1920,height:1080,duration:10,fps:30,codec:'prores',canProbe:false} as MediaInfo;
test('file facts keep recorded dates separate and never report the fallback transport FPS',()=>{
  const unknown=videoInformation(media,['created','recorded','fps']);assert.ok(unknown.every(row=>row.value==='Unavailable'));
  const facts={...media,fileDetails:{createdAt:1700000000000,recordedAt:'2020-01-02T03:04:05Z',frameRate:30000/1001}};
  const rows=videoInformation(facts,['recorded','fps','resolution']);assert.equal(rows[0].value,'2020-01-02T03:04:05Z');assert.equal(rows[1].value,'29.97');assert.equal(rows[2].value,'1920 × 1080');
  assert.equal(videoInformation({...media,sequence:{fps:24} as MediaInfo['sequence']},['fps'])[0].value,'24');
});
test('thumbnail color ignores transparent pixels, retains dark legible tab backgrounds, and keys changed source files separately',()=>{
  assert.deepEqual(thumbnailPalette([255,0,0,255,0,255,0,0]),thumbnailPalette([255,0,0,255]));assert.equal(thumbnailPalette([255,255,255,0]),null);
  const white=thumbnailPalette([255,255,255,255])!;assert.equal(white.active,'#525252');
  assert.equal(thumbnailPaletteKey(media),thumbnailPaletteKey({...media,id:'reopened',path:'c:\\a.mov'}));assert.notEqual(thumbnailPaletteKey(media),thumbnailPaletteKey({...media,fileDetails:{modifiedAt:1}}));
});
test('wheel pursuit starts behind intent, carries velocity across retargets and settles without overshoot',()=>{
  let view={zoom:1,focus:{x:.5,y:.5}},velocity=restingViewVelocity();
  let target={zoom:2,focus:{x:.6,y:.4}};
  const first=followView(view,velocity,target,0);assert.equal(first.view.zoom,1);assert.equal(first.settled,false);
  for(let i=0;i<5;i++){const next=followView(view,velocity,target,1/60);view=next.view;velocity=next.velocity;}
  assert.ok(view.zoom>1&&view.zoom<1.5);assert.ok(velocity.zoom>0);
  target={zoom:4,focus:{x:.7,y:.3}};const retarget=followView(view,velocity,target,1/60);assert.ok(retarget.view.zoom>view.zoom&&retarget.view.zoom<4);assert.ok(retarget.velocity.zoom>0);
  view=retarget.view;velocity=retarget.velocity;
  for(let i=0;i<120;i++){const next=followView(view,velocity,target,1/60);assert.ok(next.view.zoom>=view.zoom&&next.view.zoom<=4);view=next.view;velocity=next.velocity;}
  assert.deepEqual(view,target);assert.deepEqual(velocity,restingViewVelocity());
  const reversed=followView({zoom:3,focus:{x:.5,y:.5}},{zoom:2,x:0,y:0},{zoom:1,focus:{x:.5,y:.5}},1/60);assert.ok(reversed.view.zoom<3&&reversed.view.zoom>1);
});

test('pursuit timing is independent of display refresh and never mutates source intent',()=>{const target={zoom:4,focus:{x:.7,y:.3}},copy=structuredClone(target);const run=(rate:number)=>{let view={zoom:1,focus:{x:.5,y:.5}},velocity=restingViewVelocity();for(let i=0;i<rate*.5;i++){const next=followView(view,velocity,target,1/rate);view=next.view;velocity=next.velocity;}return view;};assert.ok(Math.abs(run(60).zoom-run(120).zoom)<1e-10);assert.deepEqual(target,copy);});
