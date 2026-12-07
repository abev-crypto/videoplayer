import { comparisonFrameRate, comparisonSync, quantizeComparisonRate } from "../domain/comparison.ts";
import type { ComparisonSyncInput } from "../domain/comparison.ts";
import type { NativePlaybackAPI, NativePlaybackState, NativeSlot } from "../shared/nativePlayback.ts";
import { NativePlaybackSession } from "./nativePlaybackSession.ts";

export type NativeComparisonClock = Omit<ComparisonSyncInput, "current" | "seeking">;

/** One muted native follower. Source pixels and frame clocks stay in the native engine. */
export class NativeComparisonFollower {
  readonly session: NativePlaybackSession;
  private clock: NativeComparisonClock | null = null;
  private seeking = false;
  private completedSeek: { target: number; presented: number } | null = null;
  private paused = true;
  private rate = 1;
  private correctingRate = false;
  private reversed = false;
  private changingDirection = false;
  private generation = 0;
  private disposed = false;
  private blocked = false;
  private held = false;
  private waitingForPause = false;
  private readonly failed: (reason: unknown) => void;

  constructor(api: NativePlaybackAPI, changed: (state: NativePlaybackState) => void, failed: (reason: unknown) => void, nextId: () => number,slot:NativeSlot="secondary") {
    this.failed = failed;
    this.session = new NativePlaybackSession(api, slot, state => {
      changed(state);
      if(this.waitingForPause&&!state.playing&&!state.settling){
        this.waitingForPause=false;this.synchronize();
      }
    }, nextId);
  }

  get requestId() { return this.session.activeRequestId; }
  get snapshot() { return this.session.snapshot; }

  async load(mediaId: string, time: number, operationId?: string) {
    const generation = ++this.generation;
    this.paused = true;
    this.rate = 1;
    this.correctingRate = false;
    this.reversed = false;
    this.changingDirection = false;
    this.seeking = false;
    this.blocked = false;
    this.held = false;
    this.waitingForPause = false;
    this.completedSeek = null;
    await this.session.load({ mediaId, time, paused: true, muted: true, operationId });
    if (this.disposed || generation !== this.generation) return;
    this.completedSeek = { target: time, presented: this.snapshot?.time ?? time };
    this.synchronize(true);
  }

  update(clock: NativeComparisonClock) { this.held = false; this.clock = clock; this.synchronize(); }

  pause() {
    this.held = true;
    this.pauseTransport();
  }
  private pauseTransport() {
    if (this.disposed) return;
    if (!this.paused || this.snapshot?.playing) {
      this.paused = true;
      void this.session.command({ action: "pause", enabled: true }).catch(reason => this.fail(reason));
    }
  }

  private fail(reason: unknown) { this.blocked = true; if (!this.disposed) this.failed(reason); }

  private synchronize(force = false) {
    const state = this.snapshot, clock = this.clock;
    if (this.disposed || this.blocked || this.held || !clock || !state?.ready || state.error) return;
    if (this.changingDirection) return;
    if (this.reversed !== clock.reverse) {
      this.pauseTransport();
      this.changingDirection = true;
      const reverse = clock.reverse, generation = this.generation;
      void this.session.command({ action: "direction", value: reverse ? -1 : 1 }, true).then(() => {
        if (this.disposed || generation !== this.generation) return;
        this.reversed = reverse; this.completedSeek = null;
      }).catch(reason => { if (!this.disposed && generation === this.generation) this.fail(reason); }).finally(() => {
        if (this.disposed || generation !== this.generation) return;
        this.changingDirection = false;
        // Reversing already restarts mpv's native decoder at its current source
        // position. A second exact seek while that stream starts can stall a
        // fractional A/B timebase; ordinary active drift bounds apply here.
        // Consume only this transition's original force. A newer explicit seek
        // or offset clock keeps its own force and must not be overwritten.
        if(this.clock===clock&&clock.reverse&&clock.playing&&!clock.buffering&&!clock.ended&&!clock.hold)
          this.clock={...clock,force:false};
        this.synchronize();
      });
      return;
    }
    // Native PTS clocks naturally differ by a frame at unequal frame rates.
    // Enter correction beyond that uncertainty and leave at half a frame.
    const action = comparisonSync({ ...clock, continuousReverse: true,minimumRate:.05,
      clockResolution:(this.correctingRate?.5:1)/comparisonFrameRate(clock.fps),
      force: force || clock.force, current: state.time, seeking: this.seeking });
    // An exact seek can present the preceding source PTS. Do not repeatedly
    // seek that requested time merely because the decoder reports the real PTS.
    const completed = this.completedSeek;
    const samePresentedTarget = completed && action.seek !== null && Math.abs(action.seek - completed.target) <= 0.0001 && Math.abs(state.time - completed.presented) <= 0.0001;
    const needsSeek = action.seek !== null && !samePresentedTarget;
    // mpv's backwards decoder must finish an exact correction while paused.
    // Resuming it before that picture arrives can leave the stream buffering
    // indefinitely, especially when A/B have different source timebases.
    const paused = !action.play || (clock.reverse && (this.seeking || needsSeek));
    const awaitPause = needsSeek && clock.reverse && (state.playing || Boolean(state.settling));
    if(awaitPause)this.waitingForPause=true;
    if (paused !== this.paused) {
      this.paused = paused;
      void this.session.command({ action: "pause", enabled: paused }).catch(reason => this.fail(reason));
    }
    const rate = quantizeComparisonRate(action.rate,clock.speed,.05);
    this.correctingRate=Math.abs(rate-clock.speed)>0.0001;
    if (Math.abs(rate - this.rate) > 0.0001) {
      this.rate = rate;
      void this.session.command({ action: "speed", value: rate }).catch(reason => this.fail(reason));
    }
    if(awaitPause)return;
    if (needsSeek && action.seek !== null) {
      const target = action.seek;
      const generation = this.generation;
      this.seeking = true;
      void this.session.command({ action: "seek", value: action.seek }, true)
        .then(() => { if (!this.disposed && generation === this.generation) this.completedSeek = { target, presented: this.snapshot?.time ?? target }; })
        .catch(reason => { if (!this.disposed && generation === this.generation) this.fail(reason); }).finally(() => {
          if (this.disposed || generation !== this.generation) return;
          this.seeking = false;
          this.synchronize();
        });
    }
  }

  dispose() { this.disposed = true; this.generation++; return this.session.dispose(); }
}
