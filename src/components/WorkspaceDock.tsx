import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";
import { dockSize, dropEdge, edges, panels, placePanel, readDockLayout } from "../domain/workspaceDock";
import type { DockLayout, Edge, Panel } from "../domain/workspaceDock";
import { observeWorkspace, sendDockEvent, setDetached } from "../infrastructure/workspace";
import type { DockEvent, WorkspaceUpdate } from "../infrastructure/workspace";
import { ExplorerWindow } from "./ExplorerWindow";
import { CanvasWindow } from "./CanvasWindow";
import { Icon } from "./Icon";

const storage = "videotape.dock.v1";
const titles = { explorer: "Explorer", canvas: "Canvas" };

export function useDockLayout(report: (reason: unknown) => void) {
  const [layout, setLayout] = useState(() => readDockLayout(localStorage.getItem(storage)));
  const region = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState<{ view: Panel; edge: Edge } | null>(null);
  const active = useRef(layout);
  active.current = layout;
  useEffect(() => {
    try { localStorage.setItem(storage, JSON.stringify(layout)); }
    catch { report("Could not save workspace layout."); }
  }, [layout, report]);

  function open(view: Panel) {
    if (!active.current.slots[view]) void setDetached(view, true).catch(report);
  }
  async function place(view: Panel, edge: Edge | null, detach = false) {
    if (detach || (edge && !active.current.slots[view])) await setDetached(view, detach);
    setLayout(old => placePanel(old, view, edge));
  }
  async function both(dock: boolean) {
    await Promise.all(panels.map(view => setDetached(view, !dock)));
    setLayout(old => ({ ...old, slots: dock ? { explorer: "left", canvas: "right" } : { explorer: null, canvas: null } }));
  }
  function dispatch(event: DockEvent) {
    const { view, action, point } = event;
    if (!panels.includes(view)) return;
    if (action === "open") return open(view);
    if (action === "dock" && event.edge && edges.includes(event.edge)) {
      void place(view, event.edge).catch(report);
      return;
    }
    const box = region.current?.getBoundingClientRect();
    const edge = point && box ? dropEdge(point.x - window.screenX - box.left, point.y - window.screenY - box.top, box.width, box.height) : null;
    setHint(old => action !== "move" || !edge ? null : old?.edge === edge && old.view === view ? old : { view, edge });
    if (action === "drop") {
      if (edge) void place(view, edge).catch(report);
      else if (active.current.slots[view] && point && (point.x < window.screenX || point.x > window.screenX + innerWidth ||
        point.y < window.screenY || point.y > window.screenY + innerHeight)) void place(view, null, true).catch(report);
    }
  }
  const receive = useRef(dispatch);
  receive.current = dispatch;
  useEffect(() => {
    const offLayout = observeWorkspace<DockEvent>("workspace-layout", event => receive.current(event), report);
    const offCanvas = observeWorkspace<WorkspaceUpdate>("workspace-canvas-updated", update => {
      if (!update.point) receive.current({ action: "open", view: "canvas" });
    }, report);
    return () => { offLayout?.(); offCanvas?.(); };
  }, [report]);
  return { layout, setLayout, region, hint, dispatch, both: (dock: boolean) => void both(dock).catch(report),
    remove: (view: Panel, detach: boolean) => void place(view, null, detach).catch(report) };
}

type Dock = ReturnType<typeof useDockLayout>;

function PanelTitle({ view, dock }: { view: Panel; dock?: Dock }) {
  const edge = dock?.layout.slots[view];
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const [error, setError] = useState("");
  function send(event: DockEvent) {
    if (dock) dock.dispatch(event);
    else void sendDockEvent(event).catch(reason => setError(String(reason)));
  }
  function finish(e?: PointerEvent) {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    send(e ? { view, action: "drop", point: { x: e.screenX, y: e.screenY } } : { view, action: "cancel" });
  }
  const cancel = useRef(finish);
  cancel.current = finish;
  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") cancel.current(); };
    const blur = () => cancel.current();
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", escape, true); window.removeEventListener("blur", blur); };
  }, []);
  return <>
    <div className="dock-bar">
      <div className="dock-title" title="Drag to a player edge to dock" onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.screenX, y: e.screenY, moved: false };
      }} onPointerMove={e => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId || !(e.buttons & 1)) return;
        if (!d.moved && Math.hypot(e.screenX - d.x, e.screenY - d.y) < 5) return;
        d.moved = true;
        send({ view, action: "move", point: { x: e.screenX, y: e.screenY } });
      }} onPointerUp={e => finish(e)} onLostPointerCapture={() => finish()} onPointerCancel={() => finish()}
        onDoubleClick={() => dock ? dock.remove(view, true) : send({ action: "dock", view, edge: view === "canvas" ? "right" : "left" })}>
        <i aria-hidden="true"/><Icon name={view === "canvas" ? "layers" : "folder"} size={15}/>
        <strong>{titles[view]}</strong>
      </div>
      {edges.map(side => <button key={side} title={"Dock " + side} aria-label={"Dock " + titles[view] + " " + side}
        aria-pressed={side === edge} onClick={() => send({ view, action: "dock", edge: side })}>
        <svg viewBox="0 0 18 16" width="16" height="15" fill="none" stroke="currentColor" strokeWidth="1.3">
          <rect x="1.5" y="1.5" width="15" height="13" rx="2"/>
          <path fill="currentColor" stroke="none" d={side === "left" ? "M3 3h4v10H3z" : side === "right" ? "M11 3h4v10h-4z" : "M3 9h12v4H3z"}/>
        </svg>
      </button>)}
      {dock && <>
        <button title="Undock" aria-label={"Undock " + titles[view]} onClick={() => dock.remove(view, true)}><Icon name="restore" size={15}/></button>
        <button title="Close" aria-label={"Close " + titles[view]} onClick={() => dock.remove(view, false)}><Icon name="close" size={15}/></button>
      </>}
    </div>
    {error && <div role="alert">{error}</div>}
  </>;
}

