import { useCallback, useEffect, useRef, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import { adjacentVideo, orderedVideos } from "../domain/playlist";
import type { SiblingVideo } from "../shared/contracts";
import type { Player } from "./usePlayer";

/** Enumeration is lazy per opened source. A playlist never probes or decodes sibling videos. */
export function useFolderNavigation(player: Player, openPath: (path: string) => Promise<boolean | undefined>) {
  const [result, setResult] = useState<{ id: string; files: SiblingVideo[] } | null>(null);
  const [continuous, setContinuous] = useState(false);
  const latest = useRef({ player, openPath, continuous });
  latest.current = { player, openPath, continuous };
  useEffect(() => {
    const id = player.media?.id;
    if (!id || player.media?.sequence) return;
    let stopped = false;
    void desktop.listSiblingVideos(id).then(files => {
      if (!stopped) setResult({ id, files: orderedVideos(files) });
    }).catch(reason => { if (!stopped) latest.current.player.report(reason); });
    return () => { stopped = true; };
  }, [player.media?.id]);
  const files = result?.id === player.media?.id ? result?.files ?? [] : [];
  const previous = player.media ? adjacentVideo(files, player.media.path, -1) : null;
  const next = player.media ? adjacentVideo(files, player.media.path, 1) : null;
  const items = useRef({ previous, next });
  const pendingPlay = useRef<{ path: string; fromStart: boolean } | null>(null);
  const opening = useRef(false);
  items.current = { previous, next };
  const openAdjacent = useCallback(async (direction: -1 | 1, autoplay = false) => {
    const { player: active, openPath: open } = latest.current;
    const file = direction === -1 ? items.current.previous : items.current.next;
    if (!file || active.busy || opening.current) return;
    opening.current = true;
    const wasPlaying = active.playing || autoplay;
    pendingPlay.current = wasPlaying ? { path: file.path, fromStart: autoplay } : null;
    try { if (!await open(file.path)) pendingPlay.current = null; }
    catch (reason) { pendingPlay.current = null; throw reason; }
    finally { opening.current = false; }
  }, []);
  useEffect(() => {
    const pending = pendingPlay.current;
    if (!pending || player.media?.path !== pending.path || player.busy || !player.ready) return;
    pendingPlay.current = null;
    if (pending.fromStart) latest.current.player.seek(0, { history: false });
    if (!latest.current.player.playing) latest.current.player.togglePlay();
  }, [player.media?.path, player.busy, player.ready]);
  const handledEnd = useRef<string | null>(null);
  useEffect(() => {
    if (!player.ended) { handledEnd.current = null; return; }
    const { player: active, continuous: enabled } = latest.current;
    if (enabled && active.media && handledEnd.current !== active.media.id && !active.busy && !active.review.loop.enabled && active.direction === "forward") {
      handledEnd.current = active.media.id;
      void openAdjacent(1, true).catch(active.report);
    }
  }, [player.ended, player.media?.id, player.busy, continuous, player.review.loop.enabled, openAdjacent]);
  return { previous, next, openAdjacent, continuous, setContinuous };
}
export type FolderNavigation = ReturnType<typeof useFolderNavigation>;
