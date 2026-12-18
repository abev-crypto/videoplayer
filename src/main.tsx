import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { SettingsWindow } from "./components/SettingsWindow";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./styles.css";
import { WorkspacePanel } from "./components/WorkspaceDock";
import "./components/workspace.css";

const view = isTauri() ? getCurrentWindow().label : new URLSearchParams(location.search).get("view");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {view === "settings" ? <SettingsWindow/> : view === "explorer" || view === "canvas" ? <WorkspacePanel view={view}/> : <App/>}
  </React.StrictMode>,
);
