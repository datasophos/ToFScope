import type { Panel } from "../api/client";
import { imageRaster } from "../plots/imageRaster";

export function gridExceedsBudget(tileCount: number, tilePixels: number) {
  return tileCount > 1_024 || tileCount * tilePixels > 16_000_000;
}

export function partitionFrames(start: number, end: number, width: number) {
  if (
    ![start, end, width].every(Number.isSafeInteger) ||
    start > end ||
    width < 1
  )
    return [];
  return Array.from(
    { length: Math.ceil((end - start + 1) / width) },
    (_, index) => {
      const first = start + index * width;
      const last = Math.min(end, first + width - 1);
      return { start: first, end: last, count: last - first + 1 };
    },
  );
}

export function projectionAspect([x, y]: Panel["axes"]) {
  // Frame numbers and lateral coordinates have independent scales.
  if (x.unit !== y.unit) return 4 / 3;
  const span = (axis: Panel["axes"][number]) =>
    Math.abs(axis.boundaries.at(-1)! - axis.boundaries[0]);
  const physical = span(x) / span(y);
  return Number.isFinite(physical) && physical > 0
    ? physical
    : x.values.length / y.values.length;
}

export function gridRaster(
  panel: Panel,
  palette: Panel["palette"],
  limits: [number, number],
  reversed = false,
) {
  return imageRaster({
    kind: "image",
    x: panel.axes[0].values,
    y: panel.axes[1].values,
    values: panel.values,
    palette,
    paletteReversed: reversed,
    range: limits,
    xRange: [0, 1],
    yRange: [0, 1],

    yReverse: true,
  });
}

export type GridCell = {
  signal: string;
  window?: string;
  panel: Panel;
  limits: [number, number];
};

export function gridPalette(
  panel: Panel,
  palette: Panel["palette"],
  reversed: boolean,
): { palette: Panel["palette"]; reversed: boolean } {
  return panel.signal_id === "@se"
    ? { palette: "gray", reversed: false }
    : { palette, reversed };
}

function countGridPixels(panels: Panel[], initial = 0) {
  return panels.reduce(
    (total, panel) =>
      total + panel.axes[0].values.length * panel.axes[1].values.length,
    initial,
  );
}

export function accumulateGridPixels(previous: number, panels: Panel[]) {
  const total = countGridPixels(panels, previous);
  if (gridExceedsBudget(1, total))
    throw new Error(
      "This grid exceeds 16 million pixels. Hide signals or use wider depth windows.",
    );
  return total;
}

export function sampleGridValues(panels: Panel[]) {
  const pixels = countGridPixels(panels);
  const stride = Math.max(1, Math.ceil(pixels / 32_768));
  const values: number[] = [];
  let offset = 0;
  for (const panel of panels) {
    for (const row of panel.values ?? []) {
      for (let column = offset; column < row.length; column += stride) {
        const value = row[column];
        if (value != null && Number.isFinite(value)) values.push(value);
      }
      offset = (offset - (row.length % stride) + stride) % stride;
    }
  }
  return values;
}

export function autoContrastLimits(
  values: (number | null)[],
): [number, number] | undefined {
  const sorted = values
    .filter(
      (value): value is number => value !== null && Number.isFinite(value),
    )
    .sort((a, b) => a - b);
  const last = sorted.length - 1;
  const low = sorted[Math.floor(last * 0.01)];
  const high = sorted[Math.floor(last * 0.997)];
  return low < high ? [low, high] : undefined;
}
