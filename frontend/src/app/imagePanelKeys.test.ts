import { expect, it } from "vitest";
import type { Analysis } from "../api/client";
import { frontProjectionKey, ionImageKey } from "./imagePanelKeys";

const analysis = {
  id: "analysis",
  dataset: { generation: "original" },
  shape: [10, 4, 4, 2],
  roi: [0, 2, 0, 2],
  depth: { mode: "all" },
  display: {
    image: "sims",
    front_orientation: "xz",
    colormap: "viridis",
    log: true,
  },
  image_signal_id: "signal",
  signals: [
    {
      id: "signal",
      name: "Peak",
      recipe_version: 1,
      materialization_id: "original-array",
      recipe: {
        frames: [0, 9],
        intervals: [[1, 2]],
        label: "Peak",
        source: "custom",
      },
    },
  ],
} as Analysis;

it("invalidates SIMS and front projections when the signal recipe changes", () => {
  const signal = analysis.signals[0];
  const edited: Analysis = {
    ...analysis,
    signals: [
      {
        ...signal,
        recipe: { ...signal.recipe!, intervals: [[3, 4]] },
      },
    ],
  };
  expect(ionImageKey(edited)).not.toBe(ionImageKey(analysis));
  for (const front_orientation of ["xz", "yz"] as const) {
    const display = { ...analysis.display, front_orientation };
    expect(frontProjectionKey({ ...edited, display })).not.toBe(
      frontProjectionKey({ ...analysis, display }),
    );
  }
});

it("changes every image cache key when the acquisition generation changes", () => {
  const updated = {
    ...analysis,
    dataset: { ...analysis.dataset, generation: "replacement" },
  };
  for (const image of ["sims", "se"]) {
    const display = { ...analysis.display, image };
    expect(ionImageKey({ ...updated, display })).not.toBe(
      ionImageKey({ ...analysis, display }),
    );
  }
  for (const front_orientation of ["xz", "yz"] as const) {
    const display = { ...analysis.display, front_orientation };
    expect(frontProjectionKey({ ...updated, display })).not.toBe(
      frontProjectionKey({ ...analysis, display }),
    );
  }
});
