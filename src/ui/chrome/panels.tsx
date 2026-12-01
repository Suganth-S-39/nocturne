// The Size, Font, Screen and Colors panels (PROMPT.md §11.3). Every change
// applies at once and is saved.
import { useEffect, useState } from "react";
import { lyricsStore, useLyricsState } from "../../lyrics/lyricsStore";
import { useMediaState } from "../../media/mediaStore";
import { SIZE_MAX, SIZE_MIN, withRecentColor, type ColorOverrides } from "../../settings/settings";
import { settingsStore, useSettings } from "../../settings/settingsStore";
import { shellBridge, useShell, type MonitorInfo } from "../../shell/bridge";
import { useAutoSync, type AutoSyncStatus } from "../../sync/autoSync";
import { FONT_IDS, FONTS } from "../../theme/fonts";
import { ColorPicker } from "./ColorPicker";
import { Row, Segmented, Switch } from "./controls";
import { CheckIcon } from "./icons";
import { Shortcuts } from "./Shortcuts";
import { YourBackgrounds } from "./YourBackgrounds";

const OFFSET_LIMIT_MS = 2_000;

export function SizePanel() {
  const { sizeScale } = useSettings();
  const fill = ((sizeScale - SIZE_MIN) / (SIZE_MAX - SIZE_MIN)) * 100;
  return (
    <div className="panel panel--narrow">
      <div className="size-slider">
        <span className="size-slider__a" aria-hidden="true">
          A
        </span>
        <input
          type="range"
          className="slider"
          aria-label="Lyrics size"
          min={SIZE_MIN}
          max={SIZE_MAX}
          step={0.05}
          value={sizeScale}
          style={{ "--fill": `${fill}%` } as React.CSSProperties}
          onChange={(event) => settingsStore.update({ sizeScale: Number(event.target.value) })}
        />
        <span className="size-slider__a size-slider__a--large" aria-hidden="true">
          A
        </span>
      </div>
      <div className="panel-footer">
        <span className="panel-value">{Math.round(sizeScale * 100)}%</span>
        <button
          type="button"
          className="pill-button"
          disabled={sizeScale === 1}
          onClick={() => settingsStore.update({ sizeScale: 1 })}
        >
          Reset
        </button>
      </div>
    </div>
  );
}

export function FontPanel() {
  const { font } = useSettings();
  return (
    <div className="panel panel--list" role="listbox" aria-label="Lyrics font">
      {FONT_IDS.map((id) => (
        <button
          key={id}
          type="button"
          role="option"
          aria-selected={id === font}
          className={`font-option${id === font ? " is-selected" : ""}`}
          style={{ fontFamily: FONTS[id].family }}
          onClick={() => settingsStore.update({ font: id })}
        >
          {FONTS[id].name}
          {id === font && <CheckIcon className="font-option__check" />}
        </button>
      ))}
    </div>
  );
}

/** "\\.\DISPLAY2" → "Display 2", plus its size. */
function monitorLabel(monitor: MonitorInfo): string {
  const name = monitor.name.replace(/^\\\\\.\\/, "").replace(/^DISPLAY(\d+)$/i, "Display $1");
  return `${name || "Display"} · ${monitor.width}×${monitor.height}`;
}

