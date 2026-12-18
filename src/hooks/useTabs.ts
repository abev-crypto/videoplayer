import { useCallback, useEffect, useRef, useState } from "react";
import { desktop, initialMedia } from "../infrastructure/desktop";
import type { MediaInfo, MediaSession, Review } from "../shared/contracts";
import type { Player } from "./usePlayer";
import { useFolderNavigation } from "./useFolderNavigation";
import { useTabOperations } from "./useTabOperations";
import { useSequencePicker } from "./useSequencePicker";
import type { SequenceInspection } from "../shared/contracts";
import { retimeSequenceReview } from "../domain/sequence";
import { cancelledLoad } from "./loadOperation";
import type { LoadOperation } from "./loadOperation";
import { insertTab, orderTabs } from "../domain/tabs";
import {initialPlayback} from '../domain/openPlayback';
import {isStillImagePath, mediaSourceIdentity} from '../domain/mediaDrop';
import type {UiPreferences} from '../shared/contracts';
import { useRecentFiles } from "./useRecentFiles";

export interface ReviewTab {
  id: string;
  name: string;
  media: MediaInfo;
  review: Review;
  time: number;
}
interface ClosedTab { path: string; name: string; review: Review; time: number; sequenceFps?: number }
interface OpenOptions { validate?(media:MediaInfo):void; useBrowserSession?: boolean; insertionIndex?: number; restore?: ClosedTab; asSequence?: boolean; browseFrom?: string }

