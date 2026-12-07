# Shared UI controls

Videotape 1.4.0. This inventory covers presentation primitives, numeric interaction contracts, feature owners, and the native disclosure exceptions.

## Presentation boundary

`src/components/Controls.tsx` and `controls.css` own the common size, spacing, typography, border, surface, focus, disabled, selected, and tooltip rules. Features supply a label, explicit role variant, value/range/default, and callbacks. Feature styles own placement, available width, media-coordinate geometry, and content rendering. Native decoding, persistence, and domain constraints stay outside these controls.

| Primitive | Purpose |
| --- | --- |
| `CommandButton` | One-shot action, with optional icon and shortcut |
| `ToggleButton` | Pressed action using the same button contract |
| `Choice` | Native accessible selection, with common appearance and no value tooltip |
| `TextField` | Text input; `numeric` variant uses tabular monospace digits |
| `TextArea` | Editable/copyable prose using the common input surface |
| `ColorField` | Native color chooser with the common compact frame |
| `ToggleField` | Checkbox semantics with a common rectangular switch |
| `RangeField` | Native range semantics; unfocused playback pointer geometry, ordinary Settings input |
| `DisclosureTrigger` | Shared native summary trigger with the owning focus policy |

`CommandButton` variants are explicit: `icon` (24px), `mini-icon` (18×16px timeline actions), `text`, `quiet`, `number` (tabular exact-value trigger), `menu` (full-width command row), `tab`, `swatch`, `handle` (drag geometry), and `content` (selectable document/media content). A feature may size/position a drag handle or media annotation without creating a second button interaction contract.

Button tooltips contain only the button name and shortcut. Choices, numeric editors, sliders, and blank chrome have no explanatory/value tooltips. I/O drag times and seek thumbnails remain explicit previews.

`ControlFocusProvider playback` owns the main player focus policy. Buttons, tabs, seek/I/O/range controls, choices, checkboxes, colors and disclosure triggers receive no DOM focus by mouse, drag or Tab. Browser mousedown and label activation are intercepted before focus; native select/color choices use `showPicker` without focusing the field. `RangeField` maps the current pointer to a raw bounded value and passes it to the owner callback, preserving the owner's snapping, gesture commit/cancel and disabled rules. This is independent of button selection, pressed state and annotation selection.

Explicit text/numeric inputs retain editing focus. Leaving an exact editor returns to the viewer without restoring focus to its trigger; newer editing intent still wins over delayed restoration. An annotation draft can preserve its input focus while its metadata HUD changes. `useMenuKeyboard` maintains logical highlighted items for an open popup without focusing commands or menu containers; opt-in popup Escape dismissal preserves drag/editor priority. Non-editor Tab/Shift+Tab reveal bars and target the viewer, so subsequent Space reaches playback. Native sequence modal initial focus targets its existing visible form context before `showModal`, never a select/button. Settings omits the playback policy and retains normal form focus and keyboard navigation.

Source-changing actions expose `data-source-change` so unfinished inline text is cancelled before changing documents. Async action rejection still stays with the action owner; focus policy does not change file/playback business behavior.

## Numeric contract

`NumericValue`, `NumericSlider`, and `WheelSelect` share `src/domain/numeric.ts` parsing, scaling, bounds, integer policy, modifier stepping, and owner-supplied `NumericSpec.defaultValue`. `magnet` remains a compatibility alias. Crossing a configured default stops at it once and continues on the next deliberate wheel step. Shift is 10× finer; Ctrl/Meta is 10× larger. Integer quantities always advance at least one whole unit.

The common editor opens on right-click, double-click, or keyboard activation/F2. Enter commits a valid draft; Escape or focus/context loss discards it. Middle-click invokes the owner's reset. Numeric sliders use one local pointer transaction and expose preview/commit/cancel callbacks, preserving feature-specific Undo and rollback rules.

Owners declare `displayDecimals` and `inputDecimals` separately from the canonical value; both are bounded to 0–6, with a three-decimal fallback and zero for integer quantities. Labels use only display precision. Opening an editor uses input precision, and Enter without editing preserves the original value without a write. Typed input must meet the declared precision; derived wheel/key drafts retain their canonical value instead of repeatedly parsing rounded text. Persistence, frame-sized stepping, and synchronization never read a rounded label.

