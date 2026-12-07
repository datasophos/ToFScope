import { useMemo, useState } from "react";
import type { Analysis, Panel } from "../api/client";
import { ToolPopover } from "./ToolPopover";
import { simsColormapOptions } from "../plots/colormaps";
import { ColormapPicker } from "../shared/ColormapPicker";
import { LevelsControl } from "../shared/LevelsControl";

export function ImageDisplayControls({
  analysis: a,
  display,
  sePanel,
  seLevels,
  onSeLevels,
}: {
  analysis: Analysis;
  sePanel?: Panel;
  seLevels: [number, number] | null;
  onSeLevels: (value: [number, number] | null) => void;
  display: (patch: Partial<Analysis["display"]>) => void;
}) {
  const [open, setOpen] = useState(false);
  const values = useMemo(
    () => (open ? (sePanel?.values?.flat() ?? []) : []),
    [open, sePanel?.values],
  );
  return (
    <>
      <button
        aria-label="Image display settings"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Image display settings"
        onClick={() => setOpen(!open)}
      >
        Display…
      </button>
      {open && (
        <ToolPopover
          title="Image display"
          width={300}
          placement="beside-image"
          className="image-display-settings"
          onClose={() => setOpen(false)}
        >
          <div className="image-display-colormap">
            <span>SIMS colormap</span>
            <ColormapPicker
              label="SIMS colormap"
              value={
                a.display.colormap === "ion"
                  ? "viridis"
                  : (a.display.colormap ?? "viridis")
              }
              options={simsColormapOptions}
              reversed={a.display.colormap_reversed}
              onChange={(value) =>
                display({ colormap: value as Analysis["display"]["colormap"] })
              }
            />
          </div>
          <label className="popover-check-row">
            <span className="signal-choice">
              <input
                type="checkbox"
                checked={a.display.log}
                onChange={(e) => display({ log: e.target.checked })}
              />
            </span>
            Log colors
          </label>
          <label className="popover-check-row">
            <span className="signal-choice">
              <input
                type="checkbox"
                checked={a.display.colormap_reversed}
                onChange={(event) =>
                  display({ colormap_reversed: event.target.checked })
                }
              />
            </span>
            Reverse colormap
          </label>
          {a.display.image === "se" &&
            (sePanel && values.length ? (
              <LevelsControl
                values={values}
                levels={seLevels ?? sePanel.intensity_range}
                onChange={onSeLevels}
                onReset={() => onSeLevels(null)}
              />
            ) : (
              <small>Loading SE image…</small>
            ))}
        </ToolPopover>
      )}
    </>
  );
}