/** Owns per-document snapshots; the player restores source position after metadata loads. */
export function useTabs(player: Player, beforeSourceChange?: () => Promise<void>, getPreferences?: () => Promise<UiPreferences>) {
  const [failedUrl,setFailedUrl]=useState<string|null>(null);
  const operations = useTabOperations();
  const { operate } = operations;
  const sequencePicker = useSequencePicker();
  const [storedTabs, setStoredTabs] = useState<ReviewTab[]>([]);
  const tabsRef = useRef(storedTabs);
  const closedIds = useRef(new Set<string>());
  const [closedTabs, setClosedTabs] = useState<ClosedTab[]>([]);
  const closedRef = useRef(closedTabs);
  const playerRef = useRef(player);
  playerRef.current = player;
  const beforeChange = useRef(beforeSourceChange); beforeChange.current = beforeSourceChange;
  const navigationVersion = useRef(0);
  // The outgoing tab owns its session until the replacement's first frame is ready.
  const browsing = useRef<{ from: string; to: string } | null>(null);
  const recent = useRecentFiles(player.media, player.ready, player.report);
  const commit = useCallback((next: ReviewTab[]) => {
    tabsRef.current = next;
    setStoredTabs(next);
  }, []);
  const rememberActive = useCallback((replaceId?: string) => {
    const current = playerRef.current;
    const document = current.getSnapshot();
    if (!document.media || closedIds.current.has(document.media.id) || document.media.id === browsing.current?.to) return;
    browsing.current = null;
    const snapshot: ReviewTab = {
      id: document.media.id,
      name: document.media.name,
      media: document.media,
      review: document.review,
      time: document.time,
    };
    const slot = replaceId ?? snapshot.id;
    commit(
      tabsRef.current.some((tab) => tab.id === slot)
        ? tabsRef.current.map((tab) =>
            tab.id === slot ? snapshot : tab,
          )
        : [...tabsRef.current, snapshot],
    );
  }, [commit]);
  useEffect(() => {
    if (player.media) rememberActive();
  }, [player.media, rememberActive]);

  const load = useCallback(
    async (loader: (operation: LoadOperation) => Promise<MediaSession | null>, desiredFps?: { value?: number }, options?: OpenOptions) => {
      const navigation = ++navigationVersion.current;
      setFailedUrl(null);
      let opened = false;
      let keptActive = false;
      let requestedFps: number | null = null;
      let retimed = false;
      let retainedId: string | null = null;
      let openedId: string | null = null;
      const ready = await playerRef.current.load(async operation => {
        const result = await loader(operation);
        if (result) operation.trackMedia(result.media.id, desktop.releaseMedia);
        operation.check();
        if (!result) return null;
        options?.validate?.(result.media);
        openedId = result.media.id;
        const existing = tabsRef.current.find(
          (tab) => Boolean(tab.media.sequence) === Boolean(result.media.sequence) &&
            mediaSourceIdentity(tab.media.path) === mediaSourceIdentity(result.media.path),
        );
        if (existing) {
          retainedId = existing.id;
          if (result.media.sequence && result.media.fps !== existing.media.fps) requestedFps = result.media.fps;
          if (result.media.id !== existing.media.id) { operation.keepMedia(result.media.id); await desktop.releaseMedia(result.media.id); }
          opened = true;
          if (!requestedFps && existing.id === playerRef.current.getSnapshot().media?.id && playerRef.current.ready) { keptActive = true; return null; }
          return {
            media: existing.media,
            review: existing.review,
            position: existing.time,
          };
        }
        const position = result.position ?? await desktop.getPosition(result.media.id);
        const oldFps = result.reviewFps ?? result.media.fps;
        retimed = Boolean(result.media.sequence && oldFps !== result.media.fps);
        const session = options?.restore ? {
          ...result, review: options.restore.review, position: options.restore.time,
        } : {
          ...result,
          review: retimed ? retimeSequenceReview(result.review, oldFps, result.media.fps) : result.review,
          position: retimed ? position * oldFps / result.media.fps : position,
        };
        opened = true;
        return getPreferences && !options?.restore && !result.media.stillImage ? initialPlayback(session, await getPreferences()) : session;
      }, async () => {
        if (retainedId && !tabsRef.current.some(tab => tab.id === retainedId)) throw cancelledLoad();
        await beforeChange.current?.();
        rememberActive();
        if (options?.browseFrom && openedId && !retainedId) browsing.current = { from: options.browseFrom, to: openedId };
        if (openedId && !retainedId) closedIds.current.delete(openedId);
      });
      if (!ready) return keptActive && retainedId !== null && retainedId === playerRef.current.getSnapshot().media?.id && navigation === navigationVersion.current;
      if (options?.browseFrom && !retainedId) {
        if (playerRef.current.getSnapshot().media?.id !== openedId) return false;
        browsing.current = null;
        rememberActive(options.browseFrom);
      } else rememberActive();
      if (options?.insertionIndex !== undefined) {
        const id = playerRef.current.getSnapshot().media?.id;
        if (id) commit(insertTab(tabsRef.current, id, options.insertionIndex));
      }
      const targetFps = desiredFps?.value ?? requestedFps;
      if (opened && targetFps !== null && targetFps !== undefined && playerRef.current.media?.fps !== targetFps) await playerRef.current.setSequenceFps(targetFps);
      else if (opened && retimed) await playerRef.current.flushSession();
      const active = playerRef.current;
      const activeMedia = active.getSnapshot().media;
      // Folder navigation restores the previous transport state itself.
      if (!options?.browseFrom && navigation === navigationVersion.current && opened && !retainedId && activeMedia?.id === openedId && !activeMedia.stillImage && !active.getPendingLoad())
        await active.play().catch(active.report);
      return opened;
    },
    [rememberActive, commit, getPreferences],
  );
  const open = useCallback(() => load(operation => desktop.openMedia(operation.operationId)), [load]);
  const openInspection = useCallback(async (inspection: SequenceInspection | null, operation: LoadOperation, desiredFps: { value?: number }) => {
    if (!inspection) return null;
    const choice = await sequencePicker.request(inspection, { signal: operation.signal });
    operation.check();
    desiredFps.value = choice?.fps;
    return choice ? desktop.openSequence(inspection.id, choice.groupId, undefined, operation.operationId) : null;
  }, [sequencePicker.request, sequencePicker.choose]);
  const select = useCallback(
    async (id: string) => {
      navigationVersion.current++;
      const current = playerRef.current;
      if (current.media?.id === id && !current.pendingLoad && current.ready) return true;
      const tab = tabsRef.current.find((entry) => entry.id === id);
      if (tab)
        return current.load(async () => ({
          media: tab.media,
          review: tab.review,
          position: tab.time,
        }), async () => {
          if (!tabsRef.current.some(entry => entry.id === id)) throw cancelledLoad();
          await beforeChange.current?.();
          rememberActive();
        });
      return false;
    },
    [rememberActive],
  );
  const openPath = useCallback(
    (path: string, options?: OpenOptions) => { setFailedUrl(null);
      const asSequence = Boolean(options?.asSequence || options?.restore?.sequenceFps !== undefined);
      const existing = tabsRef.current.find(tab => Boolean(tab.media.sequence) === asSequence && mediaSourceIdentity(tab.media.path) === mediaSourceIdentity(path));
      if (existing && !options?.validate && !options?.restore) return select(existing.id);
      const desired = {}; return load(async operation => {
      // Browse targets are already known files. Only explicit sequences or
      // unclassified paths (including dropped folders) require inspection.
      const inspection = options?.browseFrom && !asSequence && isStillImagePath(path)
        ? null : await operation.wait(desktop.inspectSequence(path, operation.operationId, !asSequence));
      if (asSequence && !inspection) throw Error("The image sequence is unavailable.");
      if (!inspection) {try{return await desktop.openPath(path, operation.operationId,options?.useBrowserSession);}catch(reason){operation.check();if(/^https?:\/\//i.test(path))setFailedUrl(path);throw reason;}}
      if (inspection.suggestedGroupId) return desktop.openSequence(inspection.id, inspection.suggestedGroupId, options?.restore?.sequenceFps, operation.operationId);
      return openInspection(inspection, operation, desired);
    }, desired, options); },
    [load, openInspection, select],
  );
  const openSequence = useCallback(() => { const desired = {}; return load(async operation => openInspection(await operation.wait(desktop.inspectSequence(undefined, operation.operationId)), operation, desired), desired); }, [load, openInspection]);
  const openSequenceFolder = useCallback(() => { const desired = {}; return load(async operation => openInspection(await operation.wait(desktop.inspectSequenceFolder(operation.operationId)), operation, desired), desired); }, [load, openInspection]);
  const openDemo = useCallback(() => load(operation => desktop.makeDemo(operation.operationId)), [load]);
  const openInitial = useCallback(() => load(operation => initialMedia(operation.operationId)), [load]);
  const browse = useCallback(async (path: string) => {
    const before = playerRef.current.getSnapshot().media?.id;
    const playing = playerRef.current.playing;
    const navigation = navigationVersion.current + 1;
    const ready = await openPath(path, { browseFrom: before });
    if (!ready && before && navigationVersion.current === navigation &&
        browsing.current?.from === before && playerRef.current.getSnapshot().media?.id === browsing.current.to &&
        tabsRef.current.some(tab => tab.id === before)) {
      const restored = await select(before);
      if (restored && playing) await playerRef.current.play().catch(playerRef.current.report);
    }
    return ready;
  }, [openPath, select]);
  const folder = useFolderNavigation(player, browse);
  const close = useCallback(
    async (id: string, remember = true) => {
      const selected = playerRef.current;
      if (selected.getSnapshot().media?.id === id || selected.getPendingLoad()?.mediaId === id || browsing.current?.from === id) {
        navigationVersion.current++;
        selected.cancelLoad();
      }
      try {
        await operate(async () => {
        await beforeChange.current?.();
        await playerRef.current.flushSession();
        const current = playerRef.current;
        const activeId = current.getSnapshot().media?.id;
        if (activeId === id || current.getPendingLoad()?.mediaId === id) current.cancelLoad();
        rememberActive();
        const previous = tabsRef.current;
        const index = previous.findIndex((tab) => tab.id === id);
        if (index < 0) return;
        const tab = previous[index];
        const snapshot: ClosedTab = { path: tab.media.path, name: tab.name, review: structuredClone(tab.review), time: tab.time,
          ...(tab.media.sequence ? { sequenceFps: tab.media.fps } : {}) };
        if(remember){closedRef.current = [...closedRef.current, snapshot].slice(-20);setClosedTabs(closedRef.current);}
        closedIds.current.add(id);
        if (closedIds.current.size > 128) closedIds.current.delete(closedIds.current.values().next().value!);
        const remaining = previous.filter((tab) => tab.id !== id);
        commit(remaining);
        if (activeId && !remaining.some(tab => tab.id === activeId)) {
          const next = remaining[Math.min(index, remaining.length - 1)];
          if (next)
            void current.load(async () => ({
              media: next.media,
              review: next.review,
              position: next.time,
            }), () => { if (!tabsRef.current.some(tab => tab.id === next.id)) throw cancelledLoad(); });
          else await current.unload();
        }
        });
      } catch (reason) {
        playerRef.current.report(reason);
      }
    },
    [commit, rememberActive, operate],
  );
  /** Replace only the active document, keeping its snapshot until presentation succeeds. */
  const replaceActive=useCallback(async(open:()=>Promise<boolean|undefined>)=>{
    const before=playerRef.current.getSnapshot().media?.id,playing=playerRef.current.playing;
    const index=tabsRef.current.findIndex(tab=>tab.id===before),known=new Set(tabsRef.current.map(tab=>tab.id));
    const navigation=navigationVersion.current;
    const ready=await open();
    if(navigationVersion.current!==navigation+1)return false;
    const active=playerRef.current.getSnapshot().media?.id;
    if(!ready){
      if(before&&active!==before&&tabsRef.current.some(tab=>tab.id===before)){
        const restored=await select(before);
        if(active&&!known.has(active))await close(active,false);
        if(restored&&playing)await playerRef.current.play().catch(playerRef.current.report);
      }
      return false;
    }
    if(active&&before&&active!==before){
      await close(before);commit(insertTab(tabsRef.current,active,Math.max(0,index)));
    }
    return true;
  },[select,close,commit]);
  const replacePath=useCallback((path:string,validate?:(media:MediaInfo)=>void)=>replaceActive(()=>openPath(path,{validate})),[replaceActive,openPath]);
  const replaceWith=useCallback((media:MediaInfo)=>{
    const existing=tabsRef.current.find(tab=>tab.media.id===media.id);
    return existing?replaceActive(()=>select(existing.id)):replacePath(media.path);
  },[replaceActive,select,replacePath]);
  const restoreClosed = useCallback(async () => {
    const snapshot = closedRef.current.at(-1);
    if (!snapshot) return false;
    const existing = tabsRef.current.find(tab => Boolean(tab.media.sequence) === (snapshot.sequenceFps !== undefined) &&
      mediaSourceIdentity(tab.media.path) === mediaSourceIdentity(snapshot.path));
    const opened = existing ? await select(existing.id) : await openPath(snapshot.path, { restore: snapshot });
    if (opened && closedRef.current.at(-1) === snapshot) {
      closedRef.current = closedRef.current.slice(0, -1); setClosedTabs(closedRef.current);
    }
    return opened;
  }, [openPath, select]);
  const reorder = useCallback((ids: string[]) => commit(orderTabs(tabsRef.current, ids)), [commit]);
  const tabs = storedTabs.map((tab) =>
    player.media?.id === tab.id
      ? {
          ...tab,
          media: player.media,
          name: player.media.name,
          review: player.review,
          time: player.time,
        }
      : tab,
  );
  return {
    tabs,
    activeId: browsing.current && player.media?.id === browsing.current.to ? browsing.current.from : player.media?.id ?? null,
    open,
    openPath,replacePath,replaceWith,
    failedUrl,retryUrlWithBrowser:()=>failedUrl?openPath(failedUrl,{useBrowserSession:true}):Promise.resolve(false),
    openSequence,
    openSequenceFolder,
    sequencePicker,
    openDemo,
    openInitial,
    select,
    close,
    restoreClosed,
    canRestoreClosed: closedTabs.length > 0,
    reorder,
    recent,
    folder,
    busy: operations.busy,
  };
}
export type Tabs = ReturnType<typeof useTabs>;