Volume, Zoom, and opacity use integer percentages; annotation text/stroke sizes retain one decimal percentage, and Speed, FPS, and source-second fields retain meaningful fractional precision. Grid width uses two decimals. Zoom's owner reserves `Fit` for exactly 1× and shows `100%+` when a larger canonical value would round to 100%; the shared primitive does not change Fit thresholds. Long labels ellipsize inside their assigned width, while the editor retains the complete value at its declared input precision. Disabled controls reject wheel, key, pointer, and commit callbacks as well as native input.

| Setting owner | Unit / default | Boundaries |
| --- | --- | --- |
| Transport Speed | × / 1 | 0.05–8 |
| Transport seek step | seconds or frames / 5 | seconds 0.01–3600; frames 1–10000 |
| Viewer Zoom | percent / 100% | 100%–configured maximum |
| Maximum Zoom | percent / 1600% | 400%–6400% |
| Zoom step | percent / 25% | 1%–400% |
| Volume | percent / 100% | 0%–200% |
| Volume wheel step | percent / 5% | 0.1%–200% |
| In/Out wheel step | seconds / 1 | 0.001–3600 |
| Grid divisions | count / 3 | 2–32 |
| Grid line width | px / 1 | 0.25–6 |
| Sequence FPS | fps / 24 | 0.1–240 |
| Annotation duration | seconds / 3, or corresponding whole frames | Domain annotation-duration bounds |
| Annotation text size | normalized height / 0.035 | 0.005–0.25 |
| Pen stroke width | normalized width / 0.005 | 0.001–0.025 |
| Comparison offset | seconds / 0 | Source-duration bounds; frame-size steps |
| Comparison opacity | percent / 50% | 0%–100% |
| Window opacity | percent / 100% | 40%–100% |
| Screenshot counter digits | whole count / 3 | 1–8 |

Zoom is a geometry transform; raising its limit does not allocate a larger source texture. The interaction preference is persisted in `interaction_preferences.rs`; source view validation accepts the supported 64× ceiling. `useInteractionPreferences.loaded` prevents an early fallback preference from clamping a restored view before the persisted maximum arrives.

## Feature ownership inventory

| Surface | Owning modules |
| --- | --- |
| Main and Simple playback bars, lower Quality/FPS/Zoom | `TransportControls`, `VolumeControl`, `TimeControl`, `TimeDisplay`; `App` supplies one shared picture-settings group |
| Top actions and window opacity | `App`, `GridControl`, shared numeric controls |
| Settings and shortcuts | `SettingsWindow`, `InteractionSettings`, `ShortcutSettings`, `ScreenshotSettings` |
| File/recent/context menus and tabs | `MoreMenu`, `ContextMenu`, `useMenuKeyboard`, `TabsStrip`; tab domain owns order, thumbnail palette provider reuses decoded images |
| Review comments and marker editing | `ReviewPanel`, `MarkerEditor` |
| Annotation HUD/list/inline text/resize handles | `Annotations`, `AnnotationList`, `InlineAnnotationEditor`; annotation hooks and domain modules own edits |
| Comparison layout/composition/alignment/opacity/status | `Comparison`, bounded source chooser and `ComparisonSourceDetails`; comparison hooks and `domain/comparisonLayout.ts` own enabled state, coordinates, PiP resize bounds, synchronization, and offsets |
| Export/open/sequence dialogs | `App` and `SequencePicker` present dialogs; `useReviewIO`, loading hooks, and native commands coordinate operations |
| Seek and I/O | `Timeline`, `RangeSlider`; timeline/snapping/playback-range domains own coordinates and constraints |
| XY visible-range controls | `ViewportControls`; viewport-controls domain owns centering and edge resizing |
| Movable compact chrome and source information | `HudShell`, `useHudDrag`, `VideoInformation`; HUD domain owns placement, video-info domain formats reported native facts |
| Fullscreen/style/animation/view presentation | `usePlayerChrome`, chrome-presentation domain, native `window_commands`; `ViewPresentationProvider` shares the visual A/B transform |

Native `details` disclosure remains for window actions, Export & more, Comparison alignment/source details, and the annotation list. Their `DisclosureTrigger` preserves native open/close semantics while respecting the playback focus policy. Popup owners opt into Escape/leave dismissal as appropriate; Settings and modal editors keep their own lifecycle. Feature command rows and fields use the same common controls.

