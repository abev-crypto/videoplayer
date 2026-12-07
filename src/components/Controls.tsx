import {createContext,forwardRef,useContext,useRef,useState,useEffect,useId} from 'react';
import {useHudMenuActivity} from './HudActivity';
import {createPortal} from 'react-dom';
import {rgbChannels,rgbHex} from '../domain/color';
import {usePopupDismiss} from '../hooks/usePopupDismiss';
import type {ButtonHTMLAttributes,HTMLAttributes,InputHTMLAttributes,SelectHTMLAttributes,TextareaHTMLAttributes,ReactNode} from 'react';
import {Icon} from './Icon';
import type {IconName} from './Icon';
import './controls.css';

const ViewerFocus=createContext<(()=>HTMLElement|null)|null>(null);
const PlaybackControls=createContext(false);
export function useControlFocus(){return {playback:useContext(PlaybackControls),target:useContext(ViewerFocus)};}
const playbackControl=(element:Element)=>element.matches('button,summary,select,input[type="range"],input[type="checkbox"],input[type="color"]');

/** Playback controls never acquire focus. Explicit text editors and Settings retain native input focus. */
export function ControlFocusProvider({target,playback=false,children}:{target:()=>HTMLElement|null;playback?:boolean;children:ReactNode}){
 const content=playback?<div className="playback-controls-scope" style={{display:'contents'}}
  onMouseDownCapture={event=>{
   const element=event.target instanceof Element?event.target.closest('button,summary,select,input,label'):null;
   if(!element||!(playbackControl(element)||element instanceof HTMLLabelElement&&element.control&&playbackControl(element.control)))return;
   event.preventDefault();
   if(document.activeElement!==document.body&&!element.closest('[data-preserve-editor-focus]'))target()?.focus({preventScroll:true});
  }}
  onClickCapture={event=>{
   const element=event.target instanceof Element?event.target:null,label=element?.closest('label');
   const control=label?.control;
   if(!element||!control||control.contains(element)||!playbackControl(control))return;
   event.preventDefault();
   if('disabled' in control&&control.disabled)return;
   // Native label activation focuses its control before forwarding the click.
   // Activate the same command/picker directly without that focus side effect.
   if(control instanceof HTMLSelectElement)control.showPicker();
   else if(control instanceof HTMLInputElement&&control.type==='color')control.click();
   else if(control instanceof HTMLInputElement&&control.type==='checkbox'||control instanceof HTMLButtonElement)control.click();
  }}>{children}</div>:children;
 return <ViewerFocus.Provider value={target}><PlaybackControls.Provider value={playback}>{content}</PlaybackControls.Provider></ViewerFocus.Provider>;
}

