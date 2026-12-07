@echo off
cd /d "%~dp0"
if exist "src-tauri\target\release\frame-review-player.exe" (
    start "" "src-tauri\target\release\frame-review-player.exe" %*
) else (
    call npm.cmd run dev
)
