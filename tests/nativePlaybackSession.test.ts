import assert from "node:assert/strict";
import test from "node:test";
import { NativePlaybackSession } from "../src/hooks/nativePlaybackSession.ts";
import type { NativeControl, NativeLoad, NativePlaybackAPI, NativePlaybackState } from "../src/shared/nativePlayback.ts";

function fixture() {
  const loads: NativeLoad[] = [], controls: NativeControl[] = [], releases: number[] = [];
  const listeners = new Set<(state: NativePlaybackState) => void>();
  const api: NativePlaybackAPI = {
    capabilities: async () => ({ available: true }),
    load: async request => { loads.push(request); },
    control: async request => { controls.push(request); },
    release: async (_slot, id) => { releases.push(id); },
    scene: async () => {}, subscribeScene: async () => () => {},
    subscribe: async callback => { listeners.add(callback); return () => { listeners.delete(callback); }; },
  };
  const emit = (request: NativeLoad, changes: Partial<NativePlaybackState> = {}) => {
    const state: NativePlaybackState = {
      slot: request.slot, mediaId: request.mediaId, requestId: request.requestId,
      time: 0, duration: 10, fps: 30, playing: false, buffering: false,
      ended: false, ready: true, revision: 1, ...changes,
    };
    for (const listener of listeners) listener(state);
  };
  return { api, loads, controls, releases, listeners, emit };
}
const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test("native seek waits for its actual presentation acknowledgement", async () => {
  const f = fixture();
  const changes: NativePlaybackState[] = [];
  const session = new NativePlaybackSession(f.api, "primary", state => changes.push(state));
  const load = session.load({ mediaId: "A", time: 0, paused: true, muted: false });
  await settle();
  f.emit(f.loads[0]); await load;
  let completed = false;
  const seek = session.command({ action: "seek", value: 2 }, true).then(() => { completed = true; });
  await settle();
  const ackId = f.controls[0].commandId;
  f.emit(f.loads[0], { time: 2, revision: 1, ackId });
  await settle(); assert.equal(completed, false, "queue acknowledgement is not a new picture");
  f.emit(f.loads[0], { time: 2, revision: 2, ackId: ackId - 1 });
  await settle(); assert.equal(completed, false, "an older command cannot finish this seek");
  f.emit(f.loads[0], { time: 2, revision: 2, ackId }); await seek;
  assert.equal(session.snapshot?.time, 2);
  f.emit(f.loads[0], { time: 0, revision: 1 });
  assert.equal(session.snapshot?.time, 2, "late native state cannot move the clock backwards");
  await session.dispose(); assert.equal(f.listeners.size, 0);
});

test("source replacement cancels old waits and rejects stale source events", async () => {
  const f = fixture();
  let id = 10;
  const session = new NativePlaybackSession(f.api, "secondary", () => {}, () => ++id);
  const old = session.load({ mediaId: "A", time: 0, paused: true, muted: true });
  const cancelled = assert.rejects(old, { name: "AbortError" });
  await settle();
  const latest = session.load({ mediaId: "B", time: 1, paused: true, muted: true });
  await settle(); await cancelled;
  f.emit(f.loads[0]); assert.equal(session.snapshot, null);
  f.emit(f.loads[1], { time: 1 }); await latest;
  assert.equal(session.snapshot?.mediaId, "B");
  await session.dispose();
  assert.deepEqual(f.releases, [12]);
});

test("release frees a pending load even when its native invocation has not returned", async () => {
  const f = fixture();
  let finish!: () => void;
  f.api.load = async request => { f.loads.push(request); await new Promise<void>(resolve => { finish = resolve; }); };
  const session = new NativePlaybackSession(f.api, "primary", () => {});
  const loading = session.load({ mediaId: "slow", time: 0, paused: true, muted: false, operationId: "primary:test" });
  const cancelled = assert.rejects(loading, { name: "AbortError" });
  await settle();
  await session.release(); await cancelled;
  assert.equal(f.releases[0], f.loads[0].requestId);
  f.emit(f.loads[0]); assert.equal(session.snapshot, null, "late picture cannot resurrect a released document");
  finish(); await settle(); await session.dispose();
});

test("release cancels an outstanding picture command without blocking the next source", async () => {
  const f = fixture();
  const session = new NativePlaybackSession(f.api, "primary", () => {});
  const opening = session.load({ mediaId: "A", time: 0, paused: true, muted: false });
  await settle(); f.emit(f.loads[0]); await opening;
  f.api.control = async request => { f.controls.push(request); await new Promise(() => {}); };
  const seek = session.command({ action: "seek", value: 4 }, true);
  const cancelled = assert.rejects(seek, { name: "AbortError" });
  await settle(); await session.release(); await cancelled;
  const replacement = session.load({ mediaId: "B", time: 1, paused: true, muted: false });
  await settle();
  f.emit(f.loads[0], { time: 4, revision: 2, ackId: f.controls[0].commandId });
  assert.equal(session.snapshot, null, "cancelled command cannot publish into the replacement");
  f.emit(f.loads[1], { time: 1 }); await replacement;
  assert.equal(session.snapshot?.mediaId, "B"); await session.dispose();
});

test("coalesced native seeks finish together when the newest frame is presented", async () => {
  const f = fixture();
  const session = new NativePlaybackSession(f.api, "primary", () => {});
  const load = session.load({ mediaId: "A", time: 0, paused: true, muted: false });
  await settle(); f.emit(f.loads[0]); await load;
  const first = session.command({ action: "seek", value: 3 }, true);
  const second = session.command({ action: "seek", value: 4 }, true);
  await settle();
  f.emit(f.loads[0], { time: 4, revision: 2, ackId: f.controls.at(-1)!.commandId });
  await Promise.all([first, second]);
  assert.equal(session.snapshot?.time, 4);
  await session.dispose();
});

test("native decoder failures release pending picture waits", async () => {
  const f = fixture();
  const session = new NativePlaybackSession(f.api, "primary", () => {});
  const load = session.load({ mediaId: "A", time: 0, paused: true, muted: false });
  const rejected = assert.rejects(load, /decoder failed/);
  await settle();
  f.emit(f.loads[0], { ready: false, error: "decoder failed", revision: 0 });
  await rejected; await session.dispose();
});

test("a slow scrub decodes one seek plus the latest target, with no duplicate release seek", async () => {
  const f=fixture(),session=new NativePlaybackSession(f.api,"primary",()=>{});
  const load=session.load({mediaId:"A",time:0,paused:true,muted:false});await settle();f.emit(f.loads[0]);await load;
  const first=session.command({action:"seek",value:1},true);await settle();
  const waits=Array.from({length:200},(_,i)=>session.command({action:"seek",value:(i+1)/25},true));
  const released=session.command({action:"seek",value:8},true);await settle();assert.equal(f.controls.length,1);
  f.emit(f.loads[0],{time:1,revision:2,ackId:f.controls[0].commandId});await settle();
  assert.equal(f.controls.length,2);assert.equal(f.controls[1].value,8);
  f.emit(f.loads[0],{time:8,revision:3,ackId:f.controls[1].commandId});await Promise.all([first,...waits,released]);
  assert.equal(f.controls.length,2);await session.dispose();
});
