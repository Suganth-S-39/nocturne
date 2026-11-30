// The source pill (PROMPT.md §11.1): one round icon per music app Nocturne
// found, using the app's own icon from Windows, with a status dot (green =
// playing). Clicking an icon opens its panel: status, Pin (follow this app
// even while another one plays) and Open. With no app found, the pill says
// so and its panel explains what to do.
import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { mediaStore, useMediaState } from "../../media/mediaStore";
import type { SourceInfo } from "../../media/types";
import { uiStore, useUiValue } from "../uiStore";
import { PinIcon } from "./icons";

const STATUS_TEXT = {
  playing: "Playing now",
  paused: "Paused",
  idle: "Open, nothing playing",
} as const;

/** Object URLs of the apps' icons, fetched once per app. */
const icons = new Map<string, Promise<string | null>>();

function loadIcon(sourceAppId: string): Promise<string | null> {
  let icon = icons.get(sourceAppId);
  if (!icon) {
    icon = isTauri()
      ? invoke<ArrayBuffer>("media_app_icon", { sourceAppId })
          .then((png) => URL.createObjectURL(new Blob([png], { type: "image/png" })))
          .catch(() => null)
      : Promise.resolve(null);
    icons.set(sourceAppId, icon);
  }
  return icon;
}

function AppIcon({ source, large = false }: { source: SourceInfo; large?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void loadIcon(source.sourceAppId).then((loaded) => {
      if (alive) setUrl(loaded);
    });
    return () => {
      alive = false;
    };
  }, [source.sourceAppId]);
  const className = `app-icon${large ? " app-icon--large" : ""}`;
  return url ? (
    <img className={className} src={url} alt="" draggable={false} />
  ) : (
    <span className={`${className} app-icon--letter`} aria-hidden="true">
      {source.displayName.slice(0, 1)}
    </span>
  );
}

export function SourcePill() {
  const { sources } = useMediaState();
  const panel = useUiValue((s) => s.panel);
  const sourceId = useUiValue((s) => s.sourceId);
  if (sources.length === 0) {
    return (
      <button
        type="button"
        className={`pill pill--text${panel === "source" ? " is-active" : ""}`}
        onClick={() => uiStore.togglePanel("source", null)}
      >
        No music app
      </button>
    );
  }
  return (
    <div className="pill">
      {sources.map((source) => (
        <button
          key={source.sourceAppId}
          type="button"
          className={`source-button${panel === "source" && sourceId === source.sourceAppId ? " is-active" : ""}`}
          aria-label={`${source.displayName}: ${STATUS_TEXT[source.status]}`}
          title={source.displayName}
          onClick={() => uiStore.togglePanel("source", source.sourceAppId)}
        >
          <AppIcon source={source} />
          <span className={`source-button__dot is-${source.status}`} />
          {source.isPinned && <PinIcon className="source-button__pin" />}
        </button>
      ))}
    </div>
  );
}

export function SourcePanel() {
  const { sources } = useMediaState();
  const sourceId = useUiValue((s) => s.sourceId);
  const source = sources.find((s) => s.sourceAppId === sourceId);

  if (!source) {
    return (
      <div className="panel panel--narrow">
        <p className="panel-title">No music app found</p>
        <p className="panel-text">
          Open Spotify or the YouTube Music app and play a song. Nocturne picks it up by itself.
        </p>
      </div>
    );
  }

  return (
    <div className="panel panel--narrow">
      <div className="source-head">
        <AppIcon source={source} large />
        <div>
          <p className="panel-title">{source.displayName}</p>
          <p className="source-head__status">
            <span className={`source-button__dot source-button__dot--inline is-${source.status}`} />
            {STATUS_TEXT[source.status]}
            {source.isActive && " · showing its lyrics"}
          </p>
        </div>
      </div>
      <p className="panel-text">
        {source.isPinned
          ? "Pinned: Nocturne follows this app even when another one plays."
          : "When several apps play, Nocturne follows the most recent one. Pin this app to always follow it."}
      </p>
      <div className="panel-footer panel-footer--end">
        <button
          type="button"
          className="pill-button"
          onClick={() => void invoke("media_open_app", { sourceAppId: source.sourceAppId })}
        >
          Open app
        </button>
        <button
          type="button"
          className="pill-button pill-button--primary"
          onClick={() => void mediaStore.pin(source.isPinned ? null : source.sourceAppId)}
        >
          {source.isPinned ? "Unpin" : "Pin"}
        </button>
      </div>
    </div>
  );
}
