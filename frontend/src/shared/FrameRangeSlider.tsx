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
  const pan = useRef<{
    pointerId: number;
    startX: number;
    first: number;
    last: number;
    trackWidth: number;
  } | null>(null);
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
    pan.current = null;
    drag.current = null;
    setDraft(null);
    if (next) onChange(next);
  }

  const percentage = (frame: number) =>
    `${lastFrame ? (frame / lastFrame) * 100 : 0}%`;
  return (
    <div className="frame-range-slider" role="group" aria-label="Depth range">
      <span>Depth range</span>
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
        {first < last && last - first < lastFrame && (
          <div
            aria-hidden="true"
            className="frame-range-pan-track"
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0 || drag.current) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              pan.current = {
                pointerId: event.pointerId,
                startX: event.clientX,
                first,
                last,
                trackWidth: event.currentTarget.getBoundingClientRect().width,
              };
              drag.current = [first, last];
            }}
            onPointerMove={(event) => {
              const origin = pan.current;
              if (!origin || origin.pointerId !== event.pointerId) return;
              const delta = Math.round(
                ((event.clientX - origin.startX) / origin.trackWidth) * lastFrame,
              );
              const shift = Math.max(
                -origin.first,
                Math.min(delta, lastFrame - origin.last),
              );
              const next: FrameRange = [origin.first + shift, origin.last + shift];
              drag.current = next;
              setDraft(next);
            }}
            onLostPointerCapture={(event) => {
              if (pan.current?.pointerId === event.pointerId) finish();
            }}
          >
            <div className="frame-range-pan-handle" />
          </div>
        )}
      </div>
      <button
        className="frame-range-slider-value"
        type="button"
        aria-label={`Edit depth range, ${first}–${last}`}
        aria-haspopup="dialog"
        aria-expanded={editing}
        onClick={onEdit}
      >
        {first}–{last}
      </button>
    </div>
  );
}
