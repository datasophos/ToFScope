import { describe, expect, it } from "vitest";
import type { Panel } from "../api/client";
import { ImagePanelCache } from "./imagePanelCache";

function image(width: number, height: number): Panel {
  return {
    axes: [width, height].map((length) => ({
      values: Array.from({ length }, (_, i) => i),
      boundaries: Array.from({ length: length + 1 }, (_, i) => i - 0.5),
    })),
  } as Panel;
}

describe("image panel cache", () => {
  it("keeps more than 32 panels when they fit in the memory budget", () => {
    const cache = new ImagePanelCache();
    const panel = image(2, 3);
    for (let index = 0; index < 40; index++) {
      cache.set(String(index), panel, 42_000);
    }
    for (let index = 0; index < 40; index++) {
      expect(cache.get(String(index))).toBe(panel);
    }
    cache.set("new", panel, 42_000);
    expect(cache.get("0")).toBeUndefined();
    expect(cache.get("1")).toBe(panel);
  });

  it("evicts the least recently used panel when the memory budget is reached", () => {
    const cache = new ImagePanelCache();
    const panel = image(2, 3);
    cache.set("a", panel, 2_100);
    cache.set("b", panel, 2_100);
    expect(cache.get("a")).toBe(panel);
    cache.set("c", panel, 2_100);

    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(panel);
    expect(cache.get("c")).toBe(panel);
  });

  it("counts only the new size when a panel is replaced", () => {
    const cache = new ImagePanelCache();
    const original = image(2, 4);
    const replacement = image(2, 2);
    cache.set("a", original, 2_700);
    cache.set("b", replacement, 2_700);
    cache.set("a", replacement, 2_700);
    cache.set("c", replacement, 2_700);

    expect(cache.get("a")).toBe(replacement);
    expect(cache.get("b")).toBe(replacement);
    expect(cache.get("c")).toBe(replacement);
  });

  it("charges more for a narrow projection than a square image with the same pixel count", () => {
    const cache = new ImagePanelCache();
    const square = image(10, 10);
    const narrow = image(1, 100);
    const budget = 16_000;
    cache.set("a", square, budget);
    cache.set("b", square, budget);
    expect(cache.get("a")).toBe(square);
    expect(cache.get("b")).toBe(square);

    cache.set("narrow", narrow, budget);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("narrow")).toBe(narrow);
  });

  it("evicts an older image to make room for a projection in the shared budget", () => {
    const cache = new ImagePanelCache();
    const panel = image(2, 3);
    const budget = 2_200;
    cache.set("ion:old", panel, budget);
    cache.set("ion:current", panel, budget);
    cache.set("front:current", panel, budget, "ion:current");

    expect(cache.get("ion:old")).toBeUndefined();
    expect(cache.get("ion:current")).toBe(panel);
    expect(cache.get("front:current")).toBe(panel);
  });

  it("keeps both displayed panels when their combined size exceeds the budget", () => {
    const cache = new ImagePanelCache();
    const panel = image(2, 3);
    const budget = 1_100;
    cache.set("ion:current", panel, budget);
    cache.set("front:old", panel, budget, "ion:current");
    cache.set("front:current", panel, budget, "ion:current");

    expect(cache.get("front:old")).toBeUndefined();
    expect(cache.get("ion:current")).toBe(panel);
    expect(cache.get("front:current")).toBe(panel);
  });

  it("keeps the latest panel when it alone exceeds the memory budget", () => {
    const cache = new ImagePanelCache();
    const large = image(4, 4);
    cache.set("a", image(2, 3), 1_100);
    cache.set("large", large, 1_100);

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("large")).toBe(large);
  });
});
