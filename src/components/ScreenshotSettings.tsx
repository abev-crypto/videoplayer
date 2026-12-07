import {TextField,CommandButton,Choice} from './Controls';
import { useCallback, useEffect, useState } from "react";
import type { ScreenshotToken } from "../shared/contracts";
import { useScreenshotPreferences } from "../hooks/useScreenshotPreferences";
import { defaultScreenshotPreferences, screenshotName, screenshotPreview, screenshotTokens } from "../domain/screenshotNaming";
import { desktop } from "../infrastructure/desktop";
import "./screenshot-settings.css";
import {NumericSlider} from './NumericSlider';

interface Props { registerFlush?(flush: () => Promise<void>): () => void }
export function ScreenshotSettings({ registerFlush }: Props) {
  const [error, setError] = useState("");
  const report = useCallback((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)), []);
  const preferences = useScreenshotPreferences(report), { value, loaded, update } = preferences;
  useEffect(() => registerFlush?.(preferences.flush), [registerFlush, preferences.flush]);
  const move = (index: number, delta: number) => { const tokens = [...value.tokens]; [tokens[index], tokens[index + delta]] = [tokens[index + delta], tokens[index]]; update({ tokens }); };
  const preview = screenshotPreview(screenshotName(value, { source: "Shot0012.png", sequence: "Shot", time: 12.345, frame: 370 }));
  return <section className="screenshot-settings" aria-label="Screenshot settings">
    <h2>Screenshots</h2>
    <div className="settings-row screenshot-folder"><span>Default folder<span className="setting-note">Save dialog starts here. Direct save uses this folder.</span></span><div><TextField aria-label="Screenshot folder" readOnly value={value.folder ?? ""} placeholder="No folder selected"/><CommandButton label="Browse…" className="settings-action" disabled={!loaded} onClick={() => void desktop.pickScreenshotFolder().then(folder => { if (folder) update({ folder }); }).catch(report)}>Browse…</CommandButton><CommandButton label="Clear" className="settings-action" disabled={!loaded || !value.folder} onClick={() => update({ folder: null })}>Clear</CommandButton></div></div>
    <div className="screenshot-parts" aria-label="Filename parts">
      {value.tokens.map((token, index) => <div key={token} className="screenshot-part"><span>{index + 1}</span><Choice aria-label={`Filename part ${index + 1}`} value={token} disabled={!loaded} onChange={event => update({ tokens: value.tokens.map((value, item) => item === index ? event.target.value as ScreenshotToken : value) })}>
        {screenshotTokens.filter(option => option.id === token || !value.tokens.includes(option.id)).map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </Choice><CommandButton label={`Move filename part ${index + 1} earlier`} aria-label={`Move filename part ${index + 1} earlier`} disabled={!loaded || index === 0} onClick={() => move(index, -1)}>↑</CommandButton><CommandButton label={`Move filename part ${index + 1} later`} aria-label={`Move filename part ${index + 1} later`} disabled={!loaded || index === value.tokens.length - 1} onClick={() => move(index, 1)}>↓</CommandButton><CommandButton label={`Remove filename part ${index + 1}`} aria-label={`Remove filename part ${index + 1}`} disabled={!loaded || value.tokens.length === 1} onClick={() => update({ tokens: value.tokens.filter((_, item) => item !== index) })}>×</CommandButton></div>)}
      <Choice aria-label="Add filename part" value="" disabled={!loaded || value.tokens.length === screenshotTokens.length} onChange={event => update({ tokens: [...value.tokens, event.target.value as ScreenshotToken] })}><option value="">Add filename part…</option>{screenshotTokens.filter(option => !value.tokens.includes(option.id)).map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</Choice>
    </div>
    <label className="settings-row"><span>Separator</span><Choice aria-label="Screenshot separator" disabled={!loaded} value={value.separator} onChange={event => update({ separator: event.target.value as typeof value.separator })}>{[["_", "Underscore"], ["-", "Hyphen"], [" ", "Space"], [".", "Dot"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Choice></label>
    <div className="settings-row"><span>Counter digits</span><NumericSlider label="Screenshot counter digits" disabled={!loaded} value={value.counterDigits} spec={{min:1,max:8,step:1,integer:true,defaultValue:defaultScreenshotPreferences.counterDigits}} onChange={counterDigits=>update({counterDigits})} onReset={()=>update({counterDigits:defaultScreenshotPreferences.counterDigits})}/></div>
    <output className="screenshot-preview" aria-label="Screenshot filename preview">{preview}</output>
    <p className="settings-hint">Save date/time is the capture date/time. Video time and zero-based Source frame use the original source position. For image sequences, Source filename is the current image and Sequence name is the group name; videos omit Sequence name. Existing files receive an unused counter.</p>
    <CommandButton label="Reset naming" className="settings-action" disabled={!loaded} onClick={() => update({ ...defaultScreenshotPreferences, folder: value.folder })}>Reset naming</CommandButton>
    {error && <p role="status">{error}</p>}
  </section>;
}
