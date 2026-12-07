import { useEffect, useRef, useState } from "react";
import {CommandButton,ColorField,ToggleField,useControlFocus} from './Controls';
import { gridLineColor } from "../domain/grid";
import { NumericSlider } from "./NumericSlider";
import {usePopupDismiss} from '../hooks/usePopupDismiss';

interface Props {
  enabled: boolean;
  divisions: number;
  color: string;
  onEnabledChange: (enabled: boolean) => void;
  onDivisionsChange: (divisions: number) => void;
  onColorChange: (color: string) => void;
  lineWidth?:number;
  onLineWidthChange?(width:number):void;
}

export function GridControl({
  enabled,
  divisions,
  color,
  onEnabledChange,
  onDivisionsChange,
  onColorChange,
  lineWidth=1,onLineWidthChange,
}: Props) {
  const {playback}=useControlFocus();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  usePopupDismiss({open,regions:()=>[root.current],onClose:()=>setOpen(false),dismissOnEscape:playback});
  const setCount = (value: number) => {
    onDivisionsChange(Math.max(2, Math.min(32, Math.round(value) || 2)));
    onEnabledChange(true);
  };

  useEffect(() => {
    if (!open) return;
    if(!playback)root.current?.querySelector<HTMLInputElement>("input")?.focus();

  }, [open,playback]);

  return (
    <div
      ref={root}
      className="grid-menu"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          if(!playback)toggle.current?.focus();
        }
      }}
    >
      <CommandButton label="Grid" icon="grid"
        ref={toggle}
        className={`tool ${enabled ? "active" : ""}`}
        aria-label="Toggle grid"
        aria-pressed={enabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="grid-options"
        onClick={() => onEnabledChange(!enabled)}
        onContextMenu={(event) => {
          event.preventDefault();
          setOpen((value) => !value);
        }}
        onKeyDown={(event) => {
          if (
            event.key === "ArrowDown" ||
            event.key === "ContextMenu" ||
            (event.shiftKey && event.key === "F10")
          ) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(true);
          }
        }}
      />
      <div
        id="grid-options"
        className="popover grid-settings"
        role="dialog"
        aria-label="Grid options"
        hidden={!open}
      >
        <label>
          <ToggleField
            label="Show grid"
            checked={enabled}
            onChange={onEnabledChange}
          />
          Grid
        </label>
        <div className="grid-presets">
          {[2, 3, 4, 8].map((value) => (
            <CommandButton label={`${value}×${value} grid`} retainFocus
              key={value}
              className={enabled && divisions === value ? "active" : ""}
              onClick={() => setCount(value)}
            >
              {value}×{value}
            </CommandButton>
          ))}
        </div>
        <label>
          Divisions
          <NumericSlider label="Grid divisions" value={divisions} spec={{min:2,max:32,step:1,integer:true,defaultValue:3}} onChange={setCount} onPreview={setCount} onReset={()=>setCount(3)}/>
        </label>
        <label>
          Line color
          <ColorField label="Grid line color"
            value={gridLineColor(color)}
            onChange={onColorChange} />
        </label>
        {onLineWidthChange&&<label>Line width<NumericSlider label="Grid line width" value={lineWidth} spec={{min:.25,max:6,step:.25,unit:"px",defaultValue:1,displayDecimals:2,inputDecimals:2}} onChange={onLineWidthChange} onPreview={onLineWidthChange} onReset={()=>onLineWidthChange(1)}/></label>}
      </div>
    </div>
  );
}
