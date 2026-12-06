import type { Analysis } from "../api/client";

export function ionImageKey(analysis: Analysis): string {
  const { dataset, depth, display, id, shape } = analysis;
  const signal = analysis.signals.find(
    (s) => s.id === analysis.image_signal_id,
  );
  const source = [id, dataset.generation, display.image, display.log];
  if (display.image === "se" && signal?.recipe) {
    // Match the server's selected frames, including the signal's coverage.
    const first = Math.max(0, signal.recipe.frames[0]);
    const last = Math.min(shape[0] - 1, signal.recipe.frames[1]);
    const requested =
      depth.mode === "all"
        ? [first, last]
        : depth.mode === "frame"
          ? [depth.index, depth.index]
          : [depth.first, depth.last];
    const low = Math.max(first, requested[0]);
    const high = Math.min(last, requested[1]);
    return JSON.stringify([
      ...source,
      low <= high ? [low, high] : [first, first],
    ]);
  }
  return JSON.stringify([
    ...source,
    depth,
    signal?.id,
    signal?.name,
    signal?.recipe_version,
    signal?.recipe,
    signal?.materialization_id,
    analysis.fov_um,
  ]);
}

export function frontProjectionKey(analysis: Analysis): string {
  const { dataset, display, id, roi } = analysis;
  const signal = analysis.signals.find(
    (s) => s.id === analysis.image_signal_id,
  );
  return JSON.stringify([
    id,
    dataset.generation,
    signal?.id,
    signal?.name,
    signal?.recipe_version,
    signal?.recipe,
    signal?.materialization_id,
    roi,
    display.front_orientation,
    display.log,
    analysis.depth_coordinates,
    analysis.depth_anchors,
    analysis.depth_unit,
    analysis.fov_um,
  ]);
}
