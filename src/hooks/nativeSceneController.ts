import type { NativePictureScene, NativePlaybackAPI, NativeSceneState } from "../shared/nativePlayback.ts";

export type ScenePictures = Omit<NativePictureScene, "sceneId">;

/** At most one in-flight scene and one latest replacement; no paused clock work. */
export class NativeSceneController {
  private pending: NativePictureScene | null = null;
  private current: NativePictureScene | null = null;
  private key = "";
  private sending = false;
  private disposed = false;
  private active = false;
  private error: string | null = null;
  private unlisten?: () => void;
  private subscription: Promise<void>;
  private readonly api: NativePlaybackAPI;
  private readonly changed: (active: boolean, error: string | null, scene?: NativePictureScene) => void;
  private readonly nextId: () => number;
  constructor(api: NativePlaybackAPI, changed: (active: boolean, error: string | null, scene?: NativePictureScene) => void, nextId: () => number) {
    this.api = api; this.changed = changed; this.nextId = nextId;
    this.subscription = api.subscribeScene(state => this.receive(state)).then(unlisten => { if (this.disposed) unlisten(); else this.unlisten = unlisten; });
  }
  private receive(state: NativeSceneState) {
    if (this.disposed || state.sceneId !== this.current?.sceneId) return;
    if (state.error) { this.error = state.error; this.changed(this.active, this.error, this.current); }
    else if (state.ready && this.current.planes.length) { this.active = true; this.error = null; this.changed(true, null, this.current); }
  }
  submit(pictures: ScenePictures) {
    if (this.disposed) return;
    const key = JSON.stringify(pictures);
    if (key === this.key) return;
    this.key = key;
    this.current = { ...pictures, sceneId: this.nextId() };
    this.pending = this.current;
    if (!pictures.planes.length) { this.active = false; this.error = null; this.changed(false, null); }
    void this.drain();
  }
  private async drain() {
    if (this.sending || this.disposed) return;
    this.sending = true;
    try {
      await this.subscription;
      while (this.pending && !this.disposed) {
        const scene = this.pending; this.pending = null;
        try { await this.api.scene(scene); }
        catch (reason) { if (!this.disposed && scene === this.current) { this.error = reason instanceof Error ? reason.message : String(reason); this.changed(this.active, this.error, scene); } }
      }
    } catch (reason) { if (!this.disposed) this.changed(false, reason instanceof Error ? reason.message : String(reason), this.current ?? undefined); }
    finally { this.sending = false; }
  }
  dispose() {
    this.disposed = true; this.pending = null; this.unlisten?.();
    if (this.current?.planes.length) void this.api.scene({ ...this.current, sceneId: this.nextId(), planes: [], solo: undefined, monochrome:false, letterbox:false, glass: undefined }).catch(() => {});
  }
}
