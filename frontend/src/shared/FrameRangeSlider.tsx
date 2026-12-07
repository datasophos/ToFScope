import { useRef, useState, type CSSProperties } from "react";

type FrameRange = [number, number];

export function FrameRangeSlider({
  lastFrame,
  range,
  onChange,
  onEdit,
  editing,
}: {
  lastFrame: number;
  range: FrameRange;
  onChange: (range: FrameRange) => void;
  onEdit: () => void;
  editing: boolean;
}) {
  const [draft, setDraft] = useState<FrameRange | null>(null);
  const drag = useRef<FrameRange | null>(null);
  const [first, last] = draft ?? range;

  function change(endpoint: 0 | 1, value: number) {
    const next: FrameRange =
      endpoint === 0
        ? [Math.min(value, last), last]
        : [first, Math.max(value, first)];
    if (drag.current) {
      drag.current = next;
      setDraft(next);
    } else onChange(next);
  }

  function finish() {
    const next = drag.current;
    drag.current = null;
    setDraft(null);
    if (next) onChange(next);
  }

  const percentage = (frame: number) =>
    `${lastFrame ? (frame / lastFrame) * 100 : 0}%`;
  return (
    <div className="frame-range-slider" role="group" aria-label="Depth range">
      <div className="frame-range-slider-values">
        <strong>Depth range</strong>
        <button
          type="button"
          aria-label={`Edit depth range, ${first}–${last}`}
          aria-haspopup="dialog"
          aria-expanded={editing}
          onClick={onEdit}
        >
          {first}–{last}
        </button>
      </div>
      <div
        className="frame-range-slider-track"
        data-overlap={first === last || undefined}
        style={
          {
            "--range-start": percentage(first),
            "--range-end": percentage(last),
          } as CSSProperties
        }
        onPointerUp={finish}
        onPointerCancel={finish}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) finish();
        }}
      >
        <input
          type="range"
          aria-label="First grid frame slider"
          min={0}
          max={lastFrame}
          value={first}
          disabled={lastFrame === 0}
          onPointerDown={() => {
            drag.current = [first, last];
          }}
          onChange={(event) => change(0, event.currentTarget.valueAsNumber)}
        />
        <input
          type="range"
          aria-label="Last grid frame slider"
          min={0}
          max={lastFrame}
          value={last}
          disabled={lastFrame === 0}
          onPointerDown={() => {
            drag.current = [first, last];
          }}
          onChange={(event) => change(1, event.currentTarget.valueAsNumber)}
        />
      </div>
    </div>
  );
}
