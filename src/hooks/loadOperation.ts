export const cancelledLoad = () => Object.assign(new Error("Loading cancelled."), { name: "AbortError" });
export const isLoadCancelled = (reason: unknown) => reason instanceof Error && reason.name === "AbortError";

/** One target's cancellable work. Cancellation never waits for an external process or IPC. */
export class LoadOperation {
  readonly operationId: string;
  readonly startedAt = Date.now();
  readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  phase: "probe" | "decode" = "probe";
  mediaId?: string;
  private cleanups = new Set<() => void>();
  private settled = false;
  private resources = new Map<string, () => void>();
  private finish!: (success: boolean) => void;
  readonly done = new Promise<boolean>(resolve => { this.finish = resolve; });
  readonly label: string;
  private cancelBackend: (id: string) => Promise<void>;
  constructor(target: string, label: string, cancelBackend: (id: string) => Promise<void>) {
    this.label = label; this.cancelBackend = cancelBackend;
    this.operationId = `${target}:${Date.now()}:${++serial}`;
  }
  check() { if (this.signal.aborted) throw cancelledLoad(); }
  trackMedia(id: string, release: (id: string) => Promise<void>) {
    const cleanup = () => { void release(id).catch(() => {}); };
    if (this.signal.aborted) cleanup(); else this.resources.set(id, cleanup);
  }
  keepMedia(id: string) { this.resources.delete(id); }
  onCancel(cleanup: () => void) {
    if (this.signal.aborted) cleanup(); else if (!this.settled) this.cleanups.add(cleanup);
    return () => this.cleanups.delete(cleanup);
  }
  wait<T>(promise: Promise<T>): Promise<T> {
    if (this.signal.aborted) { void promise.catch(() => {}); return Promise.reject(cancelledLoad()); }
    return new Promise<T>((resolve, reject) => {
      const abort = () => { this.signal.removeEventListener("abort", abort); reject(cancelledLoad()); };
      this.signal.addEventListener("abort", abort, { once: true });
      promise.then(value => { this.signal.removeEventListener("abort", abort); if (this.signal.aborted) reject(cancelledLoad()); else resolve(value); }, reason => { this.signal.removeEventListener("abort", abort); reject(reason); });
    });
  }
  cancel() {
    if (this.settled) return;
    this.controller.abort();
    for (const cleanup of this.cleanups) cleanup();
    for (const cleanup of this.resources.values()) cleanup();
    this.resources.clear();
    this.cleanups.clear();
    void this.cancelBackend(this.operationId).catch(() => {});
    this.complete(false);
  }
  complete(success = true) {
    if (this.settled) return;
    this.settled = true; this.cleanups.clear();
    for (const cleanup of this.resources.values()) cleanup();
    this.resources.clear(); this.finish(success);
  }
}
let serial = 0;

export class LoadScope {
  current: LoadOperation | null = null;
  private target: string;
  private cancelBackend: (id: string) => Promise<void>;
  private changed: () => void;
  constructor(target: string, cancelBackend: (id: string) => Promise<void>, changed: () => void = () => {}) { this.target = target; this.cancelBackend = cancelBackend; this.changed = changed; }
  begin(label: string) {
    this.cancel();
    const operation = new LoadOperation(this.target, label, this.cancelBackend);
    this.current = operation; this.changed();
    void operation.done.then(() => { if (this.current === operation) { this.current = null; this.changed(); } });
    return operation;
  }
  cancel() { const active = this.current; if (!active) return false; this.current = null; active.cancel(); this.changed(); return true; }
}
