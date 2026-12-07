import {useEffect,useId,useRef} from 'react';

interface Options {open:boolean;enabled:boolean;regions():Array<HTMLElement|null>;onClose():void;onBack?():HTMLElement|null|undefined}
/** Explicit popup navigation has a logical active item; command buttons never need DOM focus. */
export function useMenuKeyboard(options:Options){
 const current=useRef(options);current.current=options;
 const active=useRef<HTMLButtonElement|null>(null),prefix=useId();
 useEffect(()=>{
  if(!options.enabled||!options.open)return;
  const allRegions=()=>current.current.regions().filter((region):region is HTMLElement=>Boolean(region));
  const regions=()=>allRegions().filter(region=>region.getClientRects().length);
  const buttons=(region:HTMLElement)=>Array.from(region.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(button=>button.getClientRects().length&&!button.closest('[hidden],[inert]'));
  const clear=()=>{for(const region of allRegions()){delete region.dataset.menuKeyboard;region.removeAttribute('aria-activedescendant');for(const button of region.querySelectorAll<HTMLButtonElement>('button'))delete button.dataset.menuActive;}};
  const mark=(button:HTMLButtonElement,region:HTMLElement)=>{
   clear();active.current=button;
   button.id||=`menu-item-${prefix}-${regions().indexOf(region)}-${buttons(region).indexOf(button)}`;
   button.dataset.menuActive='true';region.dataset.menuKeyboard='true';region.setAttribute('aria-activedescendant',button.id);
  };
  const key=(event:KeyboardEvent)=>{
   if(event.isComposing||event.ctrlKey||event.metaKey||event.altKey||event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
   const blocks=regions(),region=blocks.at(-1);if(!region)return;
   const entries=buttons(region),found=entries.indexOf(active.current!),index=Math.max(0,found),button=entries[index];
   if(event.key==='Escape'||event.key==='ArrowLeft'){
    const parent=current.current.onBack?.();
    if(parent){const owner=blocks.find(block=>block.contains(parent));if(owner)mark(parent as HTMLButtonElement,owner);}
    else current.current.onClose();
   }else if(event.key==='Tab')current.current.onClose();
   else if(!entries.length)return;
   else if(event.key==='ArrowDown')mark(entries[found<0?0:(index+1)%entries.length],region);
   else if(event.key==='ArrowUp')mark(entries[found<0?entries.length-1:(index-1+entries.length)%entries.length],region);
   else if(event.key==='Home')mark(entries[0],region);
   else if(event.key==='End')mark(entries.at(-1)!,region);
   else if(event.key==='Enter'||event.key===' '||event.key==='ArrowRight'&&button.getAttribute('aria-haspopup')==='menu'){
    button.click();requestAnimationFrame(()=>{const child=regions().at(-1),first=child&&buttons(child)[0];if(child&&child!==region&&first)mark(first,child);});
   }else return;
   event.preventDefault();event.stopPropagation();
  };
  const pointer=(event:PointerEvent)=>{clear();const button=event.target instanceof Element?event.target.closest<HTMLButtonElement>('button:not(:disabled)'):null;if(button&&regions().some(region=>region.contains(button)))active.current=button;};
  window.addEventListener('keydown',key,true);window.addEventListener('pointermove',pointer,true);window.addEventListener('pointerdown',pointer,true);
  return()=>{clear();active.current=null;window.removeEventListener('keydown',key,true);window.removeEventListener('pointermove',pointer,true);window.removeEventListener('pointerdown',pointer,true);};
 },[options.enabled,options.open,prefix]);
}
