import type { Panel } from "../api/client";

function pixels(panel: Panel): number {
  return Math.max(1, panel.axes[0].values.length * panel.axes[1].values.length);
}

export class ImagePanelCache {
  private readonly panels = new Map<string, Panel>();
  private totalPixels = 0;

  get(key: string): Panel | undefined {
    const panel = this.panels.get(key);
    if (panel) {
      this.panels.delete(key);
      this.panels.set(key, panel);
    }
    return panel;
  }

  set(key: string, panel: Panel, pixelLimit: number) {
    const previous = this.panels.get(key);
    if (previous) {
      this.totalPixels -= pixels(previous);
      this.panels.delete(key);
    }
    this.panels.set(key, panel);
    this.totalPixels += pixels(panel);
    for (const [oldestKey, oldestPanel] of this.panels) {
      // Keep the displayed panel even if it alone exceeds the pixel budget.
      if (this.panels.size === 1 || this.totalPixels <= pixelLimit) break;
      this.panels.delete(oldestKey);
      this.totalPixels -= pixels(oldestPanel);
    }
  }
}
