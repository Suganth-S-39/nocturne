// The Screen panel's "Your own" backgrounds: your pictures and videos as
// thumbnails (click one to use it; × removes Nocturne's copy, never your
// original), an Add tile that opens Windows' file picker, and how much the
// background is darkened so the lyrics stay readable.
import { backgroundLibrary, backgroundUrl, useBackgrounds } from "../../backgrounds/library";
import { CUSTOM_DIM_MAX } from "../../settings/settings";
import { settingsStore, useSettings } from "../../settings/settingsStore";

export function YourBackgrounds() {
  const { files, adding } = useBackgrounds();
  const { customBackground, customDim } = useSettings();
  const fill = (customDim / CUSTOM_DIM_MAX) * 100;

  return (
    <div className="bg-library">
      <div className="bg-grid">
        {files.map((file) => {
          const active = file.name === customBackground;
          return (
            <div key={file.name} className={`bg-tile${active ? " is-active" : ""}`}>
              <button
                type="button"
                className="bg-tile__pick"
                aria-label={`Use ${file.name}`}
                aria-pressed={active}
                title={file.name}
                onClick={() => settingsStore.update({ customBackground: file.name })}
              >
                {file.kind === "video" ? (
                  // A still from half a second in, without playing it.
                  <video src={`${backgroundUrl(file.name)}#t=0.5`} muted preload="metadata" />
                ) : (
                  <img src={backgroundUrl(file.name)} alt="" loading="lazy" decoding="async" />
                )}
                {file.kind === "video" && <span className="bg-tile__badge">Video</span>}
              </button>
              <button
                type="button"
                className="bg-tile__remove"
                aria-label={`Remove ${file.name}`}
                title="Remove (your original stays where it is)"
                onClick={() => void backgroundLibrary.remove(file.name)}
              >
                ×
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="bg-tile bg-tile--add"
          disabled={adding}
          onClick={() => void backgroundLibrary.add()}
        >
          {adding ? "Adding…" : "+ Add"}
        </button>
      </div>
      <span className="panel-row__note">
        Pictures or videos; you can also drop them on the window. Nocturne keeps its own copy.
      </span>
      <div className="bg-dim">
        <span className="panel-row__label">Darken</span>
        <input
          type="range"
          className="slider"
          aria-label="Darken your background"
          min={0}
          max={CUSTOM_DIM_MAX}
          step={0.05}
          value={customDim}
          style={{ "--fill": `${fill}%` } as React.CSSProperties}
          onChange={(event) => settingsStore.update({ customDim: Number(event.target.value) })}
        />
        <span className="bg-dim__value">{Math.round(customDim * 100)}%</span>
      </div>
    </div>
  );
}
