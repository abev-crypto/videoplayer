import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import { adjacentVideo, orderedVideos } from "../domain/playlist";
import type { SiblingVideo } from "../shared/contracts";
import type { FolderSort } from "../domain/playlist";
import { isStillImagePath } from "../domain/mediaDrop";
import type { Player } from "./usePlayer";

/** Enumeration is lazy per opened source. A playlist never probes or decodes sibling videos. */
export function useFolderNavigation(player: Player, openPath: (path: string) => Promise<boolean | undefined>) {
  const [listing, setListing] = useState<SiblingVideo[]>([]);
  const [sort, setSort] = useState<FolderSort>("name");
  const [descending, setDescending] = useState(false);
  const [tileSize, setTileSize] = useState(180);
  const [slides, setSlides] = useState<SiblingVideo[] | null>(null);
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(3);
  const [overview, setOverview] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const showOverview = () => { setRefresh(value => value + 1); setOverview(true); };
  const [choosing, setChoosing] = useState(false);
  const path = player.media?.sequence ? undefined : player.media?.path;
  const still = !!player.media?.stillImage;
  const files = useMemo(() => orderedVideos(listing, sort, descending), [listing, sort, descending]);
  const images = useMemo(() => files.filter(f => f.image ?? isStillImagePath(f.path)), [files]);
  const slideIndex = useMemo(() => {
    const normalized = path?.toLowerCase();
    return slides?.findIndex(f => f.path.toLowerCase() === normalized) ?? -1;
  }, [slides, path]);
  const sequence = slideIndex >= 0 ? slides : null;
  const travel = useRef<-1 | 1>(1);
  const lastScan = useRef({ at: -Infinity, refresh: -1 });
  const direction = useRef<{path: string; sign: -1 | 1} | null>(null);
  const canBrowse = useMemo(() => !!path && files.some(f => f.path === path), [path, files]);
  useEffect(() => { setOverview(false); }, [player.media?.id]);
  const [continuous, setContinuous] = useState(false);
  const latest = useRef({ player, openPath, continuous });
  latest.current = { player, openPath, continuous };
  useEffect(() => {
    const id = player.media?.id;
    if (!id || player.media?.sequence) return;
    // Reuse a recent listing while stepping through it. Opening the overview
    // always refreshes, including right after a file is added or removed.
    if (canBrowse && lastScan.current.refresh === refresh && performance.now() - lastScan.current.at < 5000) return;
    let stopped = false;
    void desktop.listSiblingVideos(id).then(files => {
      if (stopped) return;
      lastScan.current = { at: performance.now(), refresh };
      setListing(files);
    }).catch(reason => { if (!stopped) { setListing([]); latest.current.player.report(reason); } });
    return () => { stopped = true; };
  }, [player.media?.id, refresh]);
  // Keep the arrows available while refreshing the same folder. A path outside
  // the previous listing cannot match, and sequences never use file navigation.
  const { previous, next } = useMemo(() => {
    if (sequence) return {
      previous: sequence[(slideIndex + sequence.length - 1) % sequence.length],
      next: sequence[(slideIndex + 1) % sequence.length],
    };
    const group = still ? images : files.filter(f => !(f.image ?? isStillImagePath(f.path)));
    return {
      previous: path ? adjacentVideo(group, path, -1) : null,
      next: path ? adjacentVideo(group, path, 1) : null,
    };
  }, [files, images, path, still, sequence, slideIndex]);
  const hint = sequence && !paused ? next : travel.current === 1 ? next : previous;
  const hinted = useRef<string | null>(null);
  useEffect(() => {
    if (player.busy) return;
    const id = player.media?.id;
    const local = still && player.imageBackend === "native" && path && hint &&
      path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1) + hint.name === hint.path;
    if (!local || !id || !hint) {
      if (hinted.current) void desktop.prepareNextImage(hinted.current, null).catch(() => {});
      hinted.current = null;
      return;
    }
    if (!player.ready || overview) return;
    const timer = window.setTimeout(() => {
      hinted.current = id;
      void desktop.prepareNextImage(id, hint.name).catch(() => {});
    }, 65);
    return () => clearTimeout(timer);
  }, [player.media?.id, player.imageBackend, player.ready, player.busy, overview, path, still, hint]);
  const items = useRef({ previous, next });
  const pendingPlay = useRef<{ path: string; fromStart: boolean } | null>(null);
  const opening = useRef(false);
  items.current = { previous, next };
  const openFile = useCallback(async (file: SiblingVideo, autoplay = false, sign?: -1 | 1) => {
    const { player: active, openPath: open } = latest.current;
    if (active.busy || opening.current) return false;
    if (active.media?.path === file.path) return true;
    opening.current = true;
    travel.current = sign ?? 1;
    direction.current = sign ? { path: file.path, sign } : null;
    pendingPlay.current = (active.playing || autoplay) && !(file.image ?? isStillImagePath(file.path))
      ? { path: file.path, fromStart: autoplay } : null;
    try {
      const success = !!await open(file.path);
      if (!success) { direction.current = null; pendingPlay.current = null; setPaused(true); }
      return success;
    } catch (reason) {
      direction.current = null;
      pendingPlay.current = null;
      setPaused(true);
      throw reason;
    } finally { opening.current = false; }
  }, []);
  const openAdjacent = useCallback(async (step: -1 | 1, autoplay = false) => {
    const file = step === -1 ? items.current.previous : items.current.next;
    if (file) await openFile(file, autoplay, step);
  }, [openFile]);
  const startSlides = async (selection: SiblingVideo[]) => {
    if (selection.length < 2) { latest.current.player.report("Choose at least two images."); return; }
    const first = selection.find(f => f.path === path) ?? selection[0];
    setPaused(true);
    if (await openFile(first)) { setSlides(selection); setPaused(false); }
  };
  const chooseSlides = async () => {
    setChoosing(true);
    try {
      const paths = await desktop.pickSlideImages();
      if (paths.length) await startSlides(paths.map(path => ({path, name: path.split(/[\\/]/).pop()!, image: true})));
    } finally { setChoosing(false); }
  };
  useEffect(() => {
    if (slides && !player.busy && (!sequence || !still)) setSlides(null);
  }, [slides, sequence, player.busy, still]);
  useEffect(() => {
    if (!sequence || paused || overview || choosing || player.busy || !player.ready) return;
    const timer = window.setInterval(() => {
      if (!document.querySelector("dialog[open],.frame-context-menu,details[open],.slide-controls :is(select:open)"))
        void openAdjacent(1).catch(latest.current.player.report);
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [sequence, slideIndex, paused, seconds, overview, choosing, player.busy, player.ready, openAdjacent]);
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
  return { previous, next, openAdjacent, continuous, setContinuous, openFile, files, images, canBrowse,
    sort, setSort, descending, setDescending, tileSize, setTileSize, overview, setOverview, showOverview, direction,
    startSlides, chooseSlides, sequence, slideIndex, paused, setPaused, seconds, setSeconds, stopSlides: () => setSlides(null) };
}
export type FolderNavigation = ReturnType<typeof useFolderNavigation>;
