interface ActiveAudioOutput {
  element: HTMLVideoElement;
  context: AudioContext;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  level: number;
  transition: Promise<void> | null;
}

/** The currently mounted video owns the only graph. A detached video's graph is never retained. */
export class AudioOutputOwner {
  private active: ActiveAudioOutput | null = null;
  private readonly createContext: () => AudioContext;
  private readonly report: (reason: unknown) => void;
  private lifetime = 0;

  constructor(createContext: () => AudioContext, report: (reason: unknown) => void) {
    this.createContext = createContext;
    this.report = report;
  }

  retain(): () => void {
    this.lifetime++;
    return () => {
      const ending = ++this.lifetime;
      // React StrictMode immediately reclaims the same mounted DOM element.
      queueMicrotask(() => { if (this.lifetime === ending) this.release(); });
    };
  }

  apply(element: HTMLVideoElement | null, volume: number, muted: boolean): void {
    if (this.active?.element !== element) this.release();
    if (!element) return;
    const level = Math.max(0, Math.min(2, Number.isFinite(volume) ? volume : 1));
    element.muted = muted;
    if (!this.active && level > 1) {
      let context: AudioContext | null = null;
      try {
        context = this.createContext();
        const source = context.createMediaElementSource(element);
        const gain = context.createGain();
        source.connect(gain);
        gain.connect(context.destination);
        this.active = { element, context, source, gain, level, transition: null };
      } catch (reason) {
        if (context) void context.close().catch(() => {});
        this.report(reason);
      }
    }
    const graph = this.active;
    element.volume = graph ? 1 : Math.min(1, level);
    if (graph) {
      graph.level = level;
      graph.gain.gain.setTargetAtTime(level, graph.context.currentTime, .015);
      this.syncActivity();
    }
  }

  syncActivity = (): void => {
    const graph = this.active;
    if (!graph || graph.transition || graph.context.state === "closed") return;
    const shouldRun = () => !graph.element.paused && !graph.element.muted && graph.level > 0;
    const transition = async () => {
      // A play/pause or mute can change while the native context transition is pending.
      // Re-read that desired state after each transition, without polling the clock.
      while (this.active === graph && graph.context.state !== "closed") {
        if (shouldRun()) {
          if (graph.context.state === "running") break;
          await graph.context.resume();
        } else {
          if (graph.context.state === "suspended") break;
          await graph.context.suspend();
        }
      }
    };
    let failed = false;
    graph.transition = transition().catch(reason => {
      failed = true;
      if (this.active === graph) this.report(reason);
    }).finally(() => {
      graph.transition = null;
      if (!failed && this.active === graph && graph.context.state !== "closed"
        && shouldRun() !== (graph.context.state === "running")) this.syncActivity();
    });
  };

  release(): void {
    const graph = this.active;
    if (!graph) return;
    this.active = null;
    graph.source.disconnect();
    graph.gain.disconnect();
    if (graph.context.state !== "closed") void graph.context.close().catch(() => {});
  }
}
