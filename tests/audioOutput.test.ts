import { test } from "node:test";
import assert from "node:assert/strict";
import { AudioOutputOwner } from "../src/hooks/audioOutput.ts";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function element(paused = true) { return { volume: 1, muted: false, paused } as HTMLVideoElement; }
function context() {
  const source = { connected: false, disconnects: 0, connect() { this.connected = true; }, disconnect() { this.connected = false; this.disconnects++; } };
  const gain = { ...source, level: 0, gain: { setTargetAtTime(value: number) { gain.level = value; } } };
  const value = {
    state: "suspended", currentTime: 0, destination: {}, sources: 0, closes: 0, resumes: 0, suspends: 0,
    createMediaElementSource() { this.sources++; return source; }, createGain() { return gain; },
    async resume() { this.resumes++; this.state = "running"; },
    async suspend() { this.suspends++; this.state = "suspended"; },
    async close() { this.closes++; this.state = "closed"; },
  };
  return { value, source, gain, context: value as unknown as AudioContext };
}

test("ordinary audio creates no context; same video element reuses exactly one boosted graph", async () => {
  const contexts: ReturnType<typeof context>[] = [], errors: unknown[] = [];
  const owner = new AudioOutputOwner(() => { const next = context(); contexts.push(next); return next.context; }, reason => errors.push(reason));
  const video = element(false);
  owner.apply(video, 0.6, false); assert.equal(video.volume, 0.6); assert.equal(contexts.length, 0);
  owner.apply(video, 2, false); await settle();
  assert.equal(video.volume, 1); assert.equal(contexts[0].gain.level, 2); assert.equal(contexts[0].value.state, "running");
  owner.apply(video, 1.4, false); owner.apply(video, 1, false); await settle();
  assert.equal(contexts.length, 1); assert.equal(contexts[0].value.sources, 1); assert.equal(contexts[0].gain.level, 1);
  owner.release(); assert.deepEqual(errors, []);
});

test("different or absent video disconnects both nodes and closes the old context", async () => {
  const contexts: ReturnType<typeof context>[] = [];
  const owner = new AudioOutputOwner(() => { const next = context(); contexts.push(next); return next.context; }, assert.fail);
  const first = element(false), second = element(false);
  owner.apply(first, 1.6, false); await settle();
  owner.apply(second, 1.6, false); await settle();
  assert.equal(contexts[0].source.connected, false); assert.equal(contexts[0].gain.connected, false);
  assert.equal(contexts[0].value.closes, 1); assert.equal(contexts[1].value.state, "running");
  owner.apply(null, 1.6, false); await settle();
  assert.equal(contexts[1].value.state, "closed"); assert.equal(contexts[1].value.closes, 1);
  assert.equal(contexts[1].source.disconnects, 1); assert.equal(contexts[1].gain.disconnects, 1);
  owner.release(); assert.equal(contexts[1].value.closes, 1);
});

test("paused, silent and muted output suspends work and playback/unmute resumes it", async () => {
  const output = context(); const video = element();
  const owner = new AudioOutputOwner(() => output.context, assert.fail);
  owner.apply(video, 2, false); await settle(); assert.equal(output.value.state, "suspended");
  Object.assign(video, { paused: false }); owner.syncActivity(); await settle(); assert.equal(output.value.state, "running");
  owner.apply(video, 2, true); await settle(); assert.equal(output.value.state, "suspended");
  owner.apply(video, 2, false); await settle(); assert.equal(output.value.state, "running");
  owner.apply(video, 0, false); await settle(); assert.equal(output.value.state, "suspended");
  owner.apply(video, 1, false); await settle(); assert.equal(output.value.state, "running");
  Object.assign(video, { paused: true }); owner.syncActivity(); await settle(); assert.equal(output.value.state, "suspended");
  owner.release();
});

test("StrictMode immediate cleanup/reclaim preserves the one allowed source, final unmount closes it", async () => {
  const output = context();
  const owner = new AudioOutputOwner(() => output.context, assert.fail);
  const video = element(); owner.apply(video, 2, false);
  const cleanup = owner.retain(); cleanup();
  owner.apply(video, 2, false); const finalCleanup = owner.retain();
  await settle(); assert.equal(output.value.closes, 0); assert.equal(output.value.sources, 1);
  finalCleanup(); await settle(); assert.equal(output.value.closes, 1);
});

test("play arriving during a pending suspend converges to running without polling", async () => {
  const output = context(); output.value.state = "running";
  let suspended!: () => void;
  output.value.suspend = () => new Promise<void>(resolve => { suspended = () => { output.value.state = "suspended"; resolve(); }; });
  const video = element(); const owner = new AudioOutputOwner(() => output.context, assert.fail);
  owner.apply(video, 2, false);
  Object.assign(video, { paused: false }); owner.syncActivity();
  suspended(); await settle(); assert.equal(output.value.state, "running"); assert.equal(output.value.resumes, 1);
  owner.release();
});
