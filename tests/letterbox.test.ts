import test from "node:test";
import assert from "node:assert/strict";
import {hasPictureMargins,letterboxCanvasSize} from "../src/domain/letterbox.ts";
test("letterbox surfaces appear only for empty fitted/panned picture regions",()=>{
  const view={x:20,y:40,width:800,height:600};
  assert.equal(hasPictureMargins(view,{x:20,y:115,width:800,height:450}),true);
  assert.equal(hasPictureMargins(view,{x:20,y:40,width:800,height:600}),false);
  assert.equal(hasPictureMargins(view,{x:-100,y:-100,width:1200,height:900}),false);
  assert.equal(hasPictureMargins(view,{x:21,y:-100,width:1200,height:900}),true);
});
test("fallback blur canvas stays within one 1024-edge surface",()=>{
  assert.deepEqual(letterboxCanvasSize(1280,720),{width:320,height:180});
  assert.deepEqual(letterboxCanvasSize(16384,16384),{width:1024,height:1024});
  assert.deepEqual(letterboxCanvasSize(0,0),{width:1,height:1});
});
