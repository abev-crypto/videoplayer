import { test } from "node:test";
import assert from "node:assert/strict";
import { ImageBitmapCache } from "../src/hooks/imageBitmapCache.ts";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function image(index: number, width = 2, height = 2) {
  return { index, bitmap: { width, height, closed: false, close() { this.closed = true; } } };
}

test("decoded image cache bounds workers, protects displayed image, and closes LRU resources", async () => {
  const resolvers = new Map<number, (value: ReturnType<typeof image>) => void>();
  let active = 0, maximum = 0;
  const cache = new ImageBitmapCache(async index => {
    active++; maximum = Math.max(maximum, active);
    const result = await new Promise<ReturnType<typeof image>>(resolve => resolvers.set(index, resolve));
    active--; return result;
  }, 48);
  const first = image(0);
  const pending = cache.request(0);
  resolvers.get(0)!(first); await pending; await settle();
  cache.retain(0);
  cache.prefetch([1, 2, 3, 4]);
  assert.equal(cache.activeRequests, 2);
  assert.equal(resolvers.has(3), false);
  const second = image(1), third = image(2);
  resolvers.get(1)!(second); resolvers.get(2)!(third); await settle();
  const fourth = image(3);
  const last = cache.request(3); resolvers.get(3)!(fourth); await last;
  assert.equal(maximum, 2);
  assert.equal(cache.sizeBytes, 48);
  assert.equal(first.bitmap.closed, false);
  assert.equal(second.bitmap.closed, true);
  cache.dispose();
  assert.equal(first.bitmap.closed, true);
  assert.equal(third.bitmap.closed, true);
  assert.equal(fourth.bitmap.closed, true);
  assert.equal(cache.sizeBytes, 0);
});

test("inactive generation closes late decoded frames and superseded seeks cannot accumulate", async () => {
  const resolvers = new Map<number, (value: ReturnType<typeof image>) => void>();
  const cache = new ImageBitmapCache(index => new Promise<ReturnType<typeof image>>(resolve => resolvers.set(index, resolve)), 48);
  const first = cache.request(0).catch(reason => reason.name);
  const second = cache.request(1).catch(reason => reason.name);
  const third = cache.request(2).catch(reason => reason.name);
  const fourth = cache.request(3).catch(reason => reason.name);
  assert.equal(await first, "AbortError");
  assert.equal(await second, "AbortError");
  assert.equal(await third, "AbortError");
  cache.dispose();
  assert.equal(await fourth, "AbortError");
  const late0 = image(0), late1 = image(1);
  resolvers.get(0)!(late0); resolvers.get(1)!(late1);
  await settle();
  assert.equal(late0.bitmap.closed, true);
  assert.equal(late1.bitmap.closed, true);
  assert.equal(cache.size, 0);
});

test("promoting an in-flight prefetch does not decode the same frame twice", async () => {
  let calls = 0;
  const resolvers = new Map<number, (value: ReturnType<typeof image>) => void>();
  const cache = new ImageBitmapCache(index => { calls++; return new Promise<ReturnType<typeof image>>(resolve => resolvers.set(index, resolve)); });
  cache.prefetch([0, 1]);
  const demand = cache.request(0);
  resolvers.get(0)!(image(0)); await demand; await settle();
  assert.equal(calls, 2);
  cache.dispose(); resolvers.get(1)!(image(1)); await settle();
});

test("a required full-resolution replacement transfers the old image budget without exceeding it", async () => {
  const images = [image(0, 3, 3), image(1, 3, 3)];
  const cache = new ImageBitmapCache(async index => images[index], 48);
  await cache.request(0); cache.retain(0);
  await cache.request(1); cache.retain(1);
  assert.equal(images[0].bitmap.closed, true);
  assert.equal(images[1].bitmap.closed, false);
  assert.equal(cache.sizeBytes, 36);
  assert.equal(cache.size, 1);
  cache.dispose();
});

test("returning to an already-cached image cancels stale budget-owning replacement loads", async () => {
  let resolve!: (value: ReturnType<typeof image>) => void;
  const first = image(0, 3, 3);
  const cache = new ImageBitmapCache(index => index === 0 ? Promise.resolve(first) : new Promise(done => { resolve = done; }), 48);
  await cache.request(0); cache.retain(0);
  const pending = cache.request(1).catch(reason => reason.name);
  cache.cancelRequired(0);
  const late = image(1, 3, 3); resolve(late); await settle();
  assert.equal(await pending, "AbortError");
  assert.equal(first.bitmap.closed, false);
  assert.equal(late.bitmap.closed, true);
  assert.equal(cache.sizeBytes, 36);
  cache.dispose();
});

test("simultaneous mixed-size prefetch cannot evict a required result before it is presented", async () => {
  const resolvers = new Map<number, (value: ReturnType<typeof image>) => void>();
  const cache = new ImageBitmapCache(index => index === 0 ? Promise.resolve(image(0)) : new Promise(resolve => resolvers.set(index, resolve)), 64);
  await cache.request(0); await settle(); cache.retain(0); cache.prefetch([1, 2]);
  const required = cache.request(1), next = image(1, 3, 3), speculative = image(2, 3, 3);
  resolvers.get(1)!(next); resolvers.get(2)!(speculative);
  const presented = await required; await settle();
  assert.equal(presented.bitmap.closed, false);
  assert.equal(speculative.bitmap.closed, true);
  assert.ok(cache.sizeBytes <= 64);
  cache.dispose();
});
