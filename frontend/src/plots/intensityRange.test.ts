import { expect, test } from "vitest";
import { fitIntensityRange } from "./intensityRange";

test("fits intensity to the selected mass window in linear and log scales", () => {
  const x = [1, 2, 3, 4];
  const series = [{ values: [100, 0, 4, 10] }];
  expect(fitIntensityRange(x, series, [2, 3], "linear", false)).toEqual([
    0, 4.32,
  ]);
  expect(fitIntensityRange(x, series, [2, 3], "log", false)).toEqual([4, 4.32]);
  expect(fitIntensityRange(x, series, [2, 3], "linear", true)).toEqual([
    0, 0.0432,
  ]);
  expect(fitIntensityRange(x, series, [2, 2], "log", false)).toBeUndefined();
});

test("fits both ends of the visible depth profile range", () => {
  const frames = [0, 1, 2, 3];
  const series = [{ values: [100, 34, 54, 90] }];
  const fitted = fitIntensityRange(
    frames,
    series,
    [1, 2],
    "linear",
    true,
    "visible",
  );
  expect(fitted?.[0]).toBeCloseTo(0.324);
  expect(fitted?.[1]).toBeCloseTo(0.556);
});

test("keeps zero samples visible and gives flat profiles a nonzero axis span", () => {
  const frames = [0, 1];
  expect(
    fitIntensityRange(
      frames,
      [{ values: [0, 5] }],
      [0, 1],
      "linear",
      false,
      "visible",
    ),
  ).toEqual([0, 5.4]);
  const flat = fitIntensityRange(
    frames,
    [{ values: [5, 5] }],
    [0, 1],
    "linear",
    false,
    "visible",
  );
  expect(flat?.[0]).toBeLessThan(5);
  expect(flat?.[1]).toBeGreaterThan(5);
});