export interface CommandButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>,'title'> {label:string;icon?:IconName;shortcut?:string;variant?:'icon'|'mini-icon'|'text'|'quiet'|'number'|'handle'|'content'|'menu'|'tab'|'swatch';retainFocus?:boolean;tooltip?:boolean}
/** One presentation/activation contract; owning callbacks retain all domain behavior. */
export const CommandButton=forwardRef<HTMLButtonElement,CommandButtonProps>(function CommandButton({label,icon,shortcut,variant=icon?'icon':'text',retainFocus=false,tooltip=true,className='',children,onClick,onMouseDown,...props},ref){
 const {playback,target:viewer}=useControlFocus(),caption=shortcut?`${label} (${shortcut})`:label;
 return <button {...props} ref={ref} tabIndex={playback?-1:props.tabIndex} type={props.type??'button'} className={`ui-button is-${variant} ${className}`} aria-label={props['aria-label']??label} title={tooltip?caption:undefined}
  onMouseDown={event=>{onMouseDown?.(event);if(playback)event.preventDefault();}}
  onClick={event=>{const button=event.currentTarget,owner=document.activeElement,result=onClick?.(event) as unknown;const focus=()=>{const active=document.activeElement;if(!playback&&event.detail>0&&!event.defaultPrevented&&!props.disabled&&!retainFocus&&(active===button||active===owner||active===document.body))viewer?.()?.focus({preventScroll:true});};if(result&&typeof(result as PromiseLike<unknown>).then==='function')void Promise.resolve(result).then(focus,()=>{});else focus();}}>{icon&&<Icon name={icon} size={variant==='mini-icon'?11:17}/>}{children??(['icon','mini-icon','handle','swatch'].includes(variant)?null:label)}</button>;
});
export function ToggleButton({pressed,onPressedChange,...props}:Omit<CommandButtonProps,'aria-pressed'|'onClick'>&{pressed:boolean;onPressedChange(value:boolean):void}){return <CommandButton {...props} aria-pressed={pressed} onClick={()=>onPressedChange(!pressed)}/>;}
export function DisclosureTrigger({onMouseDown,...props}:HTMLAttributes<HTMLElement>){const {playback}=useControlFocus();return <summary {...props} tabIndex={playback?-1:props.tabIndex} onMouseDown={event=>{onMouseDown?.(event);if(playback)event.preventDefault();}}/>;}
export const Choice=forwardRef<HTMLSelectElement,SelectHTMLAttributes<HTMLSelectElement>&{openOnPointerDown?:boolean}>(function Choice({className='',onMouseDown,openOnPointerDown=true,...props},ref){
 const {playback}=useControlFocus();
 return <select {...props} ref={ref} tabIndex={playback?-1:props.tabIndex} title={undefined} className={`ui-choice ${className}`}
  onMouseDown={event=>{onMouseDown?.(event);if(!playback)return;event.preventDefault();if(openOnPointerDown&&event.button===0&&!props.disabled)event.currentTarget.showPicker();}}/>;
});
export const TextField=forwardRef<HTMLInputElement,InputHTMLAttributes<HTMLInputElement>&{variant?:'text'|'numeric'}>(function TextField({variant='text',className='',...props},ref){return <input {...props} ref={ref} title={undefined} className={`ui-input is-${variant} ${className}`}/>;});

