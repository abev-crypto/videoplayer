import { useEffect, useMemo, useRef, useState } from "react";
import { observeWorkspace, openWorkspace, pinImage, previewFile, scanExplorer, thumbnail } from "../infrastructure/workspace";
import type { ExplorerEntry, Listing, WorkspaceUpdate } from "../infrastructure/workspace";
import { Icon } from "./Icon";

function Tile({ file, recent, report }: { file: ExplorerEntry; recent: boolean; report(reason: unknown): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string>();
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        thumbnail(file.path, controller.signal, setUrl, () => setBroken(true));
      }
    }, { rootMargin: "150px" });
    observer.observe(ref.current!);
    return () => { controller.abort(); observer.disconnect(); };
  }, [file.path]);
  useEffect(() => { if (recent) ref.current?.scrollIntoView({ block: "nearest" }); }, [recent]);
  return <div className="ws-tile" ref={ref} data-recent={recent}>
    <button className="ws-preview" title={file.path} onClick={() => void previewFile(file.path).catch(report)}>
      <span className="ws-image">{url ? <img src={url} alt="" draggable={false}/> : broken ? "No preview" : null}
        {!file.image && <i><Icon name="play" size={13}/></i>}
      </span>
      <span>{file.name}</span>
    </button>
    {file.image && <button className="ws-pin" aria-label={"Pin " + file.name} title="Pin to Canvas"
      onClick={() => void pinImage(file.path).catch(report)}><Icon name="pin" size={14}/></button>}
  </div>;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function ExplorerWindow() {
  const [listing, setListing] = useState<Listing>();
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState("");
  const [error, setError] = useState("");
  const serial = useRef(0);
  function report(reason: unknown) { setError(String(reason)); }
  async function load(pick = false, recursive?: boolean, saved = "") {
    const id = ++serial.current;
    setError(""); setLoading(true);
    try {
      const next = await scanExplorer(pick, recursive);
      if (id !== serial.current) return;
      setListing(next); setRecent(saved);
      if (pick || saved) setSearch("");
    } catch (reason) {
      if (id === serial.current) report(reason);
    } finally { if (id === serial.current) setLoading(false); }
  }
  useEffect(() => {
    const stop = observeWorkspace<WorkspaceUpdate>("workspace-explorer-updated", update => void load(false, undefined, update.path), report);
    void load();
    return () => { stop?.(); serial.current++; };
  }, []);
  const groups = useMemo(() => {
    const files = (listing?.entries ?? []).filter(item => (item.folder + "/" + item.name).toLowerCase().includes(search.toLowerCase()));
    const grouped = new Map<string, ExplorerEntry[]>();
    for (const file of files.sort((a, b) => collator.compare(a.folder, b.folder) || collator.compare(a.name, b.name))) {
      if (!grouped.has(file.folder)) grouped.set(file.folder, []);
      grouped.get(file.folder)!.push(file);
    }
    return grouped;
  }, [listing, search]);
  const root = listing?.root;
  return <div className="ws-explorer">
    <header>
      <button className="ws-action" disabled={loading} onClick={() => void load(true)}>Choose scope…</button>
      <button onClick={() => void openWorkspace("canvas").catch(report)}><Icon name="layers" size={15}/>Canvas</button>
    </header>
    {root && <>
      <div className="ws-scope"><small>Scope &amp; PNG destination</small><span title={root}>{root}</span></div>
      <div className="ws-tools">
        <input type="search" aria-label="Search scope" placeholder="Search scope" value={search} onChange={e => setSearch(e.target.value)}/>
        <label><input type="checkbox" checked={listing.recursive} disabled={loading} onChange={e => void load(false, e.target.checked)}/>Subfolders</label>
        <button onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh"><Icon name="reset" size={15}/></button>
      </div>
    </>}
    {error && <div role="alert">{error}</div>}
    <div className="ws-library">
      {!root && !loading && <div className="ws-empty"><Icon name="folder" size={34}/><b>Choose a folder to explore</b>
        <span>Frames dropped here are saved in that folder.</span></div>}
      {root && !groups.size && !loading && <div className="ws-empty">No matching images or videos</div>}
      {[...groups].map(([folder, files]) => <section key={folder}>
        <h2 title={folder || root!}><Icon name="folder" size={14}/><span>{folder || root?.split(/[\\/]/).pop() || root}</span><small>{files.length}</small></h2>
        <div className="ws-grid">{files.map(file => <Tile key={file.path} file={file} recent={recent === file.path} report={report}/>)}</div>
      </section>)}
    </div>
    <footer>{loading ? "Scanning…" : listing?.limited ? "Scan limit reached · Choose a smaller scope" :
      recent ? "Saved " + recent.split(/[\\/]/).pop() : "Shift + drag from Preview to save a PNG"}
      {!!listing?.skipped && <span>{listing.skipped} skipped</span>}</footer>
  </div>;
}