export function ScreenPanel() {
  const settings = useSettings();
  const shell = useShell();
  const { track } = useMediaState();
  const { doc, payload } = useLyricsState();
  const auto = useAutoSync();
  const [showKeys, setShowKeys] = useState(false);
  const current = doc && track && doc.trackKey === track.trackKey ? doc : null;
  const offset = current?.offsetMs ?? 0;
  const clamped = Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, offset));
  const fill = ((clamped + OFFSET_LIMIT_MS) / (2 * OFFSET_LIMIT_MS)) * 100;
  const floating = settings.mode === "overlay";
  const chosenMonitor =
    settings.fullscreenMonitor ?? shell.monitors.find((m) => m.current)?.name ?? "";

  useEffect(() => {
    void shellBridge.refreshMonitors();
  }, [settings.mode]);

  return (
    <div className="panel">
      <div className="panel-section">
        <span className="panel-section__title">Show lyrics in</span>
        <Segmented
          label="Window mode"
          value={settings.mode}
          onChange={(mode) => settingsStore.update({ mode })}
          choices={[
            { value: "window", label: "Window" },
            { value: "fullscreen", label: "Full screen" },
            { value: "overlay", label: "Floating" },
          ]}
        />
        {settings.mode === "fullscreen" && shell.monitors.length > 1 && (
          <Segmented
            label="Monitor for full screen"
            value={chosenMonitor}
            onChange={(fullscreenMonitor) => settingsStore.update({ fullscreenMonitor })}
            choices={shell.monitors.map((m) => ({ value: m.name, label: monitorLabel(m) }))}
          />
        )}
        {floating && (
          <span className="panel-row__note">
            Over everything, out of the taskbar. Lock it to click through it.
          </span>
        )}
      </div>
      <div className="panel-section">
        <span className="panel-section__title">Background</span>
        <Segmented
          label="Background"
          value={settings.background}
          onChange={(background) => settingsStore.update({ background })}
          choices={[
            { value: "gradient", label: "Gradient" },
            { value: "albumBlur", label: "Album art", hint: "The cover of the song, blurred" },
            { value: "custom", label: "Your own", hint: "Your pictures and videos" },
            {
              value: "transparent",
              label: "Clear",
              disabled: !floating,
              hint: floating ? undefined : "For the floating window",
            },
          ]}
        />
        {settings.background === "custom" && <YourBackgrounds />}
      </div>
      <div className="panel-divider" />
      <Row label="Always on top">
        <Switch
          label="Always on top"
          checked={settings.alwaysOnTop}
          onChange={(alwaysOnTop) => settingsStore.update({ alwaysOnTop })}
        />
      </Row>
      <Row label="Close to the tray" note="The close button hides Nocturne; it keeps running">
        <Switch
          label="The close button hides Nocturne to the tray"
          checked={settings.closeToTray}
          onChange={(closeToTray) => settingsStore.update({ closeToTray })}
        />
      </Row>
      <Row label="Start with Windows" note="Starts in the tray when you sign in">
        <Switch
          label="Start Nocturne when you sign in to Windows"
          checked={shell.autostart === true}
          onChange={(enabled) => void shellBridge.setAutostart(enabled)}
        />
      </Row>
      <Row label="Hide controls" note="After a few seconds without the mouse moving">
        <Switch
          label="Hide controls automatically"
          checked={settings.autoHide}
          onChange={(autoHide) => settingsStore.update({ autoHide })}
        />
      </Row>
      <Row label="Keep the display on" note="Only while music is playing">
        <Switch
          label="Keep the display on while music plays"
          checked={settings.keepAwake}
          onChange={(keepAwake) => settingsStore.update({ keepAwake })}
        />
      </Row>
      <Row label="Match my display" note="Full refresh rate on fast screens; uses more power">
        <Switch
          label="Animate at the display's full refresh rate"
          checked={settings.matchDisplay}
          onChange={(matchDisplay) => settingsStore.update({ matchDisplay })}
        />
      </Row>
      <div className="panel-divider" />
      <Row
        label="Auto-sync"
        note="Listens to the music to line the lyrics up. Nothing is recorded."
      >
        <Switch
          label="Line the lyrics up with the singing automatically"
          checked={settings.autoSync}
          onChange={(autoSync) => settingsStore.update({ autoSync })}
        />
      </Row>
      <div className={`panel-section${current ? "" : " is-disabled"}`}>
        <div className="panel-section__head">
          <span className="panel-section__title">Sync for this song</span>
          <span className="panel-value">
            {payload?.offsetSource === "auto" && <span className="panel-tag">auto</span>}
            {offset > 0 ? "+" : ""}
            {offset} ms
          </span>
        </div>
        <input
          type="range"
          className="slider slider--centred"
          aria-label="Sync offset for this song (+ = lyrics earlier)"
          min={-OFFSET_LIMIT_MS}
          max={OFFSET_LIMIT_MS}
          step={50}
          value={clamped}
          disabled={!current}
          style={{ "--fill": `${fill}%` } as React.CSSProperties}
          onChange={(event) => lyricsStore.setOffset(Number(event.target.value))}
        />
        <div className="panel-footer">
          <span className="panel-row__note">
            {syncNote(auto.status, payload?.offsetSource ?? null)}
          </span>
          {auto.status === "yours" && settings.autoSync ? (
            <button
              type="button"
              className="pill-button"
              title="Let auto-sync line this song up again"
              onClick={() => lyricsStore.setOffset(offset, { auto: true })}
            >
              Auto
            </button>
          ) : (
            <button
              type="button"
              className="pill-button"
              disabled={!current || offset === 0}
              onClick={() => lyricsStore.resetOffset()}
            >
              Reset
            </button>
          )}
        </div>
      </div>
      <div className="panel-divider" />
      <button
        type="button"
        className="panel-disclosure"
        aria-expanded={showKeys}
        onClick={() => setShowKeys(!showKeys)}
      >
        <span className="panel-section__title">Shortcuts</span>
        <span className="panel-value">{showKeys ? "Hide" : "Show"}</span>
      </button>
      {showKeys && <Shortcuts />}
    </div>
  );
}

