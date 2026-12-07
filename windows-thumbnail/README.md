# Videotape Explorer thumbnail component

This Windows x64 Rust DLL is independent of the player. It implements
`IThumbnailProvider`, `IInitializeWithStream` and `IInitializeWithFile`, returning
an actual 32-bit `HBITMAP` decoded by an installed FFmpeg executable. It never
starts Videotape and contains no bundled browser, Node runtime or media engine.

The normal registration leaves Windows process isolation enabled. There is no
`DisableProcessIsolation` switch. Third-party thumbnail handlers and other Windows
handlers are retained. MOV alone may replace the known Windows Property Thumbnail
Handler (`{9DBD2C50-62AD-11D0-B806-00C04FD706EC}`), which cannot decode the reported
ProRes source. Its same-scope predecessor is backed up once and restored on
unregister only while the extension still points to Videotape. An inherited
handler is restored by removing that override. No extension default or
`UserChoice` is written; MP4 retains its existing Windows provider.

`src-tauri/src/shell_integration.rs` owns user registration and uninstall. The
unified installer calls its early `--register-machine-shell` /
`--unregister-machine-shell` entry points. Portable registration uses the
corresponding `--register-shell` / `--unregister-shell` entry points.
Default Apps capabilities are separate from thumbnail registration. Videotape only
opens the official Windows settings page; the user makes the default choice.

## Build and package

From the project root on Windows x64:

```
node scripts/thumbnail.mjs build --release
npm run package:windows
```

The unified installer is copied to `release/windows/Videotape-<version>-x64-setup.exe`.
A content-hashed provider DLL lives in `Explorer/` and discovers the same app-local
`tools/ffmpeg.exe` as the player. FFmpeg is also discovered during portable
registration and its absolute path is stored for Explorer, whose PATH may
predate an FFmpeg installation. The provider also reads the installed user/system
PATH when its inherited environment is stale. Missing FFmpeg fails extraction
gracefully. No user's FFmpeg executable is configured machine-wide.
The MSVC build uses the existing Windows `VCRUNTIME140.dll` runtime; the read-only
preflight verifies its presence on the target computer.

## Legacy optional system component

The separate `release/windows/FRAME-Explorer-Thumbnails-1.0.0-x64-setup.exe`
installs just the thumbnail COM component. Build it with
`node scripts/thumbnail-installer.mjs`. The normal player package now includes
the provider and shared tools in one installer.
It requires the normal Windows administrator confirmation, without adding a
certificate or changing trust, process isolation or user defaults.

Its complete installation scope is:

- `%ProgramFiles%\FRAME\Explorer\frame_thumbnail_provider.dll` and its uninstaller.
- Its reserved CLSID under 64-bit `HKLM\Software\Classes\CLSID\{67A06C3E-2AC9-4E59-9F06-1F1C76B28001}`.
- Its own `HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\FRAME.ExplorerThumbnails` entry.

The installer refuses foreign ownership or an existing Videotape component at a
different path. Uninstall checks both ownership and registered DLL path before
removing its class; changed registrations are preserved. Existing extension
handlers, extension defaults and UserChoice are never written by this package.
Explorer receives an association-change notification and is not restarted.

`powershell -NoProfile -File scripts/thumbnail-preflight.ps1` performs a read-only
inspection of the package, hash, ownership collisions and current decoder path.
It never starts the installer or requests elevation. The package is unsigned;
Windows displays its ordinary administrator confirmation when the user elects
to install it.

The player's existing Register file types action continues to manage only the
current user's capabilities/OpenWith and eligible thumbnail associations, with
the narrowly scoped Windows MOV exception described above. It
uses an installed, Videotape-owned machine component when available, avoiding an
app-folder class that would become stale when the player is moved. Removing the
player's registrations does not uninstall the separate system component.

## Limits and cache

Thumbnail dimensions are bounded to 1,024 pixels per axis. Larger Shell requests
are accepted and return an image within that cap; `cx` is a maximum bounding box,
not an exact required output size. Zero is rejected. FFmpeg is limited to
two decoder threads, a 12-second extraction deadline, an 8 MiB bitmap and a
64 MiB maximum individual decoder allocation. Only file/pipe protocols are
enabled. Usable absolute file streams use the original file. Otherwise
`mov_stream.rs` reads ISO-BMFF metadata and one indexed sync sample through the
caller-apartment `stream_input.rs` adapter and writes a standalone one-frame MOV.
It preserves codec descriptions, rotation, color metadata and pixel aspect;
the bitmap scale converts non-square pixels to square pixels. Limits are
16 MiB of metadata, 32 MiB per sample, 64 MiB read budget, 4,096 atoms per level
and a four-second read deadline. `stco`/`co64`, `stsc`, `stss`, `stsz` and `stts`
are validated with checked ranges. Fragmented/encrypted or otherwise unsupported
streams use the old whole-stream fallback only below its 512 MiB/four-second
limit. Large videos are not copied in full. Temporary inputs are removed on
return. Cache entries live under LocalAppDataLow and are keyed by
source identity/modification, requested size and FFmpeg path, with at most 128
entries or 64 MiB retained. Complete cache files are published atomically.
The v3 cache key separates the corrected aspect handling from older decoded
bitmaps; no global Explorer cache is deleted.

