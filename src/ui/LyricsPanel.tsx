// Lyrics panel (Ctrl+Shift+L): the whole song as a list with the line and
// word being sung highlighted, for checking and fixing sync. Click a line to
// make it start now; −100 / +100 nudge the offset (Ctrl+Alt+← / → work
// anywhere, see useSyncHotkeys). This was the Phase 2 view; the stage now
// shows the styles. Lines render once through React and the frame loop only
// moves the highlight, so nothing re-renders per frame.
import { Fragment, useEffect, useRef, useState } from "react";
import { onFrame } from "../engine/frameLoop";
import { playbackClock } from "../engine/playback";
import { lyricsStore, useLyricsState } from "../lyrics/lyricsStore";
import { ANTICIPATION_MS, locate } from "../lyrics/timing";
import type { LyricsDoc } from "../lyrics/types";
import { mediaStore, useMediaState } from "../media/mediaStore";
import type { TrackInfo } from "../media/types";
import { statusMessage } from "../stage/content";
import "./LyricsPanel.css";

const SOURCE_LABELS = { lrclib: "LRCLIB", cache: "Saved", local: "Your file" } as const;

export function LyricsPanel() {
  const [open, setOpen] = useState(false);
  const { track } = useMediaState();
  const { payload, doc } = useLyricsState();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.code === "KeyL") {
        event.preventDefault();
        setOpen((shown) => !shown);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!open) return null;
  const mine = payload && track && payload.trackKey === track.trackKey ? payload : null;
  const ready = doc && mine && doc.trackKey === mine.trackKey ? doc : null;
  const status = track && !ready ? statusMessage(track, mine) : null;

  return (
    <section className="lyrics" aria-label="Lyrics">
      <div className="lyrics__bar">
        <span>Lyrics</span>
        <button type="button" onClick={() => setOpen(false)} title="Close (Ctrl+Shift+L)">
          ✕
        </button>
      </div>
      {track && <Header track={track} doc={ready} />}
      {ready && <TimedLyrics doc={ready} />}
      {!track && <p className="lyrics__status">Nothing playing.</p>}
      {status && (
        <div className="lyrics__status">
          <p>{status.title}</p>
          {status.hint && <p className="lyrics__hint">{status.hint}</p>}
        </div>
      )}
    </section>
  );
}

function Header({ track, doc }: { track: TrackInfo; doc: LyricsDoc | null }) {
  return (
    <header className="lyrics__header">
      <div className="lyrics__track">
        <span className="lyrics__title">{track.title}</span>
        <span className="lyrics__artist">{track.artist}</span>
      </div>
      <div className="lyrics__tools">
        {doc && (
          <>
            <span className="lyrics__chip">{SOURCE_LABELS[doc.source]}</span>
            <span className="lyrics__chip">
              {doc.synced ? (doc.wordTiming === "exact" ? "word-synced" : "synced") : "unsynced"}
            </span>
            <div className="lyrics__offset" role="group" aria-label="Sync offset">
              <button
                type="button"
                onClick={() => lyricsStore.nudge(-100)}
                title="Lyrics later (Ctrl+Alt+←)"
              >
                −100
              </button>
              <span title="+ means lyrics earlier">
                {doc.offsetMs > 0 ? "+" : ""}
                {doc.offsetMs} ms
              </span>
              <button
                type="button"
                onClick={() => lyricsStore.nudge(100)}
                title="Lyrics earlier (Ctrl+Alt+→)"
              >
                +100
              </button>
              <button
                type="button"
                onClick={() => lyricsStore.resetOffset()}
                disabled={doc.offsetMs === 0}
                title="Reset (Ctrl+Alt+0)"
              >
                reset
              </button>
            </div>
          </>
        )}
        <button
          type="button"
          className="lyrics__refetch"
          onClick={() => {
            void mediaStore.resync();
            void lyricsStore.refetch();
          }}
          title="Look the lyrics up again"
        >
          ⟳
        </button>
      </div>
    </header>
  );
}

function TimedLyrics({ doc }: { doc: LyricsDoc }) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const lines = Array.from(list.querySelectorAll<HTMLElement>("[data-line]"));
    for (const el of lines) el.classList.remove("is-current", "is-past");
    for (const el of list.querySelectorAll("[data-word]"))
      el.classList.remove("is-current", "is-sung");
    let shownLine = -2;
    let shownWord = -2;
    return onFrame(({ positionMs }) => {
      // A little ahead of the song, like the stage, so the highlight lands on the voice.
      const at = locate(doc.lines, positionMs + doc.offsetMs + ANTICIPATION_MS);
      if (at.line !== shownLine) {
        // Leaving a line: clear its word highlights too, or it stays lit.
        const leaving = lines[shownLine];
        leaving?.classList.remove("is-current");
        leaving?.querySelectorAll("[data-word]").forEach((word) => {
          word.classList.remove("is-sung", "is-current");
        });
        lines.forEach((el, i) => el.classList.toggle("is-past", i < at.line));
        const el = lines[at.line];
        if (el) {
          el.classList.add("is-current");
          el.scrollIntoView({ block: "center", behavior: "smooth" });
        } else {
          // Before the first line (song start, or a seek back): show the top.
          list.scrollTo({ top: 0, behavior: "smooth" });
        }
        shownLine = at.line;
        shownWord = -2;
      }
      if (at.word !== shownWord) {
        lines[at.line]?.querySelectorAll("[data-word]").forEach((word, j) => {
          word.classList.toggle("is-sung", j < at.word);
          word.classList.toggle("is-current", j === at.word);
        });
        shownWord = at.word;
      }
    });
  }, [doc]);

  return (
    <div className="lyrics__list" ref={listRef}>
      <div className="lyrics__spacer" />
      {doc.lines.map((line, i) =>
        line.kind === "gap" ? (
          <p key={i} data-line={i} className="lyrics__line is-gap" aria-hidden="true">
            ♪
          </p>
        ) : (
          <p
            key={i}
            data-line={i}
            className="lyrics__line"
            onClick={() => lyricsStore.syncLineToNow(i, playbackClock.positionMs)}
            title="Click to make this line start now"
          >
            {line.words.map((word, j) => (
              <Fragment key={j}>
                <span data-word={j} className="lyrics__word">
                  {word.text}
                </span>
                {word.spaceAfter ? " " : null}
              </Fragment>
            ))}
          </p>
        ),
      )}
      <div className="lyrics__spacer" />
    </div>
  );
}
