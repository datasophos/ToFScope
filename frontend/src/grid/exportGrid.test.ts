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
