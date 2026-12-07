import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { SettingsWindow } from "./components/SettingsWindow";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {(isTauri()?getCurrentWindow().label==='settings':new URLSearchParams(location.search).get('view')==='settings')?<SettingsWindow/>:<App/>}
  </React.StrictMode>,
);
