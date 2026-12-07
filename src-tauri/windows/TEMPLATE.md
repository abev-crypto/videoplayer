# Windows installer template

`installer.nsi` is the official Tauri CLI 2.12.4 NSIS template, pinned alongside the existing CLI dependency. Source: [tauri-cli-v2.12.4](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.4/crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi). The upstream file SHA-256 is `d00089d3b1a2c4a30d7b6e098079100cb8f25e980f84d4515aca4597b95e967d`. Its MIT license is retained in `TAURI-LICENSE-MIT`.

The local changes preserve the established FRAME upgrade identity while displaying Videotape:

- `UPGRADEPRODUCTNAME` keeps the NSIS uninstall and manufacturer/product registry keys at their existing FRAME identities. New installations use `PRODUCTNAME` (Videotape) for the default folder; `RestorePreviousInstallLocation` reads the stable existing key afterward and preserves any previous install directory, including FRAME or a custom location.
- Display names, versions and newly created shortcuts use Tauri's `PRODUCTNAME`, Videotape.
- Three calls guard new shortcut destinations against overwriting an unrelated shortcut. The hook renames old FRAME links only after verifying their exact executable target.

The binary name, application identifier, registered-application key, ProgIDs, ownership markers and review/settings directories are unchanged. The upstream install/update/uninstall, WebView2 and explicit data-deletion behavior is otherwise preserved. `tests/branding.test.ts` restores these small changes in memory and verifies the upstream hash, so upgrading the pinned CLI/template requires deliberate review.
