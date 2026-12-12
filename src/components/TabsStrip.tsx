import {CommandButton} from './Controls';
import {createPortal} from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type { ReviewTab } from "../hooks/useTabs";
import { useDragTransaction } from "../hooks/useDragTransaction";
import { useWheelSteps } from "../hooks/useWheelSteps";
import { adjacentTab, insertTab, tabReorderIndex, tabReorderOffsets, pathIdentity } from "../domain/tabs";
import type { TabReorderSlot } from "../domain/tabs";
import { Icon } from "./Icon";
import {useThumbnailPalette} from '../hooks/ThumbnailPaletteProvider';
import {thumbnailPaletteKey} from '../domain/thumbnailPalette';
import type {CSSProperties} from 'react';
import "./tabs.css";
import {useShortcuts} from './ShortcutProvider';
import {desktop} from '../infrastructure/desktop';
import {LoadOperation} from '../hooks/loadOperation';

/** CSS-pixel hit testing shared by HTML drag and native file-drop routing. */
export function tabInsertionIndex(element: HTMLElement, clientX: number, excludeId?: string): number {
  const tabs = [...element.querySelectorAll<HTMLElement>("[data-tab-id]")].filter(tab => tab.dataset.tabId !== excludeId);
  const index = tabs.findIndex(tab => { const box = tab.getBoundingClientRect(); return clientX < box.left + box.width / 2; });
  return index < 0 ? tabs.length : index;
}
interface Props {
  onCompare?(id:string,x:number,y:number):void;comparisonTarget?(x:number,y:number):boolean;canCompare?(id:string,x:number,y:number):boolean;comparisonLabel?(id:string,x:number,y:number):string;onMediaHover?(id:string|null,x?:number,y?:number):void;
  tabs: ReviewTab[]; activeId: string | null; activeImageReady?: boolean; busy?: boolean; comparisonPath?: string;comparisonPaths?:string[];
  onSelect(id: string): void; onClose(id: string): void; onReorder(ids: string[]): void; onOpen(): void;
  stripRef?: RefObject<HTMLDivElement | null>; newTabRef?: RefObject<HTMLSpanElement | null>;
  insertionIndex?: number | null; onInsertionChange?(index: number | null): void;
}
interface TabGesture {
  id: string; x: number; pointerX: number; moved: boolean; scrollLeft: number;
  viewportLeft: number; viewportWidth: number; maxScroll: number; slots: TabReorderSlot[];
}
interface TabMotion { id: string; offset: number; offsets: Map<string, number> }
function StillImageThumbnail({id, ready}: {id: string; ready: boolean}) {
  const [src, setSrc] = useState<string | null>(null);
  const palettes = useThumbnailPalette();
  useEffect(() => {
    if (!ready || src) return;
    const operation = new LoadOperation("image-thumbnail", "Image thumbnail", desktop.cancelOperation);
    void operation.wait(desktop.thumbnail(id, 0, operation.operationId))
      .then(setSrc, () => {})
      .finally(() => operation.complete());
    return () => { operation.cancel(); };
  }, [id, ready, src]);
  return src ? <img className="tab-thumbnail" src={src} alt="" draggable={false} crossOrigin="anonymous"
    onLoad={event => palettes?.capture(id, event.currentTarget)}/> : null;
}

