import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invokeDesktop } from "../infrastructure/desktop";

type UpdateCheck =
  | { status: "current"; version: string }
  | { status: "later" }
  | { status: "accepted"; version: string };

export function useAppUpdates(notice: (message: string) => void, report: (reason: unknown) => void) {
  const enabled = isTauri();
  const checked = useRef(false);
  const pending = useRef(false);
  const installOnClose = useRef(false);
  const [action, setAction] = useState<"checking" | "downloading" | "installing" | null>(null);

  const reset = useCallback(() => {
    installOnClose.current = false;
    pending.current = false;
    setAction(null);
  }, []);

  const check = useCallback(async (manual: boolean) => {
    if (!enabled || pending.current) return;
    checked.current = true;
    pending.current = true;
    setAction("checking");
    let accepted = false;
    try {
      const update = await invokeDesktop<UpdateCheck>("check_for_update");
      if (update.status === "current" && manual) {
        notice(`No newer Windows update found. You’re using Videotape ${update.version}.`);
      }
      if (update.status !== "accepted") return;
      accepted = true;
      setAction("downloading");
      notice(`Downloading Videotape ${update.version}…`);
      await invokeDesktop("download_update");
      installOnClose.current = true;
      setAction("installing");
      await getCurrentWindow().close();
    } catch (reason) {
      installOnClose.current = false;
      if (manual || accepted) report(reason);
    } finally {
      if (!installOnClose.current) reset();
    }
  }, [enabled, notice, report, reset]);

  useEffect(() => {
    if (!enabled || import.meta.env.DEV) return;
    const timer = window.setTimeout(() => {
      if (!checked.current) void check(false);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [enabled, check]);

  const launchOnClose = useCallback(async () => {
    if (installOnClose.current) await invokeDesktop("launch_update");
  }, []);
  const cancelClose = useCallback(() => {
    if (installOnClose.current) reset();
  }, [reset]);

  return { enabled, action, check, launchOnClose, cancelClose };
}
