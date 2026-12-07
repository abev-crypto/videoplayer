import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeAnnotations,
  normalizeAnnotation,
  adjacentAnnotation, appendStrokePoint, MAX_STROKE_POINTS,
  annotationPlaybackTime,
} from "../src/domain/annotations.ts";
import { emptyReview, normalizeReview } from "../src/domain/review.ts";

const annotation = {
  id: "note",
  time: 2,
  duration: 3,
  x: 0.25,
  y: 0.5,
  text: "この部分を確認",
  color: "#D5F680",
  fontSize: 0.035,
};

test("annotations appear only within their half-open time interval", () => {
  const note = normalizeAnnotation(annotation, 10);
  assert.deepEqual(activeAnnotations([note], 1.999), []);
  assert.deepEqual(activeAnnotations([note], 2), [note]);
  assert.deepEqual(activeAnnotations([note], 4.999), [note]);
  assert.deepEqual(activeAnnotations([note], 5), []);
  assert.deepEqual(activeAnnotations([note], NaN), []);
  const finalFrameNote = normalizeAnnotation({ ...annotation, time: 10 }, 10);
  assert.deepEqual(activeAnnotations([finalFrameNote], 10, 10), [
    finalFrameNote,
  ]);
});

test("annotation import bounds positions, size, and duration to its media", () => {
  const note = normalizeAnnotation(
    { ...annotation, x: -1, y: 2, fontSize: 1, duration: 20 },
    10,
  );
  assert.deepEqual(note, {
    ...annotation,
    color: "#d5f680",
    x: 0,
    y: 1,
    fontSize: 0.25,
    duration: 8,
  });
  for (const patch of [
    { text: "" },
    { color: "red;background:url(x)" },
    { x: NaN },
    { duration: 0 },
    { fontSize: Infinity },
  ]) {
    assert.throws(() => normalizeAnnotation({ ...annotation, ...patch }, 10));
  }
});

test("legacy chapters migrate to ordinary markers without losing content or time", () => {
  const old = {
    version: 1,
    markers: [],
    loop: { start: null, end: null, enabled: false },
  };
  assert.deepEqual(normalizeReview(old, 10), { ...old, annotations: [] });
  const marker = {
    id: "chapter",
    time: 1,
    text: "第1章",
    color: "blue",
    resolved: false,
    kind: "chapter",
  };
  const review = normalizeReview(
    { ...emptyReview(), markers: [marker], annotations: [annotation] },
    10,
  );
  assert.equal(review.markers[0].kind, "marker");
  assert.equal(review.markers[0].text, marker.text);
  assert.equal(review.markers[0].time, marker.time);
  assert.equal(review.annotations?.[0].text, "この部分を確認");
  assert.throws(() =>
    normalizeReview(
      { ...emptyReview(), markers: [{ ...marker, kind: "unsupported" }] },
      10,
    ),
  );
  assert.throws(() =>
    normalizeReview(
      { ...emptyReview(), annotations: [annotation, annotation] },
      10,
    ),
  );
});

const pen = { ...annotation, id:"stroke", kind:"pen", text:"", strokeWidth:.005, points:[{x:.1,y:.2},{x:.9,y:.8}] };
test("pen geometry rejects malformed or excessive payloads and snapshots normalized points",()=>{
  const value=normalizeAnnotation(pen,10);assert.equal(value.kind,"pen");assert.notEqual(value.points,pen.points);
  for(const patch of [{points:[]},{points:Array.from({length:2049},()=>({x:0,y:0}))},{points:[{x:Infinity,y:0}]},{points:[{x:-.1,y:0}]},{strokeWidth:0},{strokeWidth:.5}])assert.throws(()=>normalizeAnnotation({...pen,...patch},10));
  assert.throws(()=>normalizeReview({...emptyReview(),annotations:Array.from({length:32},(_,index)=>({...pen,id:String(index),points:Array.from({length:2048},()=>({x:0,y:0}))}))},10));
});
test("annotation navigation is strict, skips duplicate starts, and stays independent of markers",()=>{
  const values=[normalizeAnnotation(pen,10),normalizeAnnotation({...annotation,id:"text",time:5},10),normalizeAnnotation({...pen,id:"other",time:5},10)];
  assert.equal(adjacentAnnotation(values,2,1)?.id,"text");assert.equal(adjacentAnnotation(values,5,-1)?.id,"stroke");assert.equal(adjacentAnnotation(values,5,1),null);
});
test("annotation navigation includes IO overlaps at their visible start and excludes touching endpoints",()=>{
  const range={start:3,end:6};
  assert.equal(annotationPlaybackTime(annotation,range),3);
  assert.equal(annotationPlaybackTime({...annotation,time:4},range),4);
  assert.equal(annotationPlaybackTime({...annotation,time:6},range),null);
  assert.equal(annotationPlaybackTime({...annotation,time:1,duration:2},range),null);
  assert.equal(adjacentAnnotation([annotation],5,-1,range)?.time,3);
  assert.equal(annotation.time,2,"projection preserves authored start");
});
test("long pointer sampling stays bounded and preserves first/latest endpoints",()=>{
  let points=[];for(let index=0;index<8000;index++)points=appendStrokePoint(points,{x:index/7999,y:(index%100)/100},8000,8000);
  assert.ok(points.length<=MAX_STROKE_POINTS);assert.equal(points[0].x,0);assert.equal(points.at(-1).x,1);
});
test("known source FPS normalizes a legacy IO span to the same one-frame canonical range",()=>{
  const review=normalizeReview({...emptyReview(),loop:{start:2,end:2.001,enabled:false,mode:"range"}},10,24);
  assert.ok(Math.abs(review.loop.end-review.loop.start-1/24)<1e-10);assert.equal(review.loop.enabled,false);assert.equal(review.loop.mode,"range");
});