## MOV regression verification

`node scripts/test-mov-thumbnails.mjs` runs pure parser tests and direct COM
checks without changing any registration, defaults, isolation or Windows caches.
It covers H.264 MP4, ProRes MOV, rotated MOV and anamorphic MP4 through exclusive,
shared, actual Shell-provided `BHID_Stream`, and file initialization. Set
`FRAME_MOV_SOURCE` to include another read-only source; `--no-build` reuses the
current provider build.

On the reported 6,574,494,857-byte ProRes MOV, the old Windows association fails
with `0x8004B204` while MP4 succeeds. The old provider also rejected the Shell
stream because `Stat` supplies only a basename, then its 512 MiB copy guard fires.
The bounded excerpt path passes all four initializer modes. In the recorded run,
first uncached 397px extraction took178ms and subsequent stream extraction12ms;
the source's size and modification timestamp were unchanged. Rotated and
non-square-pixel fixtures pass in every mode. Results are under
`output/mov-thumbnails-1794494425193/`, with the baseline failures under
`output/mov-thumbnail-132/`.

The new installed association has not been applied to this PC during this run.
These checks prove the decoder with the actual Shell stream contract; Explorer
using the updated installed provider remains an update-installation check.

## Verification

`node scripts/test-shell.mjs` requires Videotape to be closed. It generates real
Unicode-path H.264 MP4, VP9 WebM, FFV1 MKV and FFV1 AVI fixtures, requests images
through the built DLL's COM interfaces, then through the Windows Shell image
factory using a temporary private extension. It checks dimensions and actual
pixel variation, rather than accepting an application/file icon. Temporary
registration cleans up even on extraction failure; existing defaults and
thumbnail providers are untouched. A failed default isolated Shell extraction
is a failed acceptance test, even if direct COM extraction succeeds.

`powershell -NoProfile -File scripts/test-shell-registration.ps1` verifies the
production executable's registration, quoted file-open command, installed
FFmpeg path, preservation of UserChoice/providers and uninstall cleanup. It
restores any pre-test FRAME registration.

The 2026-11-11 validation run passes all four default isolated Shell extractions
using the actual installed Program Files DLL with Videotape closed. Native stream,
exclusive-stream and file checks also pass. Requests of 1,280 and UINT_MAX produce
bounded 1,024×576 bitmaps; zero fails without allocating. An ordinary MPEG2 MXF
using Videotape and an H.264 MP4 using its existing Windows provider both display real
thumbnails in Explorer. `output/shell-verification/explorer-thumbnail-proof.jpg`
records the actual Explorer view. Before/after snapshots confirm all 18 existing
UserChoice/default settings and existing thumbnail providers are unchanged; only
previously unhandled FLV and MXF associations were claimed.

This PC's isolated host could not find the original per-user COM registration
(`0x80040154`); the user approved installation of the optional machine component.
Once installed, tracing identified an independent `E_INVALIDARG` failure: Windows
requested 1,280 pixels and the provider rejected values above its 1,024-pixel
allocation cap. Clamping the generated image, rather than rejecting the request,
resolved extraction. No system hive repair, process-isolation bypass or Explorer
restart was needed. In-process diagnostics remain available with
`FRAME_VERIFY_INPROC=1`, explicitly labeled and excluded from isolated acceptance.

## Windows references

- [Microsoft thumbnail-provider guidance](https://learn.microsoft.com/en-us/windows/win32/shell/building-thumbnail-providers)
- [Microsoft thumbnail process, sizing and registration](https://learn.microsoft.com/en-us/windows/win32/shell/thumbnail-providers)
- [Microsoft PowerToys per-user thumbnail registration](https://github.com/microsoft/PowerToys/blob/main/src/common/utils/registry.h)
- [Windows Default Apps settings URI](https://learn.microsoft.com/en-us/windows/uwp/launch-resume/launch-default-apps-settings)
