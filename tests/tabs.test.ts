import { test } from "node:test";
import assert from "node:assert/strict";
import { adjacentTab, insertTab, orderTabs, pathIdentity, tabReorderIndex, tabReorderOffsets } from "../src/domain/tabs.ts";
test("reordering preserves all documents exactly once when a drag races a newly opened tab", () => {
  const tabs = [{id:"a"},{id:"b"},{id:"c"},{id:"new"}];
  assert.deepEqual(orderTabs(tabs,["c","a","a","unknown","b"]).map(t=>t.id),["c","a","b","new"]);
  assert.deepEqual(tabs.map(t=>t.id),["a","b","c","new"]);
});
test("file insertion respects ends and moves an existing tab without duplication", () => {
  const tabs=[{id:"a"},{id:"b"},{id:"c"}];
  assert.deepEqual(insertTab(tabs,"c",0).map(t=>t.id),["c","a","b"]);
  assert.deepEqual(insertTab(tabs,"a",99).map(t=>t.id),["b","c","a"]);
  assert.equal(insertTab(tabs,"absent",1),tabs);
});
test("tab wheel selection is bounded and Windows paths match case and separators", () => {
  assert.equal(adjacentTab(["a","b"],"a",-1),null);
  assert.equal(adjacentTab(["a","b"],"a",1),"b");
  assert.equal(adjacentTab(["a","b"],"b",1),null);
  assert.equal(adjacentTab(["a","b"],"missing",1),null);
  assert.equal(pathIdentity("F:/日本語/Clip.MOV"),pathIdentity("f:\\日本語\\clip.mov"));
});
test("tab drag hit testing stays independent of animated neighbor positions", () => {
  const slots = [{id:'a',left:0,width:100},{id:'b',left:100,width:160},{id:'c',left:260,width:120}];
  for (const [center,index] of [[50,0],[181,1],[321,2],[50,0],[321,2],[179,0]]) {
    assert.equal(tabReorderIndex(slots,'a',center),index);
  }
  assert.deepEqual(slots.map(slot=>slot.left),[0,100,260]);
});
test("tab preview offsets preserve unequal widths, gaps and exactly the committed order", () => {
  const slots = [{id:'a',left:4,width:100},{id:'b',left:106,width:160},{id:'c',left:268,width:120}];
  const order = insertTab(slots,'a',2).map(slot=>slot.id), offsets = tabReorderOffsets(slots,order);
  assert.deepEqual(order,['b','c','a']);
  assert.deepEqual([...offsets],[['b',-102],['c',-102],['a',284]]);
  assert.deepEqual(tabReorderOffsets([],[]),new Map());
});
