import {useEffect} from 'react';
import {usePerformancePreferences} from '../hooks/usePerformanceSettings';
import {defaultPerformance} from '../infrastructure/performance';
import {Choice,CommandButton,ToggleField} from './Controls';
import {NumericSlider} from './NumericSlider';
export function PerformanceSettings({registerFlush,report}:{registerFlush:(flush:()=>Promise<void>)=>()=>void;report:(reason:unknown)=>void}){
  const settings=usePerformancePreferences(report),p=settings.value.preferences,a=settings.value.allocation;
  useEffect(()=>registerFlush(settings.flush),[registerFlush,settings.flush]);
  return <section aria-label="Playback performance">
    <h2>Playback performance</h2>
    <label className="settings-row"><span>Cache mode</span><Choice aria-label="Cache mode" value={p.mode} onChange={e=>settings.update({mode:e.target.value as typeof p.mode})}><option value="auto">Automatic</option><option value="manual">Manual</option></Choice></label>
    <div className="settings-row"><span>Cache budget<span className="setting-note">Shared by A / B / C / D, sequences and thumbnails</span></span><NumericSlider label="Cache budget" value={p.cacheMiB} spec={{min:512,max:16384,step:256,integer:true,unit:" MiB"}} onChange={cacheMiB=>settings.update({cacheMiB})}/></div>
    {p.mode==='manual'&&<>
      <div className="settings-row"><span>Read ahead</span><NumericSlider label="Read ahead" value={p.aheadSeconds} spec={{min:0,max:30,step:1,integer:true,unit:" s"}} onChange={aheadSeconds=>settings.update({aheadSeconds})}/></div>
      <div className="settings-row"><span>Decoder threads<span className="setting-note">0 = automatic</span></span><NumericSlider label="Decoder threads" value={p.decoderThreads} spec={{min:0,max:64,step:1,integer:true}} onChange={decoderThreads=>settings.update({decoderThreads})}/></div>
    </>}
    <label className="settings-row"><span>Show buffered ranges</span><ToggleField label="Show buffered ranges" checked={p.showBuffered} onChange={showBuffered=>settings.update({showBuffered})}/></label>
    <p className="settings-hint">Video cache pool: up to {4*(a.packetMiB+a.reverseMiB)} MiB. Each video reserves {a.packetMiB+a.reverseMiB} MiB; cached videos share unused slots for retained history. Adding or closing videos redistributes history without reloading them. Automatic ProRes can predecode up to 3 frames within this budget. Per sequence: {a.sequenceMiB} MiB. Thumbnails: {a.thumbnailMiB} MiB shared. These are cache ceilings, not measured usage or a process memory limit. Decoder scratch, image uploads, render targets and drivers are separate.</p>
    <p className="settings-hint">Budgets and decoding changes apply on the next source load. Range visibility changes immediately. Timeline: A is the upper blue line, B the lower rose line. Solid = packets, dashed = decoded images, dotted = browser buffer. Automatic reads ahead up to 30 seconds for MOV / ProRes, within the byte budget, and keeps recent packets for seeks and loops. Playback starts without waiting for that target. Small budgets can limit large-GOP reverse playback.</p>
    <CommandButton label="Restore performance defaults" className="settings-action" onClick={()=>settings.update(defaultPerformance.preferences)}>Restore defaults</CommandButton>
  </section>;
}
