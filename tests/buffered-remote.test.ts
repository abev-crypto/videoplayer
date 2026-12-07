import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bufferedIntervals,decodedIntervals} from '../src/domain/buffered.ts';
import {droppedUrls} from '../src/domain/remoteDrop.ts';
import {pathIdentity} from '../src/domain/tabs.ts';
test('buffer ranges use actual intervals, merge overlaps and project B offset into a clipped IO axis',()=>{
  const input=[{start:4,end:8},{start:7,end:10},{start:12,end:14},{start:NaN,end:100}];
  assert.deepEqual(bufferedIntervals(input,3,10,2),[{start:3,end:8}]);
  assert.deepEqual(bufferedIntervals([],0,100),[]);
  assert.deepEqual(decodedIntervals([3,2,8],2),[{start:1,end:2},{start:4,end:4.5}]);
  assert.equal(input[0].start,4);
});
test('browser link drags parse URI lists, ignore comments and retain URL path case',()=>{
  assert.deepEqual(droppedUrls('# source\r\nhttps://example.com/Case.MOV?Token=A\r\nhttps://example.com/Case.MOV?Token=A','ignored'),['https://example.com/Case.MOV?Token=A']);
  assert.deepEqual(droppedUrls('','https://youtu.be/id'),['https://youtu.be/id']);
  for(const text of ['javascript:alert(1)','file:///C:/x.mov','plain text'])assert.deepEqual(droppedUrls('',text),[]);
  assert.notEqual(pathIdentity('https://example.com/A.mov'),pathIdentity('https://example.com/a.mov'));
});
