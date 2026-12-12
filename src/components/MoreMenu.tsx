import {CommandButton,DisclosureTrigger,useControlFocus} from './Controls';
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./Icon";
import {usePopupDismiss} from '../hooks/usePopupDismiss';
import {useMenuKeyboard} from '../hooks/useMenuKeyboard';

export interface MoreMenuItem {
  label: string;
  icon: IconName;
  action?: () => void;
  children?: MoreMenuItem[];
  disabled?: boolean;
  checked?: boolean;
  shortcut?: string;
  buttonName?:string;
  sourceChange?:boolean;
}

/** One compact popup, with one level of named groups instead of a scrolling command list. */
export function MoreMenu({ items, label = "Export & more" }: { items: MoreMenuItem[]; label?: string }) {
  const {playback}=useControlFocus();
  const details = useRef<HTMLDetailsElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);
  const parentButton = useRef<HTMLButtonElement | null>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [open,setOpen]=useState(false);
  usePopupDismiss({open,regions:()=>[details.current,panel.current,submenu.current],onClose:()=>{if(details.current)details.current.open=false;}});
  const [placement,setPlacement]=useState({top:0,left:0});
  const active = group ? items.find(item => item.label === group) : null;
  useMenuKeyboard({enabled:playback,open,regions:()=>[panel.current,submenu.current],onClose:()=>{if(details.current)details.current.open=false;},onBack:()=>{if(!group)return;setGroup(null);return parentButton.current;}});
  useLayoutEffect(()=>{
    if(!group||!panel.current||!submenu.current)return;
    const place=()=>{
      if(!panel.current||!submenu.current)return;
      const root=panel.current.getBoundingClientRect(),child=submenu.current.getBoundingClientRect();
      const parent=panel.current.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
      if(parent)parentButton.current=parent;
      const preferredLeft = root.left >= child.width + 8 ? root.left - child.width + 1 : root.right - 1;
      const next={top:Math.max(8-root.top,Math.min(parent?.offsetTop??0,window.innerHeight-root.top-child.height-8)),
        left:Math.max(8,Math.min(preferredLeft,window.innerWidth-child.width-8))-root.left};
      setPlacement(old=>old.top===next.top&&old.left===next.left?old:next);
    };
    place();
    const observer=new ResizeObserver(place);observer.observe(submenu.current);observer.observe(panel.current);
    window.addEventListener("resize",place);
    return()=>{observer.disconnect();window.removeEventListener("resize",place);};
  },[group]);
  const cancelTimer = () => { if(timer.current!==null)window.clearTimeout(timer.current);timer.current=null; };
  const hover = (value:string|null) => {cancelTimer();timer.current=window.setTimeout(()=>{timer.current=null;setGroup(value);},120);};
  useEffect(() => () => {if(timer.current!==null)window.clearTimeout(timer.current);},[]);
  const closeGroup = () => {cancelTimer();setGroup(null);if(!playback)parentButton.current?.focus();};
  const select = (item:MoreMenuItem) => {cancelTimer();if(details.current)details.current.open=false;return item.action?.();};
  return <details ref={details} className="export-menu" onToggle={event => {setOpen(event.currentTarget.open); if (!event.currentTarget.open) {cancelTimer();setGroup(null);} }}>
    <DisclosureTrigger title={label} aria-label={label}><Icon name="more" size={18}/></DisclosureTrigger>
    <div ref={panel} className="popover more-panel" onPointerLeave={()=>hover(null)} onKeyDown={event=>{
      if(group&&(event.key==="Escape"||event.key==="ArrowLeft")){event.preventDefault();event.stopPropagation();closeGroup();}
    }}>
      {items.map(item => <CommandButton variant="menu" label={item.buttonName??item.label} aria-label={item.label} data-source-change={item.sourceChange||undefined} shortcut={item.shortcut} retainFocus={Boolean(item.children)} key={item.label} disabled={item.disabled} aria-pressed={item.checked}
        aria-haspopup={item.children?"menu":undefined} aria-expanded={item.children?group===item.label:undefined}
        onPointerEnter={event=>{if(item.children)parentButton.current=event.currentTarget;hover(item.children?item.label:null);}}
        onKeyDown={event=>{if(item.children&&event.key==="ArrowRight"){event.preventDefault();event.stopPropagation();cancelTimer();parentButton.current=event.currentTarget;setGroup(item.label);if(!playback)requestAnimationFrame(()=>submenu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus());}}}
        onClick={() => {
          if (item.children) {cancelTimer();setGroup(group===item.label?null:item.label);}
          else return select(item);
        }}>
        <Icon name={item.icon} size={15}/><span>{item.label}</span>
        {item.shortcut && <kbd>{item.shortcut}</kbd>}
        {item.children && <Icon name="chevron" size={12}/>}
        {item.checked && <Icon name="check" size={13}/>}
      </CommandButton>)}
      {active&&<div ref={submenu} className="more-subpanel" style={{top:placement.top,left:placement.left}} role="group" aria-label={active.label} onPointerEnter={cancelTimer}>
        <CommandButton variant="menu" label="Back to more" retainFocus className="more-back" aria-label="Back to more" onClick={closeGroup}><Icon name="back" size={15}/>{active.label}</CommandButton>
        {active.children?.map(item=><CommandButton variant="menu" label={item.buttonName??item.label} aria-label={item.label} data-source-change={item.sourceChange||undefined} shortcut={item.shortcut} key={item.label} disabled={item.disabled} aria-pressed={item.checked} onClick={()=>select(item)}><Icon name={item.icon} size={15}/><span>{item.label}</span>{item.shortcut&&<kbd>{item.shortcut}</kbd>}{item.checked&&<Icon name="check" size={13}/>}</CommandButton>)}
      </div>}
    </div>
  </details>;
}

