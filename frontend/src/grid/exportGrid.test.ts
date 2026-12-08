import { expect, test } from "vitest";
import { paginateGrid } from "./exportGrid";
import type { GridCell } from "./gridModel";

test("paginates wide depth grids without losing signal or window labels", () => {
  const cells = Array.from({ length: 15 }, (_, i) => ({
    signal: String(i % 5),
    window: String(Math.floor(i / 5)),
  })) as GridCell[];
  const pages = paginateGrid(cells, 5, 4, 2);
  expect(pages.map(({ columns }) => columns)).toEqual([4, 1, 4, 1]);
  expect(pages[1].cells.map(({ signal, window }) => [signal, window])).toEqual([
    ["4", "0"],
    ["4", "1"],
  ]);
  expect(new Set(pages.flatMap(({ cells }) => cells))).toEqual(new Set(cells));
});

test("rejects an oversized PNG before allocating a canvas", async () => {
  const { exportGrid } = await import("./exportGrid");
  const cells = Array<GridCell>(100).fill({} as GridCell);
  await expect(
    exportGrid("png", cells, 1, "viridis", "", () => {}),
  ).rejects.toThrow(
    "This grid is too large for a single PNG. Use PDF or PowerPoint.",
  );
});

test("labels the visible columns and frame rows once per depth page", async () => {
  const { labelDepthGrid } = await import("./exportGrid");
  const cells = [
    { signal: "Al 27", window: "1000–1199" },
    { signal: "Ti 48", window: "1000–1199" },
    { signal: "Al 27", window: "1200–1300" },
    { signal: "Ti 48", window: "1200–1300" },
  ] as GridCell[];
  const labels: string[] = [];
  labelDepthGrid(cells, 2, (value) => labels.push(value));
  expect(labels).toEqual([
    "Frames",
    "Al 27",
    "Ti 48",
    "1000–1199",
    "1200–1300",
  ]);
});

test("bounds the export canvas for a long side projection", async () => {
  const { exportCanvasSize } = await import("./exportGrid");
  const { width, height } = exportCanvasSize(128, 8000);
  expect(width * height).toBeLessThanOrEqual(16_000_000);
  expect(width / height).toBeCloseTo(216 / 173);
  expect(exportCanvasSize(128, 128)).toEqual({ width: 900, height: 721 });
});
