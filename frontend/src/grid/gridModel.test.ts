import { expect, test, vi } from "vitest";
import type { Panel } from "../api/client";
import { drawProjectionGuides, intensityTicks } from "./projectionPlot";
import {
  accumulateGridPixels,
  autoContrastLimits,
  gridExceedsBudget,
  partitionFrames,
  projectionAspect,
  sampleGridValues,
} from "./gridModel";

test("partitions inclusive frames and retains the shorter last window", () => {
  expect(partitionFrames(1, 7, 3)).toEqual([
    { start: 1, end: 3, count: 3 },
    { start: 4, end: 6, count: 3 },
    { start: 7, end: 7, count: 1 },
  ]);
  expect(partitionFrames(3, 3, 5)).toEqual([{ start: 3, end: 3, count: 1 }]);
  expect(partitionFrames(1, 2, 0)).toEqual([]);
});

test("uses physical extents on comparable axes and a stable frame for mixed units", () => {
  const x = {
    name: "x",
    unit: "µm",
    boundaries: [0, 5, 10],
    values: [2.5, 7.5],
  };
  const y = { name: "y", unit: "µm", boundaries: [0, 10], values: [5] };
  expect(projectionAspect([x, y])).toBe(1);
  expect(projectionAspect([x, { ...y, boundaries: [0, 20] }])).toBe(0.5);
  const frames = Array.from({ length: 1301 }, (_, i) => i);
  expect(projectionAspect([x, { ...y, unit: "frame", values: frames }])).toBe(
    4 / 3,
  );
  expect(projectionAspect([x, { ...y, unit: "frame", values: [0] }])).toBe(
    4 / 3,
  );
});

test("labels the intensity scale with integer ticks inside the true domain", () => {
  expect(intensityTicks(85.25)).toEqual([0, 20, 40, 60, 80]);
  expect(intensityTicks(1.75)).toEqual([0, 1]);
  expect(intensityTicks(0.25)).toEqual([0]);
  expect(intensityTicks(0)).toEqual([0]);
});

test("bounds the number of projections independently of their pixel counts", () => {
  expect(gridExceedsBudget(129_000, 1)).toBe(true);
  expect(gridExceedsBudget(1_024, 1)).toBe(false);
  expect(gridExceedsBudget(2, 8_000_001)).toBe(true);
  expect(gridExceedsBudget(16, 1024 ** 2, 0)).toBe(false);
  expect(gridExceedsBudget(17, 1024 ** 2, 16)).toBe(true);
  expect(gridExceedsBudget(1025, 1024 ** 2, 0)).toBe(true);
});

test("auto contrast ignores a bright outlier and handles flat data", () => {
  const values = [
    ...Array.from({ length: 1000 }, (_, index) => index),
    120000,
    null,
  ];
  expect(autoContrastLimits(values)).toEqual([10, 997]);
  expect(autoContrastLimits([null, 2, 2])).toBeUndefined();
  expect(autoContrastLimits([2, 9])).toEqual([2, 9]);
});

test("samples finite grid pixels and skips tiles without values", () => {
  const panel = {
    axes: [{ values: [0, 1, 2] }, { values: [0, 1] }],
    values: [
      [2, null, 4],
      [Number.NaN, 6, 8],
    ],
  } as Panel;
  expect(sampleGridValues([panel, { ...panel, values: undefined }])).toEqual([
    2, 4, 6, 8,
  ]);
});

test("samples finite pixels on alternating columns and caps dense samples", () => {
  const axis = { values: Array(256).fill(0) };
  const row = Array.from({ length: 256 }, (_, index) =>
    index % 2 ? index : null,
  );
  const panel = { axes: [axis, axis], values: Array(256).fill(row) } as Panel;
  const sample = sampleGridValues([panel]);
  expect(sample).toHaveLength(32_768);
  expect(sample).toContain(255);
  const dense = sampleGridValues([panel, panel]);
  expect(dense).toHaveLength(32_768);
  expect(dense).toContain(1);
  expect(dense).toContain(255);
  expect(sampleGridValues([panel, panel])).toEqual(dense);
});

test("labels the endpoints of a narrow or zero-span colorbar", () => {
  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    createLinearGradient: vi.fn(() => gradient),
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
  };
  const box = { x: 0, y: 0, w: 20, h: 40 };
  const features = { axes: false, scaleBar: false, colorbar: true };
  drawProjectionGuides(
    ctx as unknown as CanvasRenderingContext2D,
    box,
    [],
    [2.1, 2.2],
    "gray",
    features,
  );
  expect(ctx.fillText).toHaveBeenNthCalledWith(1, "2.1", 42, 40, 30);
  expect(ctx.fillText).toHaveBeenNthCalledWith(2, "2.2", 42, 0, 30);

  ctx.fillText.mockClear();
  drawProjectionGuides(
    ctx as unknown as CanvasRenderingContext2D,
    box,
    [],
    [0, 0],
    "gray",
    features,
  );
  expect(ctx.fillText).toHaveBeenCalledExactlyOnceWith("0", 42, 40, 30);
});

test("counts newly loaded pixels against the remaining grid budget", () => {
  const panel = { axes: [{ values: [0, 1] }, { values: [0, 1] }] } as Panel;
  expect(accumulateGridPixels(15_999_996, [panel])).toBe(16_000_000);
  expect(() => accumulateGridPixels(15_999_997, [panel])).toThrow(
    "exceeds 16 million pixels",
  );
});
