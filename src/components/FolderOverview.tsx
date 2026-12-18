import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { FolderSort } from "../domain/playlist";
import { LoadOperation } from "../hooks/loadOperation";
import type { FolderNavigation } from "../hooks/useFolderNavigation";
import type { Player } from "../hooks/usePlayer";
import { desktop } from "../infrastructure/desktop";
import type { SiblingVideo } from "../shared/contracts";
import { Choice } from "./Controls";
import { Icon } from "./Icon";
import "./folder-overview.css";

// Submit only a few requests to the native decoder. Scrolling removes queued
// work synchronously and cancels any in-flight requests owned by old tiles.
function thumbnailQueue(id: string) {
  const waiting = new Set<() => void>();
  let active = 0;
  function pump() {
    while (active < 3 && waiting.size) {
      const next = waiting.values().next().value!;
      waiting.delete(next);
      active++;
      next();
    }
  }
  return (name: string, receive: (url: string) => void) => {
    let operation: LoadOperation | undefined;
    const start = () => {
      const task = operation = new LoadOperation("overview", name, desktop.cancelOperation);
      void desktop.siblingThumbnail(id, name, task.operationId).catch(() => "").then(url => {
        if (!task.signal.aborted) receive(url);
        task.complete();
        active--;
        pump();
      });
    };
    waiting.add(start);
    pump();
    return () => { waiting.delete(start); operation?.cancel(); };
  };
}

const Preview = memo(function Preview({ name, request }: {
  name: string; request: ReturnType<typeof thumbnailQueue>;
}) {
  const [url, setUrl] = useState<string>();
  useEffect(() => request(name, setUrl), [name, request]);
  if (url === undefined) return <span className="thumb-loading"/>;
  if (!url) return <span className="thumb-error">Preview unavailable</span>;
  return <img src={url} alt="" draggable={false} onError={() => setUrl("")}/>;
});

const easing = "cubic-bezier(.18,.78,.22,1)";
const filters = ["All", "Images", "Videos"] as const;
const modified = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
function fileDetail(file: SiblingVideo, sort: FolderSort) {
  if (sort === "modified" && file.modified) return modified.format(file.modified);
  const bytes = file.size ?? 0;
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.ceil(bytes / 1024) + " KB";
}

