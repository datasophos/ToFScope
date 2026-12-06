import type { Range } from "./SelectionOverlay";

export function fitIntensityRange(
  x: number[],
  series: { values: (number | null)[] }[],
  window: Range,
  scale: "linear" | "log",
  relative: boolean,
  baseline: "zero" | "visible" = "zero",
): Range | undefined {
  const [left, right] = window;
  let minimum = Infinity;
  let maximum = -Infinity;
  const log = scale === "log";
  const include = (intensity: number) => {
    minimum = Math.min(minimum, intensity);
    maximum = Math.max(maximum, intensity);
  };
  const isPlotted = (value: number | null | undefined): value is number =>
    value != null && Number.isFinite(value) && (!log || value > 0);

  for (const { values } of series) {
    let normalization = 1;
    if (relative) {
      normalization = 1e-30;
      for (const value of values) {
        if (value !== null) normalization = Math.max(normalization, value);
      }
    }
    for (let i = 0; i < x.length; i++) {
      const position = x[i];
      const value = values[i];
      if (!Number.isFinite(position) || !isPlotted(value)) continue;
      if (position >= left && position <= right) include(value / normalization);

      const previousPosition = x[i - 1];
      const previousValue = values[i - 1];
      if (!Number.isFinite(previousPosition) || !isPlotted(previousValue))
        continue;
      const segmentStart = Math.min(previousPosition, position);
      const segmentEnd = Math.max(previousPosition, position);
      if (segmentStart >= left && segmentEnd <= right) continue;

      for (const edge of window) {
        if (edge <= segmentStart || edge >= segmentEnd) continue;
        const fraction =
          (edge - previousPosition) / (position - previousPosition);
        // The chart draws straight segments in axis coordinates.
        const from = log ? Math.log(previousValue) : previousValue;
        const to = log ? Math.log(value) : value;
        const crossing = from * (1 - fraction) + to * fraction;
        include((log ? Math.exp(crossing) : crossing) / normalization);
      }
    }
  }
  if (minimum === Infinity || (baseline === "zero" && maximum <= 0))
    return undefined;
  if (scale === "linear" && baseline === "visible") {
    const span = maximum - minimum;
    const padding = (span || Math.abs(maximum) || 1) * 0.08;
    const lower =
      minimum >= 0 ? Math.max(0, minimum - padding) : minimum - padding;
    return [lower, maximum + padding];
  }
  return [scale === "log" ? minimum : 0, maximum * 1.08];
}
