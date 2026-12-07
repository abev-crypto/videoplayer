import test from 'node:test';
import assert from 'node:assert/strict';
import {alreadyLoaded,mediaDropHit,mediaDropZones,mediaSourceIdentity} from '../src/domain/mediaDrop.ts';

const split=[{slot:'primary' as const,rect:{x:0,y:0,width:.5,height:1},label:'A'},
 {slot:'secondary' as const,rect:{x:.5,y:0,width:.5,height:1},label:'B'}];
test('drop regions keep a central add target and large independent replacement targets',()=>{
 const zones=mediaDropZones(split);
 assert.deepEqual(mediaDropHit(zones,{x:.5,y:.5})?.destination,{kind:'add'});
 assert.deepEqual(mediaDropHit(zones,{x:.1,y:.2})?.destination,{kind:'replace',slot:'primary'});
 assert.deepEqual(mediaDropHit(zones,{x:.9,y:.8})?.destination,{kind:'replace',slot:'secondary'});
 assert.equal(mediaDropHit(zones,{x:1.1,y:.3}),null);
 const full=mediaDropZones(split,false,false);
 assert.equal(mediaDropHit(full,{x:.5,y:.5})?.enabled,false);
 assert.equal(mediaDropHit(full,{x:.9,y:.8})?.enabled,true);
});
test('superimposed sources remain individually replaceable and an empty stage opens A',()=>{
 const zones=mediaDropZones(split.map(s=>({...s,rect:{x:0,y:0,width:1,height:1}})),true);
 assert.deepEqual(mediaDropHit(zones,{x:.1,y:.2})?.destination,{kind:'replace',slot:'primary'});
 assert.deepEqual(mediaDropHit(zones,{x:.9,y:.2})?.destination,{kind:'replace',slot:'secondary'});
 assert.deepEqual(mediaDropHit(mediaDropZones([]),{x:.5,y:.5})?.destination,{kind:'replace',slot:'primary'});
});
test('duplicate exclusion shares file and provider identity across all drop sources',()=>{
 assert.ok(alreadyLoaded('C:/Clips/A.MOV',['c:\\clips\\a.mov']));
 assert.ok(alreadyLoaded('https://youtu.be/ABc123?t=9',['https://www.youtube.com/watch?v=ABc123&list=LIST']));
 assert.ok(alreadyLoaded('https://www.dropbox.com/scl/fi/id/a.mov?dl=1&rlkey=AbC',['https://www.dropbox.com/scl/fi/id/a.mov?rlkey=AbC&dl=0&e=3']));
 assert.notEqual(mediaSourceIdentity('https://example.test/A.mp4'),mediaSourceIdentity('https://example.test/a.mp4'));
 assert.equal(alreadyLoaded('C:/clips/B.mov',['C:/clips/A.mov']),false);
});
