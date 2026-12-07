import { test } from "node:test";
import assert from "node:assert/strict";
import { SequenceTransportController } from "../src/hooks/sequenceTransport.ts";
import type { SequenceImage, SequenceScheduler } from "../src/hooks/sequenceTransport.ts";
import { emptyReview } from "../src/domain/review.ts";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
class Clock implements SequenceScheduler {
  time = 0;
  next = 0;
  callbacks = new Map<number, (time: number) => void>();
  now = () => this.time;
  request = (callback: (time: number) => void) => { this.callbacks.set(++this.next, callback); return this.next; };
  cancel = (id: number) => { this.callbacks.delete(id); };
  async tick(time: number) {
    this.time = time;
    const callbacks = [...this.callbacks.values()]; this.callbacks.clear();
    callbacks.forEach(callback => callback(time));
    await settle();
  }
}
function frame(index: number): SequenceImage {
  return { index, name: `frame${index}.png`, number: index + 1001, width: 2, height: 2,
    bitmap: { width: 2, height: 2, close() {} } as ImageBitmap };
}
function harness(loadFrame: (index: number, signal: AbortSignal) => Promise<SequenceImage> = async index => frame(index), initialTime = 0) {
  const clock = new Clock();
  const times: number[] = [], errors: unknown[] = [];
  const loop = emptyReview().loop;
  const transport = new SequenceTransportController({
    frameCount: 5, fps: 10, speed: 1, loop, initialTime, loadFrame,
    scheduler: clock, onChange() {}, onTime: time => times.push(time), onPlaying() {}, report: reason => errors.push(reason),
  });
  return { transport, clock, times, errors, loop };
}

test("buffering holds the displayed canonical frame and restarts cadence after decode", async () => {
  const pending = new Map<number, (value: SequenceImage) => void>();
  const { transport, clock, times, errors } = harness(index => new Promise(resolve => pending.set(index, resolve)));
  const initial = transport.initialize(); pending.get(0)!(frame(0)); await initial; await settle();
  assert.equal(clock.callbacks.size, 0, "paused image does not poll");
  await transport.play();
  await clock.tick(100);
  assert.equal(transport.snapshot.buffering, true);
  assert.equal(transport.getCurrentTime(), 0);
  assert.deepEqual(times, [0]);
  assert.equal(clock.callbacks.size, 0, "decoder wait does not poll");
  clock.time = 500;
  pending.get(1)!(frame(1)); pending.get(2)!(frame(2)); await settle();
  assert.equal(transport.getCurrentTime(), 0.1);
  await clock.tick(550);
  assert.equal(transport.getCurrentTime(), 0.1, "loading latency is not counted as unseen playback");
  await clock.tick(600);
  assert.equal(transport.getCurrentTime(), 0.2);
  transport.pause(); assert.equal(clock.callbacks.size, 0);
  transport.dispose(); assert.deepEqual(errors, []);
});

test("consecutive ordinals wrap forward/reverse within a half-open In/Out range", async () => {
  const { transport, clock, errors, loop } = harness(undefined, 0.3);
  await transport.initialize(); await settle();
  transport.update({ fps: 10, speed: 1, loop: { ...loop, start: 0.1, end: 0.4, mode: "range", enabled: true } });
  await transport.play(); await settle();
  await clock.tick(100);
  assert.equal(transport.snapshot.frame!.index, 1);
  await transport.setDirection("reverse"); await settle();
  await clock.tick(200);
  assert.equal(transport.snapshot.frame!.index, 3);
  assert.equal(transport.getCurrentTime(), 0.3);
  assert.equal(transport.snapshot.playing, true);
  transport.dispose(); assert.deepEqual(errors, []);
});

test("last frame holds before ended, reverse and exact steps use no native video clock", async () => {
  const { transport, clock, errors } = harness(undefined, 0.4);
  await transport.initialize(); await transport.play(); await settle();
  await clock.tick(100);
  assert.equal(transport.snapshot.ended, true);
  assert.equal(transport.snapshot.playing, false);
  assert.equal(transport.getCurrentTime(), 0.4);
  await transport.setDirection("reverse"); await transport.play(); await settle();
  await clock.tick(200);
  assert.equal(transport.snapshot.frame!.index, 3);
  await transport.step(-1);
  assert.equal(transport.snapshot.frame!.index, 2);
  assert.equal(transport.snapshot.playing, false);
  assert.equal(clock.callbacks.size, 0);
  transport.dispose(); assert.deepEqual(errors, []);
});

test("FPS edits preserve the displayed ordinal and 2x transport speed changes cadence", async () => {
  const { transport, clock, loop, errors } = harness(undefined, 0.2);
  await transport.initialize(); await settle();
  transport.update({ fps: 20, speed: 2, loop });
  assert.equal(transport.snapshot.frame!.index, 2);
  assert.equal(transport.snapshot.time, 0.1);
  assert.equal(transport.snapshot.duration, 0.25);
  await transport.play(); await clock.tick(25);
  assert.equal(transport.snapshot.frame!.index, 3);
  transport.dispose(); assert.deepEqual(errors, []);
});

test("rapid steps retain their requested ordinal and stale media decodes never publish", async () => {
  const pending = new Map<number, (value: SequenceImage) => void>();
  const { transport, times, errors } = harness(index => new Promise(resolve => pending.set(index, resolve)));
  const initial = transport.initialize(); pending.get(0)!(frame(0)); await initial; await settle();
  const first = transport.step(1), second = transport.step(1), third = transport.step(1);
  let closed = false;
  pending.get(1)!({ ...frame(1), bitmap: { width: 2, height: 2, close() { closed = true; } } as ImageBitmap });
  pending.get(2)!(frame(2)); await settle();
  pending.get(3)!(frame(3)); await Promise.all([first, second, third]);
  assert.equal(transport.snapshot.frame!.index, 3);
  assert.deepEqual(times, [0, 0.3]);
  assert.equal(closed, true);
  const seek = transport.seek(0.4);
  transport.dispose(); pending.get(4)!(frame(4)); await seek; await settle();
  assert.deepEqual(times, [0, 0.3]);
  assert.deepEqual(errors, []);
});

test("IO bounds constrain sequence seek, steps and both clocks while repetition is off", async () => {
  const { transport, clock, loop, errors } = harness(undefined, 0);
  await transport.initialize();
  transport.update({ fps: 10, speed: 1, loop: { ...loop, start: .1, end: .4, enabled: false, mode: "all" } });
  await settle(); assert.equal(transport.getCurrentTime(), .1);
  await transport.seek(20); assert.equal(transport.getCurrentTime(), .3);
  await transport.step(1); assert.equal(transport.getCurrentTime(), .3);
  await transport.play(); await clock.tick(100); assert.equal(transport.snapshot.playing, false);
  assert.equal(transport.getCurrentTime(), .3);
  await transport.seek(-10); assert.equal(transport.getCurrentTime(), .1);
  await transport.setDirection("reverse"); await transport.play(); await clock.tick(200);
  assert.equal(transport.getCurrentTime(), .1); assert.equal(transport.snapshot.playing, false);
  transport.update({ fps: 10, speed: 1, loop: { ...loop, start: .1, end: .4, enabled: true, mode: "all" } });
  await transport.seek(.1); await transport.play(); await clock.tick(300); assert.equal(transport.getCurrentTime(), .3);
  transport.dispose(); assert.deepEqual(errors, []);
});
