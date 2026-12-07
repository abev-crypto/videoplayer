import {CommandButton,TextArea} from './Controls';
import { useMemo, useState } from "react";
import type { RefObject } from "react";
import { useTimeDisplay } from "./TimeDisplay";
import { sortedMarkers } from "../domain/review";
import type { MarkerColor } from "../shared/contracts";
import type { Player } from "../hooks/usePlayer";
import { Icon } from "./Icon";
import { AnnotationList } from "./AnnotationList";
import {useShortcuts} from './ShortcutProvider';

export function ReviewPanel({
  player: p,
  noteRef,
  filter = "",
}: {
  player: Player;
  noteRef: RefObject<HTMLTextAreaElement | null>;
  filter?: string;
}) {
  const display = useTimeDisplay();
  const shortcuts=useShortcuts();
  const [text, setText] = useState("");
  const [color, setColor] = useState<MarkerColor>("amber");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const markers = useMemo(
    () =>
      sortedMarkers(p.review.markers).filter(
        (marker) =>
          marker.text.toLowerCase().includes(filter.toLowerCase()),
      ),
    [p.review.markers, filter],
  );
  const add = () => {
    if (!p.media) return;
    p.addMarker(text, color);
    setText("");
  };
  return (
    <aside className="review-panel" data-empty={p.review.markers.length===0&&!p.review.annotations?.length||undefined}>
      <div className="marker-list">
        {markers.length ? (
          <ol>
            {markers.map((marker, index) => (
              <li
                className={`marker-card ${marker.resolved ? "resolved" : ""}`}
                key={marker.id}
                data-marker-id={marker.id}
              >
                <div className="marker-card-top">
                  <CommandButton label="Jump to timestamp"
                    className={`marker-time color-${marker.color}`}
                    disabled={!p.canNavigateTo(marker.time)} onClick={() => {if(p.canNavigateTo(marker.time))p.seek(marker.time);}}
                  >
                    <Icon name="marker" size={13} />
                    {display.format(marker.time)}{display.mode === "frames" ? " f" : ""}
                  </CommandButton>
                  <span className="marker-index">
                    {(index + 1).toString().padStart(2, "0")}
                  </span>
                </div>
                {editing === marker.id ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      p.editMarker(marker.id, { text: editText });
                      setEditing(null);
                    }}
                  >
                    <TextArea
                      aria-label="Edit comment"
                      autoFocus
                      value={editText}
                      onChange={(event) => setEditText(event.target.value)}
                    />
                    <div className="edit-actions">
                      <CommandButton label="Cancel" type="button" onClick={() => setEditing(null)}>
                        Cancel
                      </CommandButton>
                      <CommandButton label="Save" type="submit">Save</CommandButton>
                    </div>
                  </form>
                ) : (
                  <CommandButton label="Jump to timestamp" variant="content"
                    className="marker-text"
                    disabled={!p.canNavigateTo(marker.time)} onClick={() => {if(p.canNavigateTo(marker.time))p.seek(marker.time);}}
                  >
                    {marker.text || "Marker"}
                  </CommandButton>
                )}
                <div className="marker-actions">
                  <CommandButton label={
                      marker.resolved ? "Mark unresolved" : "Mark resolved"
                    }
                    className={marker.resolved ? "checked" : ""}
                    aria-label={
                      marker.resolved ? "Mark unresolved" : "Mark resolved"
                    }
                    onClick={() =>
                      p.editMarker(marker.id, { resolved: !marker.resolved })
                    }
                  >
                    <Icon name="check" size={13} />
                    {marker.resolved ? "Resolved" : "Resolve"}
                  </CommandButton>
                  <div>
                    <CommandButton label="Loop to next marker" variant="icon"
                      aria-label="Loop to next marker"
                      onClick={() => p.loopMarker(marker.id)}
                    >
                      <Icon name="loop" size={14} />
                    </CommandButton>
                    <CommandButton retainFocus label="Edit comment" variant="icon"
                      aria-label="Edit comment"
                      onClick={() => {
                        setEditing(marker.id);
                        setEditText(marker.text);
                      }}
                    >
                      <Icon name="comment" size={14} />
                    </CommandButton>
                    <CommandButton label="Delete marker" variant="icon"
                      aria-label="Delete marker"
                      onClick={() => p.deleteMarker(marker.id)}
                    >
                      <Icon name="trash" size={14} />
                    </CommandButton>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <div className="empty-markers">
            <div className="empty-note-icon">
              <Icon name="marker" size={24} />
            </div>
            <h3>
              {filter
                ? "No matching comments"
                : "Add a note"}
            </h3>
            <p>
              {!filter && "Add a marker at any moment."}
              <br />
              Keep comments attached to their timestamps.
            </p>
            {!filter && (
              <span>
                <kbd>{shortcuts.label('notes')}</kbd> to add a comment
              </span>
            )}
          </div>
        )}
      </div>
      <div className="note-composer">
        <AnnotationList player={p}/>
        <div className="composer-label">
          <label htmlFor="new-note">Add comment</label>
          <span className={`composer-time color-${color}`}>
            <span className="tiny-dot" />
            {display.format(p.time)}{display.mode === "frames" ? " f" : ""}
          </span>
        </div>
        <TextArea
          ref={noteRef}
          id="new-note"
          placeholder={
            p.media
              ? "What did you notice at this moment?"
              : "Open a video to start reviewing"
          }
          value={text}
          disabled={!p.media}
          maxLength={20000}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (
              (event.ctrlKey || event.metaKey) &&
              event.key === "Enter" &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              add();
            }
          }}
        />
        <div className="composer-bottom">
          <div className="marker-colors" role="group" aria-label="Marker color">
            {(["lime", "blue", "amber", "rose"] as const).map(
              (value, index) => (
                <CommandButton variant="swatch" label={["Lime", "Blue", "Amber", "Rose"][index]}
                  key={value}
                  className={`color-choice color-${value} ${color === value ? "selected" : ""}`}
                  aria-label={["Lime", "Blue", "Amber", "Rose"][index]}
                  aria-pressed={color === value}
                  onClick={() => setColor(value)}
                >
                  <span />
                </CommandButton>
              ),
            )}
          </div>
          <CommandButton label="Add" className="add-note" disabled={!p.media} onClick={add}>
            <Icon name="plus" size={14} />
            Add<kbd>Ctrl ↵</kbd>
          </CommandButton>
        </div>
      </div>
      {p.saveState === "Save failed" && <div className="review-save-error" role="alert">Could not save notes.</div>}
    </aside>
  );
}