function Divider({ edge, dock }: { edge: Edge; dock: Dock }) {
  const horizontal = edge === "bottom";
  const drag = useRef<{ start: number; size: number } | null>(null);
  const axis = (e: PointerEvent) => horizontal ? e.clientY : e.clientX;
  const sign = edge === "left" ? 1 : -1;
  function resize(size: number) {
    const host = dock.region.current!;
    const extent = horizontal ? innerHeightOf(host) : host.clientWidth;
    dock.setLayout(old => ({ ...old, sizes: { ...old.sizes, [edge]: dockSize(old, edge, extent, size) } }));
  }
  return <div role="separator" aria-orientation={horizontal ? "horizontal" : "vertical"} aria-label={"Resize " + edge + " dock"}
    className="dock-divider" tabIndex={0} onPointerDown={e => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const box = e.currentTarget.parentElement!.getBoundingClientRect();
      drag.current = { start: axis(e), size: horizontal ? box.height : box.width };
    }} onPointerMove={e => {
      const d = drag.current;
      if (d && e.currentTarget.hasPointerCapture(e.pointerId)) resize(d.size + sign * (axis(e) - d.start));
    }} onLostPointerCapture={() => { drag.current = null; }}
    onDoubleClick={() => resize(readDockLayout(null).sizes[edge])}
    onKeyDown={e => {
      const step: Record<string,number> = horizontal ? { ArrowUp: -1, ArrowDown: 1 } : { ArrowLeft: -1, ArrowRight: 1 };
      const direction = step[e.key];
      if (direction) { e.preventDefault(); resize(dock.layout.sizes[edge] + sign * direction * 16); }
    }}/>
}

const contents = { explorer: memo(ExplorerWindow), canvas: memo(CanvasWindow) };
export function WorkspacePanel({ view, dock }: { view: Panel; dock?: Dock }) {
  const Content = contents[view];
  return <section className="workspace">
    <PanelTitle view={view} dock={dock}/>
    <Content/>
  </section>;
}
function innerHeightOf(host: HTMLElement) {
  const style = getComputedStyle(host);
  return host.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
}
function applySizes(host: HTMLElement, layout: DockLayout) {
  for (const edge of edges) {
    const size = Object.values(layout.slots).includes(edge) ?
      dockSize(layout, edge, edge === "bottom" ? innerHeightOf(host) : host.clientWidth) : 0;
    host.style.setProperty("--dock-" + edge, size + "px");
  }
}

export function DockArea({ dock, children }: { dock: Dock; children: ReactNode }) {
  const { region, layout, hint } = dock;
  useLayoutEffect(() => {
    const host = region.current!;
    const update = () => applySizes(host, layout);
    const observer = new ResizeObserver(update);
    observer.observe(host); update();
    return () => observer.disconnect();
  }, [layout, region]);
  return <div className="review-area" ref={region}>
    {children}
    {panels.map(view => {
      const edge = layout.slots[view];
      if (!edge) return null;
      return <aside key={view} data-edge={edge} data-docked-view={view} className="dock-pane"
        aria-label={titles[view]} onContextMenuCapture={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <WorkspacePanel view={view} dock={dock}/>
        <Divider edge={edge} dock={dock}/>
      </aside>;
    })}
    {hint && <div className="dock-hint" data-edge={hint.edge}>{titles[hint.view]} · Dock {hint.edge}</div>}
  </div>;
}
