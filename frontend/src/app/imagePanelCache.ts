import type { Panel } from "../api/client";

function estimateBytes(key: string, panel: Panel): number {
  const [x, y] = panel.axes;
  const rows = y.values.length;
  const cells = x.values.length * rows;
  const coordinates =
    x.values.length +
    x.boundaries.length +
    y.values.length +
    y.boundaries.length +
    (panel.acquisition_frames?.length ?? 0);

  // Round up from V8 heap samples. Narrow projections still allocate two
  // arrays per row for intensity and coverage, plus depth coordinates.
  return 512 + 2 * key.length + 16 * cells + 112 * rows + 8 * coordinates;
}

export class ImagePanelCache {
  private readonly panels = new Map<string, { panel: Panel; bytes: number }>();
  private totalBytes = 0;

  get(key: string): Panel | undefined {
    const entry = this.panels.get(key);
    if (entry) {
      this.panels.delete(key);
      this.panels.set(key, entry);
    }
    return entry?.panel;
  }

  set(
    key: string,
    panel: Panel,
    byteLimit: number,
    otherDisplayedKey?: string,
  ) {
    const previous = this.panels.get(key);
    if (previous) {
      this.totalBytes -= previous.bytes;
      this.panels.delete(key);
    }
    const bytes = estimateBytes(key, panel);
    this.panels.set(key, { panel, bytes });
    this.totalBytes += bytes;
    for (const [oldestKey, oldest] of this.panels) {
      if (this.totalBytes <= byteLimit) break;
      // Keep both displayed panels, even when they exceed the budget together.
      if (oldestKey === key || oldestKey === otherDisplayedKey) continue;
      this.panels.delete(oldestKey);
      this.totalBytes -= oldest.bytes;
    }
  }
}
