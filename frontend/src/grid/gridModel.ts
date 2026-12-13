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
  max: number,
  reversed = false,
) {
  return imageRaster({
    kind: "image",
    x: panel.axes[0].values,
    y: panel.axes[1].values,
    values: panel.values,
    palette,
    paletteReversed: reversed,
    range: [0, max],
    xRange: [0, 1],
    yRange: [0, 1],

    yReverse: true,
  });
}

export type GridCell = {
  signal: string;
  window?: string;
  panel: Panel;
  maximum: number;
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
