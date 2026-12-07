import type {
  NativeControl, NativeLoad, NativePlaybackAPI, NativePlaybackState, NativeSlot,
} from "../shared/nativePlayback.ts";
import { cancelledLoad } from "./loadOperation.ts";

type Command = Omit<NativeControl, "slot" | "requestId" | "commandId">;
interface Waiter {
  requestId: number;
  commandId: number;
  revision: number;
  resolve(): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/** Per-slot command/event lifetime. A seek completes when the requested picture is presented. */
export class NativePlaybackSession {
  private requestId = Date.now() * 1000;
  private commandId = 0;
  private request: NativeLoad | null = null;
  private current: NativePlaybackState | null = null;
  private waiters = new Set<Waiter>();
  private disposed = false;
  private unlisten?: () => void;
  private subscription: Promise<void>;
  private commands = Promise.resolve();
  private seekBatch: { request: NativeLoad; target: number; done: Promise<void> } | null = null;
  private lifetime = new AbortController();
  private readonly api: NativePlaybackAPI;
  readonly slot: NativeSlot;
  private readonly changed: (state: NativePlaybackState) => void;
  private readonly nextRequestId?: () => number;

  constructor(
    api: NativePlaybackAPI,
    slot: NativeSlot,
    changed: (state: NativePlaybackState) => void,
    nextRequestId?: () => number,
  ) {
    this.api = api;
    this.slot = slot;
    this.changed = changed;
    this.nextRequestId = nextRequestId;
    this.subscription = api.subscribe(state => this.receive(state)).then(unlisten => {
      if (this.disposed) unlisten(); else this.unlisten = unlisten;
    });
  }

  get snapshot() { return this.current; }
  get activeRequestId() { return this.request?.requestId ?? 0; }

  private receive(state: NativePlaybackState) {
    if (this.disposed || state.slot !== this.slot || state.requestId !== this.request?.requestId
      || state.mediaId !== this.request.mediaId || state.revision < (this.current?.revision ?? 0)) return;
    this.current = state;
    this.changed(state);
    for (const waiter of this.waiters) {
      if (waiter.requestId !== state.requestId) continue;
      if (state.error) this.finish(waiter, new Error(state.error));
      else if (state.ready && state.revision > waiter.revision
        && (waiter.commandId === 0 || (state.ackId ?? 0) >= waiter.commandId)) this.finish(waiter);
    }
  }

  private finish(waiter: Waiter, error?: Error) {
    clearTimeout(waiter.timer);
    this.waiters.delete(waiter);
    if (error) waiter.reject(error); else waiter.resolve();
  }

  private cancelWaiters() {
    // Replacing a source cancels its display work; it must never seek the new source.
    for (const waiter of this.waiters) this.finish(waiter, cancelledLoad());
    this.lifetime.abort();
    this.lifetime = new AbortController();
  }

  private cancellable<T>(work: Promise<T>, signal = this.lifetime.signal): Promise<T> {
    if (signal.aborted) return Promise.reject(cancelledLoad());
    return new Promise<T>((resolve, reject) => {
      const abort = () => { signal.removeEventListener("abort", abort); reject(cancelledLoad()); };
      signal.addEventListener("abort", abort, { once: true });
      work.then(value => { signal.removeEventListener("abort", abort); resolve(value); }, reason => { signal.removeEventListener("abort", abort); reject(reason); });
    });
  }

  private displayed(requestId: number, commandId: number, revision: number, action: string) {
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        requestId, commandId, revision, resolve, reject,
        timer: setTimeout(() => {
          const state = this.current;
          const details = state
            ? 'Last state: ready=' + state.ready + ', revision=' + state.revision + ', ack=' + (state.ackId ?? 0) + ', time=' + state.time
            : 'No playback state received';
          this.finish(waiter, new Error('The native player did not present the requested frame. ' +
            [this.slot, action, 'request=' + requestId, 'command=' + commandId, details].join(', ')));
        }, 20_000),
      };
      this.waiters.add(waiter);
    });
  }

  async load(request: Omit<NativeLoad, "slot" | "requestId">): Promise<void> {
    if (this.disposed) return;
    this.cancelWaiters();
    const next: NativeLoad = { ...request, slot: this.slot, requestId: this.nextRequestId?.() ?? ++this.requestId };
    this.request = next;
    this.current = null;
    this.commandId = 0;
    const presented = this.displayed(next.requestId, 0, -1, "load");
    void presented.catch(() => {});
    const sending = this.subscription.then(async () => {
      if (!this.disposed && this.request === next) await this.api.load(next);
    });
    this.commands = sending;
    try { await this.cancellable(sending); }
    catch (reason) {
      for (const waiter of this.waiters) if (waiter.requestId === next.requestId) this.finish(waiter, asError(reason));
    }
    await presented;
  }

  async command(command: Command, waitForPicture = false): Promise<void> {
    if (command.action === "seek" && waitForPicture && this.request && !this.disposed) {
      const current = this.seekBatch;
      if (current?.request === this.request) { current.target = command.value!; return current.done; }
      const batch = { request: this.request, target: command.value!, done: Promise.resolve() };
      this.seekBatch = batch;
      batch.done = (async () => {
        // Keep one decoded/presented seek in flight and only the latest target.
        await Promise.resolve();
        for (;;) {
          if (this.request !== batch.request || this.disposed) throw cancelledLoad();
          const target = batch.target;
          await this.sendCommand({ action: "seek", value: target }, true);
          if (target === batch.target) return;
        }
      })().finally(() => { if (this.seekBatch === batch) this.seekBatch = null; });
      return batch.done;
    }
    return this.sendCommand(command, waitForPicture);
  }

  private async sendCommand(command: Command, waitForPicture: boolean): Promise<void> {
    const request = this.request;
    if (!request || this.disposed) return;
    const control: NativeControl = { ...command, slot: this.slot, requestId: request.requestId, commandId: ++this.commandId };
    const presented = waitForPicture
      ? this.displayed(request.requestId, control.commandId, this.current?.revision ?? -1, command.action)
      : null;
    void presented?.catch(() => {});
    const sending = this.commands.catch(() => {}).then(async () => {
      if (this.disposed || this.request !== request) return;
      await this.api.control(control);
    });
    this.commands = sending;
    try { await this.cancellable(sending); }
    catch (reason) {
      if (!presented) throw reason;
      for (const waiter of this.waiters) if (waiter.requestId === request.requestId && waiter.commandId === control.commandId)
        this.finish(waiter, asError(reason));
    }
    await presented;
  }

  release() {
    const request = this.request;
    this.request = null;
    this.current = null;
    this.cancelWaiters();
    return request ? this.api.release(this.slot, request.requestId) : Promise.resolve();
  }

  dispose() {
    this.disposed = true;
    this.unlisten?.();
    this.unlisten = undefined;
    return this.release();
  }
}

function asError(reason: unknown): Error { return reason instanceof Error ? reason : new Error(String(reason)); }