export function FolderOverview({folder, player, motion, accent}: {folder: FolderNavigation; player: Player; motion: boolean; accent: string}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const entered = useRef(false);
  const wasPlaying = useRef(player.playing);
  const [filter, setFilter] = useState<typeof filters[number]>("All");
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [scroll, setScroll] = useState(0);
  const { files, images, sort, descending, tileSize } = folder;
  const { id, path } = player.media!;
  const request = useMemo(() => thumbnailQueue(id), [id]);
  const directory = path.slice(0, Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")));
  const visible = useMemo(() => filter === "All" ? files : filter === "Images" ? images : files.filter(f => !f.image),
    [filter, files, images]);
  const current = visible.findIndex(file => file.path === path);
  const gap = 14;
  const columns = Math.max(1, Math.floor((box.width + gap) / (tileSize + gap)));
  const pitch = (box.width + gap) / columns;
  const height = Math.round((pitch - gap) * .64) + 60;
  const start = Math.max(0, Math.floor(scroll / height) - 1) * columns;
  const end = Math.ceil((scroll + box.height) / height + 1) * columns;

  useLayoutEffect(() => {
    const modal = dialog.current!, area = viewport.current!;
    modal.showModal();
    if (wasPlaying.current) player.pause();
    const resize = () => setBox({width: area.clientWidth, height: area.clientHeight});
    const observer = new ResizeObserver(resize);
    observer.observe(area);
    resize();
    return () => { observer.disconnect(); modal.close(); };
  }, []);
  useLayoutEffect(() => {
    const area = viewport.current!;
    area.scrollTop = Math.max(0, (Math.floor(current / columns) + .5) * height - box.height / 2);
    setScroll(area.scrollTop);
  }, [current, columns, height, box.height, filter]);

  useLayoutEffect(() => {
    const modal = dialog.current!, area = viewport.current!;
    if (!box.width || entered.current || area.scrollTop !== scroll) return;
    const selected = area.querySelector<HTMLElement>("[aria-current=true]");
    if (!selected) return;
    entered.current = true;
    selected.focus({preventScroll: true});
    if (!motion) return;
    const rect = selected.getBoundingClientRect();
    modal.style.transformOrigin = (rect.x + rect.width / 2) + "px " + (rect.y + rect.height / 2) + "px";
    modal.animate([{opacity:0, transform:"scale(1.17)"}, {opacity:1, transform:"scale(1)"}],
      {duration:290, easing});
  }, [box, scroll, motion, current]);

  async function close(file?: SiblingVideo, slides = false, target?: HTMLElement) {
    if (closing.current) return;
    closing.current = true;
    const modal = dialog.current!;
    // Start the jump while the overview is retracting. Do not add the
    // animation duration to decoding time, even when the target is cached.
    const jumping = !slides && file && file.path !== path;
    if (jumping) folder.stopSlides();
    const opened = jumping ? folder.openFile(file).catch(reason => { player.report(reason); return false; }) : null;
    const tile = target ?? modal.querySelector<HTMLElement>("[aria-current=true]");
    if (motion) {
      const rect = tile?.getBoundingClientRect();
      if (rect) modal.style.transformOrigin = (rect.x + rect.width / 2) + "px " + (rect.y + rect.height / 2) + "px";
      await modal.animate([{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.18)" }],
        { duration: 155, easing, fill: "forwards" }).finished.catch(() => {});
    }
    if (!modal.isConnected && !opened) return;
    if (modal.isConnected) folder.setOverview(false);
    if (slides) { await folder.startSlides(images); return; }
    if (file && opened) {
      if (await opened) {
        if (wasPlaying.current && !file.image) await player.play();
        return;
      }
    }
    if (wasPlaying.current) await player.play();
  }
  function key(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = Math.min(visible.length - 1, Math.max(index + step, 0));
    const area = viewport.current!, top = Math.floor(next / columns) * height;
    if (top < area.scrollTop || top + height > area.scrollTop + area.clientHeight)
      area.scrollTop = top - (area.clientHeight - height) / 2;
    setScroll(area.scrollTop);
    requestAnimationFrame(() => area.querySelector<HTMLElement>('[data-index="' + next + '"]')?.focus({preventScroll:true}));
  }
  return createPortal(<dialog ref={dialog} className="folder-overview" style={{"--accent": accent} as React.CSSProperties} aria-label="Folder overview" data-motion={motion}
    onCancel={e => { e.preventDefault(); void close().catch(player.report); }}>
    <div className="overview-title">
      <Icon name="folder" size={23}/>
      <div title={directory}><strong>{directory.split(/[\\/]/).pop() || directory}</strong>
        <small>{images.length} images · {files.length - images.length} videos</small></div>
      <button disabled={images.length < 2} onClick={() => void close(undefined, true).catch(player.report)}>
        <Icon name="play" size={16}/>Slideshow</button>
      <button aria-label="Close overview" title="Close (Esc)" onClick={() => void close().catch(player.report)}><Icon name="close" size={19}/></button>
    </div>
    <div className="overview-tools">
      <div>{filters.map(label => <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>
      <label>Sort by <Choice aria-label="Sort by" value={sort} onChange={e => folder.setSort(e.target.value as FolderSort)}>
        <option value="name">Name</option><option value="modified">Date modified</option>
        <option value="size">Size</option><option value="type">File type</option></Choice></label>
      <button aria-label={descending ? "Sort ascending" : "Sort descending"} title={descending ? "Descending" : "Ascending"}
        onClick={() => folder.setDescending(!descending)}>{descending ? "↓" : "↑"}</button>
      <label title="Thumbnail size"><Icon name="gallery" size={14}/><input type="range" aria-label="Thumbnail size"
        min="110" max="330" step="10" value={tileSize} onChange={e => folder.setTileSize(e.target.valueAsNumber)}/></label>
    </div>
    <div className="overview-scroll" ref={viewport} onScroll={e => setScroll(e.currentTarget.scrollTop)}>
      {!visible.length && <p>No {filter.toLowerCase()} in this folder</p>}
      <div style={{height: Math.ceil(visible.length / columns) * height}}>
        {box.width > 0 && visible.slice(start, end).map((file, i) => {
          const index = start + i;
          return <button key={file.path} data-index={index} className="overview-tile" aria-current={file.path === path}
            title={file.name} aria-label={file.name} onKeyDown={e => key(e, index)}
            style={{width: pitch - gap, height: height - gap,
              transform: "translate3d(" + (index % columns * pitch) + "px," + (Math.floor(index / columns) * height) + "px,0)"}}
            onClick={e => void close(file, false, e.currentTarget).catch(player.report)}>
            <span className="overview-picture">
              <Preview name={file.name} request={request}/>
              <span>{!file.image && <Icon name="play" size={12}/>}{file.name.split(".").pop()?.toUpperCase()}</span>
            </span>
            <strong>{file.name}</strong><small>{fileDetail(file, sort)}</small>
          </button>;
        })}
      </div>
    </div>
  </dialog>, document.body);
}

export function SlideControls({ folder, player }: { folder: FolderNavigation; player: Player }) {
  if (!folder.sequence) return null;
  const toggle = folder.paused ? "Resume slideshow" : "Pause slideshow";
  return <div className="slide-controls" role="group" aria-label="Slideshow" onMouseDown={e => {
    if ((e.target as Element).closest("button")) e.preventDefault();
  }}>
    <button aria-label="Previous slide" onClick={() => void folder.openAdjacent(-1).catch(player.report)}><Icon name="back"/></button>
    <button aria-label={toggle} title={toggle + " (Space)"} onClick={() => folder.setPaused(!folder.paused)}><Icon name={folder.paused ? "play" : "pause"}/></button>
    <button aria-label="Next slide" onClick={() => void folder.openAdjacent(1).catch(player.report)}><Icon name="next"/></button>
    <span>{folder.slideIndex + 1} / {folder.sequence.length}</span>
    <Choice aria-label="Slide duration" value={folder.seconds} onChange={e => { folder.setSeconds(+e.target.value); e.target.blur(); }}>
      {[1, 2, 3, 5, 10, 15, 30].map(s => <option key={s} value={s}>{s} s</option>)}
    </Choice>
    <button aria-label="Stop slideshow" title="Stop slideshow (Esc)" onClick={folder.stopSlides}><Icon name="close"/></button>
  </div>;
}