export function TabsStrip({ tabs, activeId, activeImageReady = false, busy = false, onSelect, onClose, onReorder, onOpen, stripRef, newTabRef, insertionIndex = null, onInsertionChange,comparisonPath,comparisonPaths,onCompare,comparisonTarget,canCompare,comparisonLabel,onMediaHover }: Props) {
  const shortcuts=useShortcuts();
  const addLabel = `${tabs.find(tab => tab.id === activeId)?.media.stillImage ? "Add tab" : "Add video tab"} (${shortcuts.label('newTab')})`;
  const palettes=useThumbnailPalette();
  const ownRef = useRef<HTMLDivElement>(null), ref = stripRef ?? ownRef;
  const ids = useMemo(() => tabs.map(tab => tab.id), [tabs]);
  const start = useRef<TabGesture | null>(null), suppressClick = useRef(false);
  const [motion, setMotion] = useState<TabMotion | null>(null);
  const [compareDrop,setCompareDrop]=useState<{id:string;x:number;y:number;allowed:boolean;label:string}|null>(null);
  const compareRef=useRef(compareDrop);compareRef.current=compareDrop;
  const scrollFrame = useRef<number | null>(null);
  const clearMotion = useCallback(() => {
    if (start.current) suppressClick.current = true;
    start.current = null; setMotion(null);setCompareDrop(null);compareRef.current=null;onMediaHover?.(null);
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
  }, []);
  const requested = useRef(activeId);
  useEffect(() => { requested.current = activeId; }, [activeId]);
  const drag = useDragTransaction<string[]>({ value: ids, scopeKey: `${activeId ?? ''}\0${ids.join("\0")}`, enabled: !busy, onCommit: onReorder,
    onPreview: value => { if (value === null) clearMotion(); } });
  const moving = drag.preview && drag.dragging ? motion?.id : undefined;
  const updateMotion = (clientX: number) => {
    const gesture = start.current, strip = ref.current;
    if (!gesture || !strip || !drag.current) return;
    gesture.pointerX = clientX;
    if (!gesture.moved && Math.abs(clientX - gesture.x) < 5) return;
    gesture.moved = true;
    const slot = gesture.slots.find(item => item.id === gesture.id)!;
    const left = Math.max(strip.scrollLeft, Math.min(strip.scrollLeft + Math.max(0, gesture.viewportWidth - slot.width),
      slot.left + clientX - gesture.x + strip.scrollLeft - gesture.scrollLeft));
    // Use the pointer against stable slot midpoints. A wide grabbed tab may be
    // clamped before its center can cross a narrow tab at the visible row edge.
    const position = clientX - gesture.viewportLeft + strip.scrollLeft;
    const order = insertTab(gesture.slots, gesture.id, tabReorderIndex(gesture.slots, gesture.id, position)).map(item => item.id);
    setMotion({ id: gesture.id, offset: left - slot.left, offsets: tabReorderOffsets(gesture.slots, order) });
    drag.update(order);
  };
  const updateMotionRef = useRef(updateMotion); updateMotionRef.current = updateMotion;
  const queueScroll = () => {
    if (!start.current?.moved || scrollFrame.current !== null) return;
    let previous: number | null = null;
    const step = (now: number) => {
      scrollFrame.current = null;
      const gesture = start.current, strip = ref.current;
      if (!gesture?.moved || !strip) return;
      const edge = Math.min(24, gesture.viewportWidth / 4);
      const distance = gesture.pointerX - gesture.viewportLeft;
      const direction = distance < edge ? -1 : distance > gesture.viewportWidth - edge ? 1 : 0;
      const elapsed = previous === null ? 16 : Math.max(1, Math.min(32, now - previous));
      const next = Math.max(0, Math.min(gesture.maxScroll, strip.scrollLeft + direction * elapsed * .6));
      previous = now;
      if (!direction || next === strip.scrollLeft) return;
      strip.scrollLeft = next;
      updateMotionRef.current(gesture.pointerX);
      scrollFrame.current = requestAnimationFrame(step);
    };
    scrollFrame.current = requestAnimationFrame(step);
  };
  useEffect(() => {
    if (!moving || !ref.current) return;
    const strip = ref.current;
    const observer = new ResizeObserver(() => {
      if (start.current && Math.abs(strip.clientWidth - start.current.viewportWidth) > .5) drag.cancel();
    });
    observer.observe(strip);
    return () => observer.disconnect();
  }, [moving, ref, drag.cancel]);
  useWheelSteps(ref, direction => {
    const next = adjacentTab(ids, requested.current, direction === 1 ? -1 : 1);
    if (next) { requested.current = next; onSelect(next); }
  }, { disabled: busy || drag.dragging, maxSteps: 1, shouldHandle: event => !event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX) });
  return <>
    <div ref={ref} className={`media-tabs${moving ? ' is-reordering' : ''}`} role="tablist" aria-label="Video tabs"
      data-preview-order={moving ? drag.preview?.join(',') : undefined} data-reorder-id={moving}
      onPointerDown={event => {
        const button = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"]');
        const id = button?.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId;
        if (!id || event.button !== 0 || !ref.current || !drag.begin(event)) return;
        const strip = ref.current, bounds = strip.getBoundingClientRect();
        const slots = [...strip.querySelectorAll<HTMLElement>('[data-tab-id]')].map(tab => {
          const box = tab.getBoundingClientRect();
          return { id: tab.dataset.tabId!, left: box.left - bounds.left + strip.scrollLeft, width: box.width };
        });
        suppressClick.current = false;
        start.current = { id, x: event.clientX, pointerX: event.clientX, moved: false, scrollLeft: strip.scrollLeft,
          viewportLeft: bounds.left, viewportWidth: strip.clientWidth, maxScroll: Math.max(0, strip.scrollWidth - strip.clientWidth), slots };
      }}
      onPointerMove={event => {
        const gesture=start.current;
        if(gesture&&onCompare&&comparisonTarget?.(event.clientX,event.clientY)){
          gesture.moved=true;drag.update(ids);setMotion(null);
          const next={id:gesture.id,x:event.clientX,y:event.clientY,allowed:canCompare?.(gesture.id,event.clientX,event.clientY)!==false,label:comparisonLabel?.(gesture.id,event.clientX,event.clientY)??'Add to comparison'};compareRef.current=next;setCompareDrop(next);onMediaHover?.(gesture.id,event.clientX,event.clientY);
          return;
        }
        if(compareRef.current){setCompareDrop(null);compareRef.current=null;onMediaHover?.(null);}
        updateMotion(event.clientX); queueScroll();
      }}
      onScroll={() => { if (start.current?.moved) updateMotion(start.current.pointerX); }}
      onPointerUp={event => {
        const gesture = start.current;
        if (!gesture) return;
        if(compareRef.current){const drop=compareRef.current;drag.cancel();if(comparisonTarget?.(event.clientX,event.clientY))onCompare?.(drop.id,event.clientX,event.clientY);return;}
        const bounds=ref.current?.getBoundingClientRect();if(gesture.moved&&onCompare&&bounds&&(event.clientY<bounds.top||event.clientY>bounds.bottom)){drag.cancel();return;}
        if (drag.current && !gesture.moved) onSelect(gesture.id);
        suppressClick.current = true;
        drag.finish(event);
      }}
      onPointerCancel={drag.cancel}
      onLostPointerCapture={drag.cancel}
      onDragOver={event => { if (!event.dataTransfer.types.includes("Files")) return; event.preventDefault(); onInsertionChange?.(tabInsertionIndex(event.currentTarget, event.clientX)); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onInsertionChange?.(null); }}>
      {tabs.map((tab, index) => {const palette=palettes?.colors.get(thumbnailPaletteKey(tab.media));const offset=moving?(tab.id===moving?motion?.offset:motion?.offsets.get(tab.id)):undefined;return <div key={tab.id} data-tab-id={tab.id}
        style={{...(palette?{'--tab-background':palette.background,'--tab-active':palette.active,'--tab-edge':palette.edge}:{}),transform:offset===undefined?undefined:`translateX(${offset}px)`} as CSSProperties}
        className={`media-tab ${tab.id === activeId ? "active" : ""}${(comparisonPaths??(comparisonPath?[comparisonPath]:[])).some(path=>pathIdentity(path)===pathIdentity(tab.media.path))?' comparison-source':''}${tab.id===moving?' is-reordering':''}${insertionIndex === index ? " insertion-before" : ""}${insertionIndex === tabs.length && index === tabs.length - 1 ? " insertion-after" : ""}`}
        onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
        onAuxClick={event => { if (event.button === 1) { event.preventDefault(); event.stopPropagation(); if (!busy) onClose(tab.id); } }}>
        <CommandButton variant="tab" label={tab.name} role="tab" aria-selected={tab.id === activeId} aria-grabbed={tab.id===moving||undefined} tabIndex={-1} disabled={busy}
          onClick={event => { if (event.detail > 0 && suppressClick.current) { event.preventDefault(); return; } onSelect(tab.id); }}
          onKeyDown={event => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) || event.ctrlKey || event.metaKey) return;
            event.preventDefault(); event.stopPropagation();
            const id = event.key === "Home" ? ids[0] : event.key === "End" ? ids.at(-1) : adjacentTab(ids, tab.id, event.key === "ArrowLeft" ? -1 : 1);
            if (id) onSelect(id);
          }}>
          {tab.media.stillImage && <StillImageThumbnail id={tab.id} ready={tab.id === activeId && activeImageReady}/>}
          {tab.name}
        </CommandButton>
        <CommandButton label={`Close ${tab.name}`} variant="icon" aria-label={`Close ${tab.name}`} disabled={busy} onClick={() => onClose(tab.id)}><Icon name="close" size={11}/></CommandButton>
      </div>})}
      {!tabs.length && insertionIndex !== null && <span className="tab-empty-insertion"/>}
    </div>
    <span ref={newTabRef} className="new-tab-target"><CommandButton label={addLabel} variant="icon" className="add-tab" aria-label={addLabel} onClick={onOpen}><Icon name="plus" size={14}/></CommandButton></span>
    {compareDrop&&createPortal(<div className={`tab-compare-preview${compareDrop.allowed?'':' is-invalid'}`} role="status" aria-label={compareDrop.label} style={{left:Math.min(innerWidth-250,Math.max(4,compareDrop.x+12)),top:Math.min(innerHeight-42,compareDrop.y+12)}}><Icon name="split"/>{compareDrop.label}</div>,document.body)}
  </>;
}

