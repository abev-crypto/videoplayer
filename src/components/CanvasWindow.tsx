import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { assetUrl, canvasFiles, observeWorkspace, openWorkspace, previewFile } from "../infrastructure/workspace";
import type { Point, WorkspaceUpdate } from "../infrastructure/workspace";
import { Icon } from "./Icon";

type Card = Point & { path: string; width: number; ratio: number; note: string; hidden?: boolean };
type Camera = Point & { zoom: number };
type Drag = Point & { pointer: number; card?: Card; resize: boolean; origin: Camera };
const storage = "videotape.canvas.v1";
const initial: Camera = { x: 0, y: 0, zoom: 1 };
function readLayout(): Card[] {
  try {
    const data = JSON.parse(localStorage.getItem(storage) ?? "[]");
    return Array.isArray(data) ? data.filter(c => c && typeof c.path === "string" && typeof c.note === "string" &&
      Number.isFinite(c.x) && Number.isFinite(c.y) && c.width >= 48 && c.width <= 4000 && c.ratio > 0) : [];
  } catch { return []; }
}
async function aspect(path: string) {
  const img = new Image();
  img.src = assetUrl(path);
  try { await img.decode(); } catch { return 16 / 9; }
  return img.naturalWidth / img.naturalHeight || 16 / 9;
}

function place(cards: Card[], width: number, height: number): Point {
  // Find a free slot without rearranging manually positioned references.
  for (let i = 0; i < 1000; i++) {
    const x = (i % 3) * 316, y = Math.floor(i / 3) * 228;
    if (!cards.some(c => !c.hidden && x < c.x + c.width + 16 && x + width + 16 > c.x &&
      y < c.y + c.width / c.ratio + 32 && y + height + 32 > c.y)) return { x, y };
  }
  return { x: 0, y: Math.max(...cards.map(c => c.y + c.width / c.ratio)) + 32 };
}
function fit(cards: Card[], area: HTMLElement): Camera {
  const shown = cards.filter(card => !card.hidden);
  if (!shown.length) return initial;
  const left = Math.min(...shown.map(c => c.x)), top = Math.min(...shown.map(c => c.y));
  const width = Math.max(...shown.map(c => c.x + c.width)) - left;
  const height = Math.max(...shown.map(c => c.y + c.width / c.ratio + 28)) - top;
  const zoom = Math.max(.01, Math.min(1.5, (area.clientWidth - 36) / width, (area.clientHeight - 24) / height));
  return { x: (area.clientWidth - width * zoom) / 2 - left * zoom, y: (area.clientHeight - height * zoom) / 2 - top * zoom, zoom };
}