/** What the sync section says about auto-sync for the current song. */
function syncNote(status: AutoSyncStatus, source: "auto" | "manual" | null): string {
  switch (status) {
    case "listening":
      return "Auto-sync is listening…";
    case "synced":
      return source === "auto" ? "Set by auto-sync" : "Auto-sync agrees with the file";
    case "unsure":
      return "Auto-sync couldn't tell for this song";
    case "yours":
      return "Your setting; auto-sync leaves it alone";
    default:
      return "Right: lyrics earlier · left: later";
  }
}

/** The defaults as hex, so the picker can start from them. */
const DEFAULT_HEX: Record<keyof ColorOverrides, string> = {
  text: "#F2F2F4",
  highlight: "#FFFFFFB8",
  secondary: "#F2F2F473",
};

const COLOR_ROWS: { key: keyof ColorOverrides; label: string }[] = [
  { key: "text", label: "Lyrics" },
  { key: "highlight", label: "Tape label" },
  { key: "secondary", label: "Past lyrics" },
];

export function ColorsPanel() {
  const { colors, albumColors, recentColors, iconStyle } = useSettings();
  const [editing, setEditing] = useState<keyof ColorOverrides | null>(null);
  const custom = colors.text !== null || colors.highlight !== null || colors.secondary !== null;

  const close = () => {
    if (editing) {
      const chosen = settingsStore.getState().colors[editing];
      if (chosen) settingsStore.update({ recentColors: withRecentColor(recentColors, chosen) });
    }
    setEditing(null);
  };

  return (
    <div className="panel">
      <Row label="Album colors" note="Background and lyrics take their colors from the cover">
        <Switch
          label="Take the colors from the album cover"
          checked={albumColors}
          onChange={(value) => {
            setEditing(null);
            settingsStore.update({ albumColors: value });
          }}
        />
      </Row>
      <div className="panel-divider" />
      {COLOR_ROWS.map(({ key, label }) => {
        const value = colors[key] ?? DEFAULT_HEX[key];
        return (
          <div key={key}>
            <Row label={label} disabled={albumColors}>
              <button
                type="button"
                className={`swatch${editing === key ? " is-open" : ""}`}
                aria-label={`${label} color`}
                aria-expanded={editing === key}
                disabled={albumColors}
                title={albumColors ? "Album colors are on" : undefined}
                style={{ "--swatch": value } as React.CSSProperties}
                onClick={() => (editing === key ? close() : setEditing(key))}
              />
            </Row>
            {editing === key && (
              <ColorPicker
                value={value}
                recent={recentColors}
                onChange={(hex) => settingsStore.update({ colors: { ...colors, [key]: hex } })}
                onDone={close}
              />
            )}
          </div>
        );
      })}
      <div className="panel-divider" />
      <Row label="Colour emoji" note="Icons beside words as emoji instead of flat shapes">
        <Switch
          label="Show colour emoji icons"
          checked={iconStyle === "emoji"}
          onChange={(on) => settingsStore.update({ iconStyle: on ? "emoji" : "glyph" })}
        />
      </Row>
      <div className="panel-footer panel-footer--end">
        <button
          type="button"
          className="pill-button"
          disabled={!custom}
          onClick={() => {
            setEditing(null);
            settingsStore.update({ colors: { text: null, highlight: null, secondary: null } });
          }}
        >
          Reset colors
        </button>
      </div>
    </div>
  );
}
