import { expect, test } from "vitest";
import { intensityTicks } from "./projectionPlot";
import {
  autoContrastLimits,
  gridExceedsBudget,
  partitionFrames,
  projectionAspect,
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
});

test("auto contrast ignores a bright outlier and handles flat data", () => {
  const values = [
    ...Array.from({ length: 1000 }, (_, index) => index),
    120000,
    null,
  ];
  expect(autoContrastLimits(values)).toEqual([10, 997]);
  expect(autoContrastLimits([null, 2, 2])).toBeUndefined();
});