export function CanvasWindow() {
  const area = useRef<HTMLDivElement>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [camera, setCamera] = useState(initial);
  const [selected, select] = useState("");
  const [error, setError] = useState("");
  const drag = useRef<Drag | null>(null);
  const view = useRef(camera);
  view.current = camera;
  const latestCards = useRef(cards);
  latestCards.current = cards;
  useEffect(() => {
    const host = area.current!;
    const panel = host.closest<HTMLElement>(".workspace")!;
    let width = panel.clientWidth, height = panel.clientHeight;
    const observer = new ResizeObserver(() => {
      if (width === panel.clientWidth && height === panel.clientHeight) return;
      width = panel.clientWidth; height = panel.clientHeight;
      if (host.clientWidth && host.clientHeight && !drag.current) setCamera(fit(latestCards.current, host));
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);
  const current = cards.find(c => c.path === selected && !c.hidden);
  const visible = cards.filter(c => !c.hidden);
  function report(reason: unknown) { setError(String(reason)); }
  function edit(path: string, changes: Partial<Card>) {
    setCards(items => items.map(c => c.path === path ? { ...c, ...changes } : c));
  }
  useEffect(() => {
    let disposed = false;
    // Serialize refreshes so an older directory snapshot cannot undo a later drop.
    let queue = Promise.resolve();
    function refresh(update?: WorkspaceUpdate) {
      queue = queue.then(async () => {
        const paths = await canvasFiles();
        const el = area.current;
        if (!el || disposed) return;
        const saved = readLayout().filter(c => paths.includes(c.path));
        const additions = new Map(saved.map(card => [card.path, card]));
        for (const path of paths) {
          if (additions.has(path)) continue;
          const ratio = await aspect(path);
          if (disposed) return;
          const width = Math.max(48, Math.min(284, 192 * ratio));
          const origin = place([...additions.values()], width, width / ratio);
          additions.set(path, { ...origin, path, width, ratio, note: "" });
        }
        const { x, y, zoom } = view.current;
        const bounds = el.getBoundingClientRect();
        const card = update && additions.get(update.path);
        if (card && update?.point) {
          const { point } = update;
          card.width = Math.max(48, Math.min(4000, Math.min(300, bounds.width * .48, bounds.height * .65 * card.ratio) / zoom));
          card.x = (point.x - bounds.left - x) / zoom - card.width / 2;
          card.y = (point.y - bounds.top - y) / zoom - card.width / (2 * card.ratio);
        }
        setCards(old => {
          const kept = old.filter(c => additions.has(c.path));
          const existing = new Set(kept.map(c => c.path));
          return kept.concat([...additions.values()].filter(c => !existing.has(c.path)));
        });
        if (!update?.point) setCamera(fit([...additions.values()], el));
        if (update) select(update.path);
      }).catch(report);
    }
    const stop = observeWorkspace<WorkspaceUpdate>("workspace-canvas-updated", refresh, report);
    refresh();
    return () => { disposed = true; stop?.(); };
  }, []);
  useEffect(() => {
    if (!cards.length || drag.current) return;
    try { localStorage.setItem(storage, JSON.stringify(cards)); }
    catch { report("Canvas layout could not be saved."); }
  }, [cards]);
  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary) return;
    const target = e.target as HTMLElement;
    const path = target.closest<HTMLElement>("[data-path]")?.dataset.path;
    const card = cards.find(c => c.path === path);
    select(path || "");
    target.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, card, resize: !!target.closest(".ws-resize"), origin: camera };
    if (card) setCards(items => items.filter(c => c.path !== path).concat(card));
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y, z = d.origin.zoom;
    if (!d.card) setCamera({ x: d.origin.x + dx, y: d.origin.y + dy, zoom: z });
    else edit(d.card.path, d.resize ? { width: Math.max(48, Math.min(4000, d.card.width + dx / z)) }
      : { x: d.card.x + dx / z, y: d.card.y + dy / z });
  }
  function finish() {
    if (!drag.current) return;
    drag.current = null;
    setCards(items => items.slice());
  }
  function hide() {
    if (current) { edit(current.path, { hidden: true }); select(""); }
  }
  function zoomBy(factor: number, center: Point) {
    if (drag.current) return;
    setCamera(c => {
      const zoom = Math.min(6, Math.max(.025, c.zoom * factor));
      return { zoom, x: center.x - (center.x - c.x) * zoom / c.zoom, y: center.y - (center.y - c.y) * zoom / c.zoom };
    });
  }
  const fitAll = () => setCamera(fit(cards, area.current!));
  return <div className="ws-canvas">
    <header><small>{visible.length} pinned</small>
      {visible.length < cards.length && <button onClick={() => {
        const all = cards.map(c => ({ ...c, hidden: false }));
        setCards(all); setCamera(fit(all, area.current!));
      }}>Show hidden</button>}
      <button onClick={fitAll} title="Fit all" disabled={!visible.length}>Fit · {Math.round(camera.zoom * 100)}%</button>
      <button onClick={() => void openWorkspace("explorer").catch(report)}><Icon name="folder" size={15}/>Explorer</button>
    </header>
    {error && <div role="alert">{error}</div>}
    <div className="ws-board" ref={area} style={{ backgroundPosition: camera.x + "px " + camera.y + "px" }}
      onPointerDown={start} onPointerMove={move} onPointerUp={finish} onLostPointerCapture={finish} onPointerCancel={finish}
      onWheel={e => {
        const b = e.currentTarget.getBoundingClientRect();
        zoomBy(Math.exp(-Math.sign(e.deltaY) * .14), { x: e.clientX - b.x, y: e.clientY - b.y });
      }}>
      {!visible.length && <div className="ws-empty"><Icon name="pin" size={32}/><b>Pin your first reference</b>
        <span>Shift + drag a video frame here, or pin an image in Explorer.</span>
        <span>For motion, set I/O and choose Workspace → Pin I/O as GIF.</span></div>}
      {visible.map((card, index) => {
        const active = selected === card.path;
        return <div className="ws-card" key={card.path} data-path={card.path} data-selected={active}
          style={{ left: camera.x + card.x * camera.zoom, top: camera.y + card.y * camera.zoom, width: card.width * camera.zoom }}>
          <button className="ws-ref" aria-label={"Reference " + (index + 1)} aria-pressed={active}
            onKeyDown={e => { if (e.key === "Delete" && active) hide(); }}
            onClick={() => select(card.path)} onDoubleClick={() => void previewFile(card.path).catch(report)}>
            <img src={assetUrl(card.path)} alt="" draggable={false}
              onError={() => report("Could not display " + card.path)}
              onLoad={e => {
                const ratio = e.currentTarget.naturalWidth / e.currentTarget.naturalHeight;
                if (ratio && ratio !== card.ratio) edit(card.path, { ratio });
              }}/>
          </button>
          {active && <div className="ws-resize"/>}
          {card.note && <span className="ws-caption">{card.note}</span>}
        </div>;
      })}
    </div>
    <footer>{current ? <>
      <span>{current.path.split(".").pop()?.toUpperCase()}</span>
      <input aria-label="Reference note" value={current.note} placeholder="Add a note…" maxLength={180}
        onChange={e => edit(current.path, { note: e.target.value })}/>
      <button onClick={() => void previewFile(current.path).catch(report)}>Preview</button>
      <button onClick={hide}>Hide</button>
    </> : "Wheel to zoom · Drag to move · Double-click to preview"}</footer>
  </div>;
}
