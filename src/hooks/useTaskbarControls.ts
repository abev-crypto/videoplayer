import { useEffect, useRef } from "react";
import { onTaskbarAction, updateTaskbarControls } from "../infrastructure/taskbar";
import type { Player } from "./usePlayer";
import type { FolderNavigation } from "./useFolderNavigation";
import type {useDesktopPreferences} from './useDesktopPreferences';

/** Only presentation is mirrored to Windows; the active player owns every action. */
export function useTaskbarControls(player: Player, folder?: FolderNavigation,preferences?:ReturnType<typeof useDesktopPreferences>) {
  const current = useRef({ player, folder,preferences });
  current.current = { player, folder,preferences };
  const enabled = Boolean(player.media && !player.media.stillImage && player.ready);
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void onTaskbarAction(action => {
      const { player: p, folder: navigation,preferences:windowPreferences } = current.current;
      if(action==='toggle-always-on-top'){if(!windowPreferences?.pending)void windowPreferences?.toggleAlwaysOnTop();return;}
      if (!p.media || !p.ready) return;
      if (action === "toggle-play" && !p.media.stillImage) p.togglePlay();
      else if (!p.busy && navigation && action === "previous-file") void navigation.openAdjacent(-1).catch(p.report);
      else if (!p.busy && navigation && action === "next-file") void navigation.openAdjacent(1).catch(p.report);
    }).then(dispose => {
      if (cancelled) dispose();
      else unlisten = dispose;
    }).catch(reason => current.current.player.report(reason));
    return () => { cancelled = true; unlisten?.(); };
  }, []);
  useEffect(() => {
    void updateTaskbarControls(enabled, player.playing, Boolean(!player.busy && folder?.previous), Boolean(!player.busy && folder?.next),preferences?.alwaysOnTop).catch(reason => current.current.player.report(reason));
  }, [enabled, player.playing, player.busy, folder?.previous?.path, folder?.next?.path,preferences?.alwaysOnTop]);
}