## Geometry and verification

Window and fullscreen Classic/Simple styles are independently persisted. Legacy fullscreen style inherits the previous window style; selecting a fullscreen style never rewrites the window setting. The actual native presentation selects that style and the independent bar-visibility policy. Fullscreen/maximize/restore requests serialize through `window_commands.rs`; dragging checks the actual owner window at both UI and native execution boundaries. Settings remains movable independently.

Bar animation selects Instant, Slide, or Fade without changing the shared shown/inert conditions. Reduced motion disables transitions. Optional smooth zoom is Off by default and uses one140ms A/B presentation clock; pointer targets, numeric labels and saved source views remain canonical and immediate, while the rendered geometry and native scene use the shared displayed view. New zoom input restarts from the currently displayed transform.

`VideoInformation` is hidden by default and starts at the upper-left. Settings selects which reported facts to show; filesystem creation time and recorded-date metadata remain distinct, and unknown FPS does not inherit the transport's fallback. The HUD uses the common move/reset/clamp contract.

Tab reorder paints a separate final-order overlay/insertion line without mutating the committed strip until release; external-file insertion uses its own preview. Thumbnail-derived tab colors reuse the first already-decoded seek thumbnail, average12×12 samples once per path/size/modified-time key and keep readable active/comparison state. Failed or absent thumbnails retain the usual tab appearance. Comparison source captions and the native option list stay bounded; the clamped info panel exposes full names and paths for selection/copy.

I/O endpoint hit boxes stay inside the window while source times remain exactly zero/duration. Display clamping does not alter the stored range. Main seek scrubbing reuses the same snap candidates, pixel tolerance, step preference, Shift bypass, half-open playback end, and Escape rollback as domain navigation.

External file hover preserves Classic's allocated header, picture, and lower-bar rows. Overlay-style headers reveal independently. `useMediaDropRouting` measures the visible tab strip/+ again after the header appears and uses the same hit test at commit; cancellation/outside hover clears the preview. The queue receives the resulting target and insertion index without owning DOM geometry.

Comparison On mounts the controls and empty/loading/error status independently of source availability; only decoding depends on a source. PiP corner resizing shares the layout preview/commit/cancel transaction and normalized viewport bounds. Native picture wrappers stay transparent so the compositor's PiP remains visible; the browser fallback owns its own backing. `mediaDisplayAspectRatio` supplies shared display geometry without changing source dimensions, and the native final compositor owns aspect fitting rather than an intermediate texture.

XY blank clicks center the visible interval without changing its width or Zoom. Edge drags resize; interior drags pan. Horizontal flipping reverses the displayed coordinate conversion. Fullscreen edge controls are hidden until edge hover/focus and remain visible during a gesture. Their full-viewport positioning container stays transparent; only the narrow lens has a translucent border/surface, without sampling or blur.

Export work exposes Cancel and Escape through `useReviewIO` and the shared cancellation dispatcher. The UI settles cancellation immediately; close waits for outstanding native operations to reap children and remove temporary files. Native export publication occurs after successful completion and a final cancellation check, preserving original media and pre-existing destinations on cancellation.

Focused acceptance: `focus-browser.mjs` records focusin events across actual Classic/Simple playback, comparison, pointer ranges, native choice pickers, exact editors, menus, Tab, Settings and native modal initial focus. `fullscreen-chrome-browser.mjs` covers independent fullscreen style and hiding.  `widgets-browser.mjs` covers actual normal/Simple Speed wheel behavior, async/keyboard/editor focus intent, XY centering/flipping, fullscreen hover/drag rollback, 16×/64× limits, transparent overlay bounds, I/O endpoints, seek snapping/bypass/rollback, and the half-open I/O end. `controls-browser.mjs` checks color controls, fixed-width volume values, reset/context behavior, and 760px one-row geometry. `numeric-browser.mjs` covers precision, untouched Enter, canonical frame steps, near-Fit labels, long values, and disabled input. `drop-routing-browser.mjs` and `comparison-browser.mjs` exercise their actual target/layout/status controls; `annotation-text-browser.mjs` checks that Undo removes obsolete selection handles. Existing interaction, interaction-steps, timeline, source-view, tabs, playback-range, loading, shortcuts, presentation, thumbnail, letterbox, and workspace browser tests cover their owning behavior.


