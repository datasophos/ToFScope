import { describe, expect, it } from "vitest";
import type { Panel } from "../api/client";
import { ImagePanelCache } from "./imagePanelCache";

function image(width: number, height: number): Panel {
  return {
    axes: [width, height].map((length) => ({
      values: Array.from({ length }, (_, i) => i),
    })),
  } as Panel;
}

describe("image panel cache", () => {
  it("keeps more than 32 panels when they fit in the pixel budget", () => {
    const cache = new ImagePanelCache();
    const panel = image(2, 3);
    for (let index = 0; index < 40; index++) {
      cache.set(String(index), panel, 240);
    }
    for (let index = 0; index < 40; index++) {
      expect(cache.get(String(index))).toBe(panel);
    }
    cache.set("new", panel, 240);
    expect(cache.get("0")).toBeUndefined();
    expect(cache.get("1")).toBe(panel);
  });

  it("evicts the least recently used panel when the pixel budget is reached", () => {
    const cache = new ImagePanelCache();
    const panel = image(2, 3);
    cache.set("a", panel, 12);
    cache.set("b", panel, 12);
    expect(cache.get("a")).toBe(panel);
    cache.set("c", panel, 12);

    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(panel);
    expect(cache.get("c")).toBe(panel);
  });

  it("counts only the new size when a panel is replaced", () => {
    const cache = new ImagePanelCache();
    const original = image(2, 4);
    const replacement = image(2, 2);
    cache.set("a", original, 12);
    cache.set("b", replacement, 12);
    cache.set("a", replacement, 12);
    cache.set("c", replacement, 12);

    expect(cache.get("a")).toBe(replacement);
    expect(cache.get("b")).toBe(replacement);
    expect(cache.get("c")).toBe(replacement);
  });

  it("keeps the latest panel when it alone exceeds the pixel budget", () => {
    const cache = new ImagePanelCache();
    const large = image(4, 4);
    cache.set("a", image(2, 3), 12);
    cache.set("large", large, 12);

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("large")).toBe(large);
  });
});
