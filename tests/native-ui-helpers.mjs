/** UI-level helpers shared by exclusive native acceptance scripts. */
export const nativeInvoke=(page,command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});

export async function confirmNativeSequence(page) {
  const picker = page.getByRole("dialog", { name: "Open image sequence", exact: true });
  await picker.getByRole("button", { name: "Open", exact: true }).click();
  await picker.waitFor({ state: "detached" });
}

export async function revealNativeHeader(page){
  await page.mouse.move(12,2);
  await page.waitForFunction(()=>document.querySelector('.app')?.classList.contains('header-visible'));
}

export async function chooseNativeChrome(page,label){
  await revealNativeHeader(page);
  await page.getByRole('button',{name:'Random accent color',exact:true}).click({button:'right'});
  const menu=page.locator('.frame-context-menu').last();
  await menu.getByRole(label==='Reset overlay positions'?'menuitem':'menuitemcheckbox',{name:label,exact:true}).click();
}

export async function setNativeEffects(page,browser,enabled){
  const initial=(await nativeInvoke(page,'get_ui_preferences')).visualEffects;
  await nativeInvoke(page,'open_settings',{section:'appearance'});
  let settings;
  for(let index=0;index<100&&!settings;index++){
    for(const candidate of browser.contexts().flatMap(context=>context.pages())){
      if(candidate!==page&&!candidate.isClosed()&&await candidate.locator('.settings-window').count().catch(()=>0)){settings=candidate;break;}
    }
    if(!settings)await new Promise(resolve=>setTimeout(resolve,50));
  }
  if(!settings)throw Error('The native settings window did not open.');
  await settings.waitForFunction(initial=>document.querySelector('input[aria-label="Visual effects"]')?.checked===initial,initial);
  await settings.getByRole('checkbox',{name:'Visual effects',exact:true}).setChecked(enabled);
  await settings.getByRole('button',{name:'Close settings',exact:true}).click();
  await page.waitForFunction(enabled=>document.querySelector('.app')?.classList.contains(enabled?'has-effects':'effects-off'),enabled);
}

export async function chooseNativeComparison(page,value){
  await revealNativeHeader(page);
  if(!await page.locator('.comparison-controls').count())await page.getByRole('button',{name:'Comparison',exact:true}).click();
  const composite=['overlay','wipe','difference'].includes(value);
  const toggle=page.locator('.comparison-controls').getByRole('button',{name:composite?'Comparison composition':'Comparison layout',exact:true});
  await toggle.click({button:'right'});
  const menu=page.getByRole('menu',{name:composite?'Comparison composition':'Comparison layouts',exact:true});
  const theme=await menu.evaluate(menu=>{const app=document.querySelector('.app');return{owned:Boolean(menu.closest('.app')),accent:getComputedStyle(menu).getPropertyValue('--accent'),expected:getComputedStyle(app).getPropertyValue('--accent'),effectsOff:app.classList.contains('effects-off'),blur:getComputedStyle(menu).backdropFilter}});
  if(!theme.owned||theme.accent!==theme.expected||theme.effectsOff&&theme.blur!=='none')throw Error('Comparison popup did not inherit the App theme/effects state: '+JSON.stringify(theme));
  await menu.getByRole('menuitemcheckbox',{name:({overlay:'Overlay',wipe:'Wipe',difference:'Difference',split:'Side by side',vertical:'Stacked',pip:'Picture in picture'})[value],exact:true}).click();
  if(await toggle.getAttribute('aria-pressed')!=='true')await toggle.click();
  await page.locator(`.comparison.is-${value}`).waitFor();
}

export async function setNativeComparisonOffset(page,value,keepOpen=false){
  const details=page.locator('.comparison-alignment');
  if(!await details.evaluate(element=>element.open))await details.locator('summary').click();
  await page.getByRole('button',{name:'Enter exact Comparison time offset (seconds)',exact:true}).click({button:'right'});
  const input=page.getByRole('textbox',{name:'Comparison time offset (seconds) value',exact:true});
  await input.fill(String(value));await input.press('Enter');
  if(!keepOpen&&await details.evaluate(element=>element.open))await details.locator('summary').click();
}

export const testUiDefaults={controlsStyle:'classic',fullscreenControlsStyle:'classic',chromeAnimation:'none',smoothZoom:false,videoInfoEnabled:false,barsVisibility:'always',simpleBarsVisibility:'always',fullscreenBarsVisibility:'hover',timeDisplay:'timecode',visualEffects:true,windowOpacity:1,hudPositions:{},shortcutBindings:{}};
export async function resetNativeInputs(page){
  const snapshot=await nativeInvoke(page,'get_interaction_preferences');
  await nativeInvoke(page,'patch_interaction_preferences',{patch:{zoomStep:.25,seekStep:5,seekUnit:'seconds',wheelSeekStep:5,volumeWheelStep:.05,ioWheelStep:1}});
  return snapshot.preferences;
}
export const restoreNativeInputs=(page,preferences)=>preferences?nativeInvoke(page,'patch_interaction_preferences',{patch:preferences}):Promise.resolve();

export async function playbackInterval(page){
  return page.locator('.io-range-slider').evaluate(element=>({start:Number(element.dataset.start),end:Number(element.dataset.end)}));
}
