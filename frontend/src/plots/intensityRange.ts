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
  for (const { values } of series) {
    let normalization = 1;
    if (relative) {
      normalization = 1e-30;
      for (const value of values) {
        if (value !== null) normalization = Math.max(normalization, value);
      }
    }
    for (let i = 0; i < x.length; i++) {
      if (x[i] < left || x[i] > right) continue;
      const value = values[i];
      if (value == null || !Number.isFinite(value)) continue;
      if (value <= 0 && (scale === "log" || baseline === "zero")) continue;
      const intensity = value / normalization;
      minimum = Math.min(minimum, intensity);
      maximum = Math.max(maximum, intensity);
    }
  }
  if (minimum === Infinity) return undefined;
  if (scale === "linear" && baseline === "visible") {
    const span = maximum - minimum;
    const padding = (span || Math.abs(maximum) || 1) * 0.08;
    const lower =
      minimum >= 0 ? Math.max(0, minimum - padding) : minimum - padding;
    return [lower, maximum + padding];
  }
  return [scale === "log" ? minimum : 0, maximum * 1.08];
}
