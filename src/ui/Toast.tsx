// Short notices at the top of the window (a dropped lyrics file, a new sync
// offset). Each one disappears on its own after a few seconds.
import { useEffect } from "react";
import { lyricsStore, useLyricsState } from "../lyrics/lyricsStore";
import "./Toast.css";

export function Toast() {
  const { notice } = useLyricsState();

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => lyricsStore.dismissNotice(), notice.isError ? 5_000 : 2_500);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!notice) return null;
  return (
    <div key={notice.at} className={`toast${notice.isError ? " is-error" : ""}`} role="status">
      {notice.message}
    </div>
  );
}
