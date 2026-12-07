import test from "node:test";
import assert from "node:assert/strict";
import { LoadScope } from "../src/hooks/loadOperation.ts";

const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

test("cancellation settles immediately and disposes registered late media", async () => {
  const cancelled: string[] = [], released: string[] = [];
  const scope = new LoadScope("primary", async id => { cancelled.push(id); await new Promise(() => {}); });
  const old = scope.begin("Loading media");
  const result = deferred<string>();
  const waiting = old.wait(result.promise.then(id => { old.trackMedia(id, async value => { released.push(value); }); return id; }));
  const rejected = assert.rejects(waiting, { name: "AbortError" });
  assert.equal(scope.cancel(), true); await rejected;
  assert.equal(await old.done, false); assert.equal(scope.current, null);
  result.resolve("late-source"); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(released, ["late-source"]); assert.deepEqual(cancelled, [old.operationId]);
});

test("new load supersedes only its own target; retained documents are not released", async () => {
  const released: string[] = [];
  const primary = new LoadScope("primary", async () => {});
  const comparison = new LoadScope("comparison", async () => {});
  const first = primary.begin("First");
  first.trackMedia("retained-tab", async id => { released.push(id); }); first.keepMedia("retained-tab");
  const secondary = comparison.begin("B");
  const latest = primary.begin("Latest");
  assert.equal(await first.done, false); assert.equal(first.signal.aborted, true);
  assert.equal(secondary.signal.aborted, false); assert.equal(primary.current, latest);
  first.complete(); await Promise.resolve(); assert.equal(primary.current, latest, "late completion cannot clear the new operation");
  latest.complete(); secondary.complete(); await Promise.resolve();
  assert.deepEqual(released, []);
});
