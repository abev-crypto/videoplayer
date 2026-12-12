import {CommandButton,useControlFocus} from './Controls';
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import type { IconName } from "./Icon";
import type { Point } from "../domain/geometry";
import {usePopupDismiss} from '../hooks/usePopupDismiss';
import {useMenuKeyboard} from '../hooks/useMenuKeyboard';
import {useHudMenuActivity} from './HudActivity';

export interface ContextMenuItem {
  label: string;
  icon: IconName;
  iconClassName?: string;
  action?: () => void;
  children?: ContextMenuItem[];
  disabled?: boolean;
  checked?: boolean;
  keepOpen?: boolean;
  shortcut?: string;
  sourceChange?:boolean;
}

export function ContextMenu({ at, items, onClose, portalRoot, label="Video actions" }: {
  at: Point;
  items: ContextMenuItem[];
  onClose: () => void;
  portalRoot?: Element | null;
  label?: string;
}) {
  useHudMenuActivity();
  const {playback,target}=useControlFocus(),viewer=useRef(target);viewer.current=target;
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(at);
  const childMenu=useRef<HTMLDivElement>(null),parentButton=useRef<HTMLButtonElement|null>(null);
  const [childLabel,setChildLabel]=useState<string|null>(null),[childPosition,setChildPosition]=useState(at);
  const child=items.find(item=>item.label===childLabel);
  usePopupDismiss({open:true,regions:()=>[menu.current,childMenu.current],onClose});
  useMenuKeyboard({enabled:playback,open:true,regions:()=>[menu.current,childMenu.current],onClose,onBack:()=>{if(!childLabel)return;setChildLabel(null);return parentButton.current;}});
  useLayoutEffect(()=>{
    if(!child||!childMenu.current||!menu.current)return;
    const parent=parentButton.current?.getBoundingClientRect(),root=menu.current.getBoundingClientRect(),box=childMenu.current.getBoundingClientRect();
    const left=root.right+box.width<=innerWidth-6?root.right-1:root.left-box.width+1;
    setChildPosition({x:Math.max(6,Math.min(left,innerWidth-box.width-6)),y:Math.max(6,Math.min(parent?.top??root.top,innerHeight-box.height-6))});
  },[childLabel,position.x,position.y]);
  useLayoutEffect(() => {
    const element = menu.current!;
    const previous = document.activeElement;
    const bounds = element.getBoundingClientRect();
    setPosition({
      x: Math.max(6, Math.min(at.x, innerWidth - bounds.width - 6)),
      y: Math.max(6, Math.min(at.y, innerHeight - bounds.height - 6)),
    });
    if(!playback)element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    else if(previous instanceof Element&&previous.matches('input,textarea,[contenteditable="true"]'))viewer.current?.()?.focus({preventScroll:true});
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.contains(event.target)&&!childMenu.current?.contains(event.target)) onClose();
    };
    const close = () => onClose();
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      if (!playback&&element.contains(document.activeElement) && previous instanceof HTMLElement) previous.focus();
    };
  }, [at, onClose,playback]);
  const select=(item:ContextMenuItem)=>{if(!item.keepOpen)onClose();return item.action?.();};
  return createPortal(<Fragment>
    <div ref={menu} className="frame-context-menu" role="menu" aria-label={label}
      style={{ left: position.x, top: position.y }}
      onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        if(playback)return;
        const controls = Array.from(menu.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const index = controls.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "Escape" || event.key === "Tab") onClose();
        else if(event.key==='ArrowRight'){const item=items.find(value=>value.label===(document.activeElement as HTMLElement)?.dataset.contextKey);if(!item?.children)return;setChildLabel(item.label);if(!playback)requestAnimationFrame(()=>childMenu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus());}
        else if (event.key === "ArrowDown") controls[(index + 1) % controls.length]?.focus();
        else if (event.key === "ArrowUp") controls[(index - 1 + controls.length) % controls.length]?.focus();
        else if (event.key === "Home") controls[0]?.focus();
        else if (event.key === "End") controls.at(-1)?.focus();
        else return;
        event.preventDefault(); event.stopPropagation();
      }}>
      {items.map(item => <CommandButton variant="menu" label={item.label} data-source-change={item.sourceChange||undefined} shortcut={item.shortcut} retainFocus={Boolean(item.children)} key={item.label} type="button" role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
        data-context-key={item.label}
        aria-checked={item.checked} disabled={item.disabled}
        aria-haspopup={item.children?'menu':undefined} aria-expanded={item.children?childLabel===item.label:undefined}
        onPointerEnter={event=>{parentButton.current=event.currentTarget;setChildLabel(item.children?item.label:null);}}
        onFocus={event=>{parentButton.current=event.currentTarget;}}
        onClick={event=>{if(item.children){parentButton.current=event.currentTarget;setChildLabel(item.label);}else return select(item);}}>
        <Icon name={item.icon} size={15} className={item.iconClassName}/><span>{item.label}</span>
        {item.shortcut && <kbd>{item.shortcut}</kbd>}
        {item.checked && <Icon name="check" size={13}/>}
        {item.children&&<Icon name="chevron" size={12}/>}
      </CommandButton>)}
    </div>
    {child&&<div ref={childMenu} className="frame-context-menu context-submenu" role="menu" aria-label={child.label} style={{left:childPosition.x,top:childPosition.y}} onContextMenu={event=>event.preventDefault()}
      onKeyDown={event=>{if(playback)return;const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')),index=buttons.indexOf(document.activeElement as HTMLButtonElement);
        if(event.key==='Escape'||event.key==='ArrowLeft'){setChildLabel(null);if(!playback)parentButton.current?.focus();}
        else if(event.key==='ArrowDown')buttons[(index+1)%buttons.length]?.focus();else if(event.key==='ArrowUp')buttons[(index-1+buttons.length)%buttons.length]?.focus();else if(event.key==='Home')buttons[0]?.focus();else if(event.key==='End')buttons.at(-1)?.focus();else return;event.preventDefault();event.stopPropagation();}}>
      {child.children?.map(item=><CommandButton variant="menu" label={item.label} data-source-change={item.sourceChange||undefined} shortcut={item.shortcut} key={item.label} role={item.checked===undefined?'menuitem':'menuitemcheckbox'} aria-checked={item.checked} disabled={item.disabled} onClick={()=>select(item)}><Icon name={item.icon} size={15} className={item.iconClassName}/><span>{item.label}</span>{item.checked&&<Icon name="check" size={13}/>}</CommandButton>)}
    </div>}
    </Fragment>, portalRoot ?? document.body,
  );
}
