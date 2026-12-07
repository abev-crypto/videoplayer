import {useRef,useState} from 'react';
import type {ComponentProps} from 'react';
import {usePopupDismiss} from '../hooks/usePopupDismiss';
/** Native details behavior plus the same temporary-menu dismissal policy. */
export function PopupDetails(props:ComponentProps<'details'>){
  const root=useRef<HTMLDetailsElement>(null),[open,setOpen]=useState(false);
  usePopupDismiss({open,regions:()=>[root.current],onClose:()=>{if(root.current)root.current.open=false;}});
  return <details {...props} ref={root} onToggle={event=>{setOpen(event.currentTarget.open);props.onToggle?.(event);}}/>;
}