interface RangeFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>,'type'>{onValueChange?(value:number):void}
/** Raw pointer-to-range geometry only; owners keep stepping, snapping and drag transactions. */
export const RangeField=forwardRef<HTMLInputElement,RangeFieldProps>(function RangeField({className='',onValueChange,onMouseDown,onPointerDown,onPointerMove,onPointerUp,onPointerCancel,onLostPointerCapture,onChange,...props},ref){
 const {playback}=useControlFocus(),pointer=useRef<number|null>(null);
 const update=(element:HTMLInputElement,x:number)=>{
  const box=element.getBoundingClientRect(),min=Number(props.min??0),max=Number(props.max??100);
  if(box.width<=0||max<=min)return;
  // Chromium reports the input's width for the thumb pseudo-element. Share the
  // declared thumb width with CSS instead of measuring that pseudo-element.
  const thumbWidth=parseFloat(getComputedStyle(element).getPropertyValue('--range-thumb-width'))||0;
  const inset=Math.max(0,Math.min((box.width-1)/2,thumbWidth/2));
  const fraction=Math.max(0,Math.min(1,(x-box.left-inset)/(box.width-inset*2)));
  const raw=min+fraction*(max-min),step=props.step==='any'?0:Number(props.step??1);
  onValueChange?.(Math.max(min,Math.min(max,step>0?min+Math.round((raw-min)/step)*step:raw)));
 };
 return <input {...props} ref={ref} type="range" tabIndex={playback?-1:props.tabIndex} title={undefined} className={`ui-range ${className}`}
  onMouseDown={event=>{onMouseDown?.(event);if(playback)event.preventDefault();}}
  onPointerDown={event=>{onPointerDown?.(event);if(!playback||props.disabled||event.button!==0||event.defaultPrevented)return;event.preventDefault();pointer.current=event.pointerId;event.currentTarget.setPointerCapture(event.pointerId);update(event.currentTarget,event.clientX);}}
  onPointerMove={event=>{onPointerMove?.(event);if(playback&&!props.disabled&&pointer.current===event.pointerId)update(event.currentTarget,event.clientX);}}
  onPointerUp={event=>{if(playback&&pointer.current===event.pointerId){if(!props.disabled)update(event.currentTarget,event.clientX);pointer.current=null;}onPointerUp?.(event);}}
  onPointerCancel={event=>{pointer.current=null;onPointerCancel?.(event);}} onLostPointerCapture={event=>{pointer.current=null;onLostPointerCapture?.(event);}}
  onChange={event=>{onChange?.(event);if(!props.disabled)onValueChange?.(Number(event.currentTarget.value));}}/>;
});
export const TextArea=forwardRef<HTMLTextAreaElement,TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({className='',...props},ref){return <textarea {...props} ref={ref} title={undefined} className={`ui-input ui-textarea ${className}`}/>;});
function ColorPopupActivity(){useHudMenuActivity();return null;}
export function ColorField({label,value,onChange,disabled,className=''}:{label:string;value:string;onChange(value:string):void;disabled?:boolean;className?:string}){
 const id=useId();
 const {playback}=useControlFocus(),anchor=useRef<HTMLInputElement>(null),panel=useRef<HTMLDivElement>(null);
 const [position,setPosition]=useState<{x:number;y:number}|null>(null),[hex,setHex]=useState(value);
 useEffect(()=>setHex(value),[value]);
 useEffect(()=>{if(disabled)setPosition(null)},[disabled]);
 useEffect(()=>{const close=()=>setPosition(null);window.addEventListener('resize',close);return()=>window.removeEventListener('resize',close)},[]);
 usePopupDismiss({open:Boolean(position)&&!disabled,regions:()=>[anchor.current,panel.current],onClose:()=>setPosition(null),dismissOnEscape:true});
 const rgb=rgbChannels(value);
 return <><input id={id} ref={anchor} className={`ui-color ${className}`} type="color" tabIndex={playback?-1:undefined} aria-label={label} aria-expanded={Boolean(position)} value={value} disabled={disabled}
  onMouseDown={event=>{if(playback)event.preventDefault();}}
  onClick={event=>{event.preventDefault();if(disabled)return;const box=event.currentTarget.getBoundingClientRect();setPosition(position?null:{x:Math.max(8,Math.min(innerWidth-232,box.left)),y:Math.max(8,Math.min(innerHeight-196,box.bottom+5))});}}
  onChange={event=>onChange(event.target.value)}/>
 {position&&!disabled&&createPortal(<div ref={panel} role="group" aria-label={`${label} picker`} className="ui-color-picker popover" data-popup-anchor={id} data-glass style={{left:position.x,top:position.y}}
  onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setPosition(null);}}}>
  <ColorPopupActivity/><div className="ui-color-preview" style={{background:value}}/>
  {(['Red','Green','Blue'] as const).map((name,index)=><label key={name}><span>{name[0]}</span><RangeField aria-label={`${label} ${name}`} min={0} max={255} step={1} value={rgb[index]} onValueChange={channel=>{const next=[...rgb];next[index]=channel;onChange(rgbHex(next));}}/><output>{rgb[index]}</output></label>)}
  <TextField aria-label={`${label} hex`} value={hex} spellCheck={false} maxLength={7} aria-invalid={!/^#[0-9a-f]{6}$/i.test(hex)} onChange={event=>{const next=event.target.value;setHex(next);if(/^#[0-9a-f]{6}$/i.test(next))onChange(next.toLowerCase());}} onBlur={()=>setHex(value)}/>
 </div>,anchor.current?.closest(".app,.settings-window")??document.body)}</>;
}
export function ToggleField({label,checked,onChange,disabled}:{label:string;checked:boolean;onChange(value:boolean):void;disabled?:boolean}){const {playback}=useControlFocus();return <input className="ui-toggle" type="checkbox" tabIndex={playback?-1:undefined} aria-label={label} checked={checked} disabled={disabled} onMouseDown={event=>{if(playback)event.preventDefault();}} onChange={event=>onChange(event.target.checked)}/>;}
