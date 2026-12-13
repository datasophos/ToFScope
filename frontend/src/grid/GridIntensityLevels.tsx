import { useMemo } from "react";
import type { Panel } from "../api/client";
import { LevelsControl } from "../shared/LevelsControl";
import { autoContrastLimits, sampleGridValues } from "./gridModel";

export function GridIntensityLevels({
  signals,
  signalId,
  onSelect,
  panels,
  maximum,
  levels,
  onChange,
}: {
  signals: { id: string; name: string }[];
  signalId: string;
  onSelect: (id: string) => void;
  panels: (Panel | undefined)[];
  maximum: number;
  levels?: [number, number];
  onChange: (limits?: [number, number]) => void;
}) {
  const values = useMemo(() => {
    const tiles = panels.filter(
      (panel): panel is Panel => panel?.signal_id === signalId,
    );
    return sampleGridValues(tiles);
  }, [panels, signalId]);
  const auto = useMemo(() => autoContrastLimits(values), [values]);
  return (
    <div className="grid-intensity-levels">
      <label>
        Signal
        <select
          value={signalId}
          onChange={(event) => onSelect(event.target.value)}
        >
          {signals.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {values.length ? (
        <>
          <LevelsControl
            key={signalId}
            values={values}
            levels={levels ?? [0, maximum]}
            domain={[Math.min(0, ...values), maximum]}
            onChange={onChange}
            onReset={() => onChange()}
          />
          <button type="button" disabled={!auto} onClick={() => onChange(auto)}>
            Auto contrast
          </button>
        </>
      ) : (
        <p>No intensity data for this signal.</p>
      )}
    </div>
  );
}
