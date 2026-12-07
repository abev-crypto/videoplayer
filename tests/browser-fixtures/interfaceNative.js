import { normalizeUiPreferences } from "/src/domain/chromePreferences.ts";
import { applyUiPatch, recoveryUiPatch } from "/src/domain/uiPreferences.ts";

/** One browser-context native boundary, shared by the actual player/Settings windows. */
export function installInterfaceNative(desktop, storageKey = "prefs") {
  const settings = new URLSearchParams(location.search).get("view") === "settings";
  const inherited = settings && window.opener?.__fixturePreferences;
  const server = inherited || {
    owner: window, value: normalizeUiPreferences(window.prefs || {}), revision: 0, listeners: new Set(), settings: null,
    snapshot() { return structuredClone({ revision: this.revision, preferences: this.value }); },
    publish() {
      for (const item of this.listeners) {
        if (item.window.closed) { this.listeners.delete(item); continue; }
        item.window.prefs = structuredClone(this.value); item.callback(this.snapshot());
      }
    },
    async patch(patch) {
      const owner = this.owner;
      if (owner.holdSave) await new Promise(resolve => owner.releaseSave = resolve);
      if (owner.failSave) { owner.failSave = false; throw new Error("Fixture settings save failed"); }
      this.value = normalizeUiPreferences(applyUiPatch(this.value, patch)); this.revision++;
      owner.prefs = structuredClone(this.value); owner.localStorage.setItem(storageKey, JSON.stringify(this.value));
      (owner.calls.saved || owner.calls.prefs || (owner.calls.saved = [])).push(structuredClone(this.value));
      this.publish(); return this.snapshot();
    },
  };
  window.__fixturePreferences = server; window.prefs = structuredClone(server.value);
  server.interaction ??= { revision: 0, preferences: JSON.parse(server.owner.localStorage.getItem(`${storageKey}-interaction`) || 'null') || { zoomStep: .25, seekStep: 5, seekUnit: "seconds" } };
  server.screenshots ??= JSON.parse(server.owner.localStorage.getItem(`${storageKey}-screenshots`) || 'null') || { folder: null, tokens: ["source", "sourceTime"], separator: "_", counterDigits: 3 };
  const internals = window.__TAURI_INTERNALS__, original = internals.invoke;
  if (settings) { internals.metadata.currentWindow.label = "settings"; internals.metadata.currentWebview.label = "settings"; }
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ ??= { unregisterListener() {} };
  internals.invoke = async (command, args) => {
    if (command === "plugin:window|start_dragging") { server.owner.calls.windowDrags = (server.owner.calls.windowDrags || 0) + 1; return; }
    if(command === "plugin:window|is_fullscreen")return Boolean(server.owner.fullscreen);
    if(command === "plugin:window|is_maximized")return Boolean(server.owner.maximized);
    if(command === "drag_player_window"){
      if(!settings&&server.owner.fullscreen)return false;
      if(settings)server.owner.calls.settingsWindowDrags=(server.owner.calls.settingsWindowDrags||0)+1;
      else server.owner.calls.windowDrags=(server.owner.calls.windowDrags||0)+1;
      return true;
    }
    if(command === "player_window_action"){
      const run=()=>{
        const owner=server.owner;
        (owner.calls.windowActions??=[]).push(args.action);
        const exit=()=>{if(owner.fullscreen){owner.fullscreen=false;owner.maximized=server.beforeFullscreenMaximized??false;}};
        if(args.action==='toggleFullscreen'){
          if(owner.fullscreen)exit();
          else{server.beforeFullscreenMaximized=Boolean(owner.maximized);owner.maximized=false;owner.fullscreen=true;}
        }else if(args.action==='exitFullscreen')exit();
        else if(args.action==='toggleMaximize'){exit();owner.maximized=!owner.maximized;}
        else if(args.action==='restore'){exit();owner.maximized=false;}
        const state={maximized:Boolean(owner.maximized),fullscreen:Boolean(owner.fullscreen)};
        owner.emit('player-window-presentation',state);owner.emit('tauri://resize',{});return state;
      };
      const operation=(server.windowQueue??Promise.resolve()).then(run);
      server.windowQueue=operation.catch(()=>{});return operation;
    }
    if (command === "get_interaction_preferences") return structuredClone(server.interaction);
    if (command === "patch_interaction_preferences") {
      server.interaction = { revision: server.interaction.revision + 1, preferences: { ...server.interaction.preferences, ...args.patch } };
      server.owner.localStorage.setItem(`${storageKey}-interaction`, JSON.stringify(server.interaction.preferences));
      for (const item of server.listeners) if (!item.window.closed) item.window.emit("interaction-preferences-changed", structuredClone(server.interaction));
      return structuredClone(server.interaction);
    }
    if (command === "settings_window_is_open") return Boolean(server.settings && !server.settings.closed);
    if (command === "open_settings") {
      if (server.settings && !server.settings.closed) { server.settings.emit("settings-section", args.section); server.settings.focus(); }
      else { const url = new URL(location.href); url.searchParams.set("view", "settings"); url.searchParams.set("section", args.section); server.settings = window.open(url.href, "fixture-settings", "width=700,height=650"); }
      server.owner.emit("settings-window-state", true); return;
    }
    if (command === "plugin:window|close") { window.emit("tauri://close-requested", {}); return; }
    if (command === "plugin:window|destroy") {
      window.destroyed = true;
      if (settings) { server.settings = null; server.owner.emit("settings-window-state", false); window.close(); }
      return;
    }
    if (command === "plugin:event|unlisten") { window.listeners[args.event] = (window.listeners[args.event] || []).filter(id => id !== args.eventId); return; }
    return original(command, args);
  };
  Object.assign(desktop, {
    getUiPreferencesSnapshot: async () => server.snapshot(),
    patchUiPreferences: patch => server.patch(patch),
    recoverUiPreferences: async () => { const value = await server.patch(recoveryUiPatch); for (const item of server.listeners) item.window.emit("interface-recovery", {}); return value; },
    onUiPreferences: async callback => { const item = { window, callback }; server.listeners.add(item); return () => server.listeners.delete(item); },
    getScreenshotPreferences: async () => structuredClone(server.screenshots),
    setScreenshotPreferences: async value => { if (server.owner.holdScreenshotSave) await new Promise(resolve => server.owner.releaseScreenshotSave = resolve); if (server.owner.failScreenshotSave) { server.owner.failScreenshotSave = false; throw new Error("Fixture screenshot save failed"); } server.screenshots = structuredClone(value); server.owner.localStorage.setItem(`${storageKey}-screenshots`, JSON.stringify(value)); return structuredClone(value); },
    pickScreenshotFolder: async () => "C:/Screenshots",
    screenshotContext: async request => ({ source: window.registry?.[request.mediaId]?.name || `${request.mediaId}.mp4`, sequence: null, time: request.time, frame: Math.floor(request.time * 30) }),
    saveScreenshot: async (request, name, direct) => { (server.owner.calls.screenshots ??= []).push({ request, name, direct }); return direct ? "C:/Screenshots/frame.png" : "C:/Chosen/frame.png"; },
  });
  return settings;
}
