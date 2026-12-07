import type { UiPreferences, UiPreferencesPatch } from "../shared/contracts.ts";

/** A pending patch touches only its named fields; HUD moves merge by ID. */
export function applyUiPatch(value: UiPreferences, patch: UiPreferencesPatch): UiPreferences {
  const { hudUpdates, shortcutUpdates, ...fields } = patch;
  const next = { ...value, ...fields };
  if (hudUpdates) next.hudPositions = { ...next.hudPositions, ...hudUpdates };
  if(shortcutUpdates)next.shortcutBindings={...next.shortcutBindings,...shortcutUpdates};
  return next;
}
export const recoveryUiPatch:UiPreferencesPatch={windowOpacity:1,hudIdleOpacity:1,controlsStyle:'classic',fullscreenControlsStyle:'classic',barsVisibility:'always',simpleBarsVisibility:'hover',fullscreenBarsVisibility:'hover',hudPositions:{},floatingPosition:{x:.5,y:1}};
