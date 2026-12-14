import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { expect, test } from "./coverageFixture";

test("depth grid and all three exports preserve the Explore extent", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-tofscope-user": `grid-${Date.now()}` });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Open TOFexplorer/ })
    .first()
    .click();
  await page.getByRole("button", { name: "◫ a.h5", exact: true }).dblclick();
  await page.getByRole("tab", { name: "Grid Viewer" }).click();
  await expect(page.getByRole("tab", { name: "Grid Viewer" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.reload();
  await expect(page.getByRole("tab", { name: "Grid Viewer" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("tabpanel", { name: "Grid Viewer" }),
  ).toBeVisible();

  const exportButton = page.getByRole("button", { name: "Export…" });
  await expect(exportButton).toBeEnabled();
  // Hold any unexpected projection reload so it cannot mask a loading state.
  await page.route("**/grid/projections", (route) => route.abort());

  const displayButton = page.getByRole("button", { name: "Display options", exact: true });
  const display = page.getByRole("dialog", { name: "Grid display" });
  await expect(page.locator(".grid-controls").getByRole("combobox")).toHaveCount(0);
  await displayButton.click();
  await page.getByLabel("SIMS colormap", { exact: true }).click();
  const gray = page.getByRole("option", { name: "Grayscale", exact: true });
  await expect(gray.locator(".colormap-swatch")).toHaveCSS(
    "background-image",
    "linear-gradient(to right, rgb(0, 0, 0) 0%, rgb(255, 255, 255) 100%)",
  );
  await gray.click();
  await expect(page.getByLabel("SIMS colormap", { exact: true })).toContainText(
    "Grayscale",
  );
  await expect(exportButton).toBeEnabled();
  await page.unroute("**/grid/projections");
  await page.keyboard.press("Escape");

  const canvas = page.locator(".grid-projection-raster").first();
  await expect
    .poll(() =>
      canvas.evaluate((node: HTMLCanvasElement) => {
        const { data } = node
          .getContext("2d")!
          .getImageData(0, 0, node.width, node.height);
        return data.every(
          (component, index) =>
            index % 4 !== 0 ||
            (component === data[index + 1] && component === data[index + 2]),
        );
      }),
    )
    .toBe(true);

  const displayedAspect = () =>
    canvas.evaluate((node) => {
      const { width, height } = node.getBoundingClientRect();
      return width / height;
    });
  await expect.poll(displayedAspect).toBeCloseTo(1, 2);
  const guides = page.locator(".grid-projection-guides").first();
  const hasGuides = () =>
    guides.evaluate((node: HTMLCanvasElement) => {
      if (!node.width || !node.height) return null;
      const { data } = node
        .getContext("2d")!
        .getImageData(0, 0, node.width, node.height);
      return data.some((value, i) => i % 4 === 3 && value > 0);
    });
  await expect.poll(hasGuides).toBe(true);
  await displayButton.click();
  const tile = page.locator(".projection-grid .grid-tile").first();
  const reverse = display.getByRole("checkbox", { name: "Reverse colormap" });
  await reverse.click();
  await expect(reverse).toBeChecked();
  await expect(
    page
      .getByLabel("SIMS colormap", { exact: true })
      .locator(".colormap-swatch"),
  ).toHaveCSS(
    "background-image",
    "linear-gradient(to right, rgb(255, 255, 255) 0%, rgb(0, 0, 0) 100%)",
  );
  const fitted = (await tile.boundingBox())!.width;
  await display.getByRole("button", { name: "Small", exact: true }).click();
  await expect.poll(async () => (await tile.boundingBox())!.width).toBe(230);
  await display.getByRole("button", { name: "Fit", exact: true }).click();
  await expect.poll(async () => (await tile.boundingBox())!.width).toBe(fitted);
  expect(fitted).toBeGreaterThan(230);
  await display.getByRole("checkbox", { name: "Axes and ticks" }).click();
  await display.getByRole("checkbox", { name: "Intensity colorbar" }).click();
  await expect.poll(hasGuides).toBe(false);
  await display.getByRole("checkbox", { name: "Spatial scale bar" }).click();
  await expect.poll(hasGuides).toBe(true);
  await page.keyboard.press("Escape");

  const firstSlider = page.getByRole("slider", {
    name: "First grid frame slider",
  });
  const lastSlider = page.getByRole("slider", {
    name: "Last grid frame slider",
  });
  const lastFrame = page.getByRole("spinbutton", { name: "Last grid frame" });
  await expect(lastFrame).toBeHidden();
  await firstSlider.press("ArrowRight");
  await expect(
    page.getByRole("button", { name: "Edit depth range, 1–2" }),
  ).toBeVisible();
  const sliderTrack = (await lastSlider.boundingBox())!;
  const rangeY = sliderTrack.y + sliderTrack.height / 2;
  for (const [fraction, destination, expected] of [
    [0.75, sliderTrack.x - 10, "0–1"],
    [0.25, sliderTrack.x + sliderTrack.width + 10, "1–2"],
  ] as const) {
    await page.mouse.move(sliderTrack.x + sliderTrack.width * fraction, rangeY);
    await page.mouse.down();
    await page.mouse.move(destination, rangeY, { steps: 4 });
    await page.mouse.up();
    await expect(
      page.getByRole("button", { name: `Edit depth range, ${expected}` }),
    ).toBeVisible();
  }
  await lastSlider.press("Home");
  await expect(
    page.getByRole("button", { name: "Edit depth range, 1–1" }),
  ).toBeVisible();
  await firstSlider.press("Home");
  const track = (await lastSlider.boundingBox())!;
  await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width - 7, track.y + track.height / 2, {
    steps: 4,
  });
  await page.mouse.up();
  await page.getByRole("button", { name: "Edit depth range, 0–2" }).click();
  await expect(
    page.getByRole("dialog", { name: "Edit depth range" }),
  ).toBeVisible();
  await expect(lastFrame).toHaveValue("2");
  await lastFrame.fill("1");
  await expect(lastSlider).toHaveValue("1");
  await lastFrame.fill("2");
  await page.keyboard.press("Escape");
  await expect(lastFrame).toBeHidden();

  await page.getByRole("button", { name: "Depth", exact: true }).click();
  const windowWidth = page.getByLabel("Frames per window");
  const toolbar = page.locator(".grid-controls");
  const widthBox = (await windowWidth.boundingBox())!;
  for (const control of [
    toolbar.getByRole("group", { name: "Projection" }),
    toolbar.getByRole("button", { name: /^Edit depth range/ }),
    toolbar.getByRole("button", { name: "Display options", exact: true }),
    toolbar.getByRole("button", { name: /^Signals/ }),
    toolbar.getByRole("button", { name: /^Export/ }),
  ]) {
    const box = (await control.boundingBox())!;
    expect(box.height).toBe(widthBox.height);
    expect(box.y).toBeCloseTo(widthBox.y);
  }
  expect(widthBox.y).toBeCloseTo(
    (await toolbar.locator(".frame-range-slider-track").boundingBox())!.y,
  );

  await expect(windowWidth).toHaveValue("1");
  await windowWidth.fill("2");
  const depthGrid = page.locator(".depth-grid");
  await expect(depthGrid.getByText("Frames", { exact: true })).toBeVisible();
  await expect(depthGrid.getByText("0–1", { exact: true })).toBeVisible();
  await expect(depthGrid.getByText("2–2", { exact: true })).toBeVisible();
  const depthRows = depthGrid.locator(".grid-row");
  const firstTile = (await depthRows
    .nth(0)
    .locator(".grid-tile")
    .nth(0)
    .boundingBox())!;
  const frameLabel = (await depthRows
    .nth(0)
    .locator(".grid-frame-range")
    .boundingBox())!;
  const nextRow = (await depthRows
    .nth(1)
    .locator(".grid-tile")
    .nth(0)
    .boundingBox())!;
  expect(firstTile.x - frameLabel.x - frameLabel.width).toBeCloseTo(8);
  expect(nextRow.y - firstTile.y - firstTile.height).toBeCloseTo(8);
  for (const width of [1800, 720]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(displayedAspect).toBeCloseTo(1, 2);
  }
  const exportTrigger = page.getByRole("button", {
    name: "Export…",
    exact: true,
  });
  const exportPicker = page.getByRole("dialog", { name: "Export grid" });
  await expect(exportPicker).toBeHidden();
  await expect(exportTrigger.locator("svg")).toBeVisible();
  for (const format of ["PNG", "PDF", "PPTX"]) {
    await exportTrigger.click();
    const button = exportPicker.getByRole("button", {
      name: format,
      exact: true,
    });
    await expect(button).toBeEnabled();
    await expect(button.locator("svg")).toBeVisible();
    const download = page.waitForEvent("download");
    await button.click();
    await expect(exportPicker).toBeHidden();
    const file = await download;
    expect(file.suggestedFilename()).toBe(
      `tofscope-grid.${format.toLowerCase()}`,
    );
    if (format === "PNG") {
      const png = await readFile(await file.path());
      expect(png.readUInt32BE(16)).toBe(1267);
      expect(png.readUInt32BE(20)).toBe(2205);
      const density = png.indexOf("pHYs");
      expect(density).toBeGreaterThan(0);
      expect(png.readUInt32BE(density + 4)).toBe(11811);
      expect(png.readUInt32BE(density + 8)).toBe(11811);
      expect(png[density + 12]).toBe(1);
    } else if (format === "PDF") {
      const pdf = await readFile(await file.path(), "latin1");
      expect(pdf).toMatch(/\/Subtype \/Image\s+\/Width 900\s+\/Height 721\b/);
    } else {
      const pptx = await JSZip.loadAsync(await readFile(await file.path()));
      const slide = await pptx.file("ppt/slides/slide1.xml")!.async("string");
      expect(slide).toContain("<a:t>Depth series</a:t>");
      expect(slide.match(/<a:t>Frames<\/a:t>/g)).toHaveLength(1);
      expect(slide).toContain("<a:t>0–1</a:t>");
      expect(slide).toContain("<a:t>2–2</a:t>");
      expect(slide).toContain("except the final row (1).");
      const images = pptx.file(/^ppt\/media\/.*\.png$/);
      expect(images).toHaveLength(2);
      for (const image of images) {
        const png = await image.async("nodebuffer");
        expect(png.readUInt32BE(16)).toBe(900);
        expect(png.readUInt32BE(20)).toBe(721);
      }
    }
  }
  for (const [button, title] of [
    ["Top (XY)", "Top projection (XY)"],
    ["Side (XZ)", "Side projection (XZ)"],
    ["Side (YZ)", "Side projection (YZ)"],
  ]) {
    const mode = page.getByRole("button", { name: button, exact: true });
    await mode.click();
    await expect(mode).toHaveAttribute("aria-pressed", "true");
    await expect(exportTrigger).toBeEnabled();
    await exportTrigger.click();
    const pptxButton = exportPicker.getByRole("button", {
      name: "PPTX",
      exact: true,
    });
    await expect(pptxButton).toBeVisible();
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      pptxButton.click(),
    ]);
    const pptx = await JSZip.loadAsync(await readFile(await file.path()));
    const slide = await pptx.file("ppt/slides/slide1.xml")!.async("string");
    expect(slide).toContain(`<a:t>${title}</a:t>`);
    expect(slide).toContain("<a:t>Frames 0–2</a:t>");
    expect(slide).toContain("ROI (pixels)");
    expect(slide).toContain("Each image has its own color scale.");
  }
  await expect.poll(displayedAspect).toBeCloseTo(4 / 3, 2);
  await expect(exportTrigger).toBeEnabled();
  await page.getByRole("button", { name: /^Signals \(\d+\)$/ }).click();
  const picker = page.getByRole("dialog", { name: "Signals to show in grid" });
  const signals = picker.getByRole("checkbox");
  const signalRow = picker.locator(".popover-check-row").first();
  const checkbox = (await signalRow.getByRole("checkbox").boundingBox())!;
  const label = (await signalRow
    .locator(":scope > span")
    .last()
    .boundingBox())!;
  expect(checkbox.x + checkbox.width).toBeLessThan(label.x);
  expect(
    Math.abs(checkbox.y + checkbox.height / 2 - label.y - label.height / 2),
  ).toBeLessThan(2);
  for (const signal of await signals.all()) {
    await signal.click();
    await expect(signal).not.toBeChecked();
  }
  await expect(page.getByText("Select at least one signal.")).toBeVisible();
  await expect(exportTrigger).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Explore", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(
    page.getByRole("tab", { name: "Explore", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  await expect(
    page.getByRole("region", { name: "Viewing depths" }).getByRole("status"),
  ).toHaveText("Summing frames 0–2 · 3 frames");
});

test("save and reopen restores grid settings and signal visibility", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({
    "x-tofscope-user": `grid-save-${Date.now()}`,
  });
  await page.goto("/");
  const open = page.getByRole("button", {
    name: "Open TOFexplorer (.h5) file",
  });
  await open.click();
  await page.getByRole("button", { name: "◫ a.h5", exact: true }).dblclick();
  await page.getByRole("tab", { name: "Grid Viewer" }).click();
  const depth = page.getByRole("button", { name: "Depth", exact: true });
  await depth.click();
  const extent = page.getByRole("button", { name: "Edit depth range, 0–2" });
  await extent.click();
  await page.getByRole("spinbutton", { name: "First grid frame" }).fill("1");
  await expect(
    page.getByRole("button", { name: "Edit depth range, 1–2" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  const width = page.getByLabel("Frames per window");
  await width.fill("2");
  const displayButton = page.getByRole("button", {
    name: "Display options",
    exact: true,
  });
  await displayButton.click();
  const display = page.getByRole("dialog", { name: "Grid display" });
  const palette = display.getByRole("combobox", { name: "SIMS colormap" });
  const axes = display.getByRole("checkbox", { name: "Axes and ticks" });
  await palette.click();
  await page.getByRole("option", { name: "Batlow", exact: true }).click();
  const scale = page.getByRole("group", { name: "Colorbar scale" });
  await expect(
    scale.getByRole("button", { name: "Fixed per signal" }),
  ).toHaveAttribute("aria-pressed", "true");
  const individual = scale.getByRole("button", { name: "Individual" });
  await individual.click();
  await expect(individual).toHaveAttribute("aria-pressed", "true");
  const largeTiles = page
    .getByRole("dialog", { name: "Grid display" })
    .getByRole("button", { name: "Large", exact: true });
  await largeTiles.click();
  await expect(largeTiles).toHaveAttribute("aria-pressed", "true");
  const reverse = page
    .getByRole("dialog", { name: "Grid display" })
    .getByRole("checkbox", { name: "Reverse colormap" });
  await reverse.click();
  await expect(reverse).toBeChecked();
  await axes.click();
  await expect(axes).not.toBeChecked();
  await page.keyboard.press("Escape");

  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 520, height: viewport.height });
  const scrollPositions = await page.locator(".depth-grid").evaluate((grid) => {
    const heading = grid.querySelector(".grid-frame-heading")!;
    const range = grid.querySelector(".grid-frame-range")!;
    const tile = grid.querySelector(".grid-tile")!;
    const left = (node: Element) => node.getBoundingClientRect().left;
    const before = {
      heading: left(heading),
      range: left(range),
      tile: left(tile),
    };
    grid.scrollLeft = 100;
    return {
      scrolled: grid.scrollLeft,
      headingShift: left(heading) - before.heading,
      rangeShift: left(range) - before.range,
      tileShift: left(tile) - before.tile,
    };
  });
  expect(scrollPositions.scrolled).toBeGreaterThan(0);
  expect(scrollPositions.headingShift).toBe(0);
  expect(scrollPositions.rangeShift).toBe(0);
  expect(scrollPositions.tileShift).toBe(-scrollPositions.scrolled);
  await page.setViewportSize(viewport);

  await page.getByRole("button", { name: /^Signals \(\d+\)$/ }).click();
  const picker = page.getByRole("dialog", { name: "Signals to show in grid" });
  const firstSignal = picker
    .getByRole("checkbox", { name: /^(?!SE image$)/ })
    .first();
  await firstSignal.click();
  await expect(firstSignal).not.toBeChecked();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Save as…", exact: true }).click();
  await page
    .getByLabel("Saved filename", { exact: true })
    .fill("grid settings.h5");
  await page.getByRole("button", { name: "Save copy", exact: true }).click();
  await expect(page.getByText("Copy saved.", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Close save dialog", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Close analysis 1", exact: true })
    .click();
  await open.click();
  await page.getByRole("button", { name: "Saved files", exact: true }).click();
  await page
    .getByRole("button", { name: "◫ grid settings.h5", exact: true })
    .dblclick();

  await expect(page.getByRole("tab", { name: "Grid Viewer" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(depth).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Edit depth range, 1–2" }),
  ).toBeVisible();
  await expect(width).toHaveValue("2");
  await displayButton.click();
  await expect(palette).toContainText("Batlow");
  await expect(individual).toHaveAttribute("aria-pressed", "true");
  await expect(largeTiles).toHaveAttribute("aria-pressed", "true");
  await expect(reverse).toBeChecked();
  await expect(axes).not.toBeChecked();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /^Signals \(\d+\)$/ }).click();
  await expect(firstSignal).not.toBeChecked();
  await firstSignal.click();
  await expect(firstSignal).toBeChecked();
});

test("shows stable projection progress while the grid loads", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-tofscope-user": `grid-progress-${Date.now()}` });
  await page.goto("/");
  await page.getByRole("button", { name: /Open TOFexplorer/ }).first().click();
  await page.getByRole("button", { name: "◫ a.h5", exact: true }).dblclick();
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/grid/projections", async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("tab", { name: "Grid Viewer" }).click();
  const progress = page.getByRole("progressbar", { name: "Loading projections" });
  await expect(page.locator(".grid-controls").getByRole("progressbar", { name: "Loading projections" })).toHaveCount(1);
  await expect(progress).toBeVisible();
  await expect(progress).toHaveAttribute("value", "0");
  const toolbar = page.locator(".grid-controls");
  const actions = toolbar.getByRole("group", { name: "Grid actions" }).getByRole("button");
  const loadingToolbarBox = (await toolbar.boundingBox())!;
  const buttonBoxes = async () =>
    Promise.all((await actions.all()).map((button) => button.boundingBox()));
  const loadingButtonBoxes = await buttonBoxes();
  const exportButton = toolbar.getByRole("button", { name: "Export…", exact: true });
  const exportBox = (await exportButton.boundingBox())!;
  const progressBox = (await progress.boundingBox())!;
  expect(progressBox.y).toBeGreaterThanOrEqual(exportBox.y);
  expect(progressBox.y + progressBox.height).toBeLessThanOrEqual(
    exportBox.y + exportBox.height,
  );
  expect(progressBox.x).toBeGreaterThanOrEqual(exportBox.x);
  expect(progressBox.x + progressBox.width).toBeLessThanOrEqual(
    exportBox.x + exportBox.width,
  );

  await expect(exportButton).toBeDisabled();
  const idleBackground = await exportButton.evaluate(
    (button) => getComputedStyle(button).backgroundColor,
  );
  await toolbar.locator(".grid-export-slot").hover();
  await expect(exportButton).toHaveCSS("background-color", idleBackground);
  const count = page.locator(".grid-loading span");
  const countBox = (await count.boundingBox())!;
  expect(countBox.x).toBeGreaterThan(progressBox.x + progressBox.width);
  expect(countBox.y + countBox.height / 2).toBeCloseTo(progressBox.y + progressBox.height / 2);

  const total = await progress.getAttribute("max");
  await count.evaluate((label, max) => {
    label.textContent = `${max}/${max}`;
  }, total);
  const after = await progress.boundingBox();
  expect(after!.x).toBeCloseTo(progressBox.x, 1);
  expect(after!.width).toBeCloseTo(progressBox.width, 1);
  release();
  await expect(progress).toBeHidden();
  await expect(page.getByRole("button", { name: "Export…" })).toBeEnabled();
  expect(await toolbar.boundingBox()).toEqual(loadingToolbarBox);
  expect(await buttonBoxes()).toEqual(loadingButtonBoxes);
});

test("Grid Viewer groups grayscale SE tiles into the SIMS depth windows", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({
    "x-tofscope-user": `grid-se-${Date.now()}`,
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Open TOFexplorer/ })
    .first()
    .click();
  await page
    .getByRole("button", { name: "◫ spatial.h5", exact: true })
    .dblclick();
  await page.getByRole("tab", { name: "Grid Viewer" }).click();

  const region = page.getByRole("group", { name: "XY region" });
  await expect(region).toHaveCount(0);
  const columns = page.getByRole("button", { name: /^Signals/ });
  await expect(columns).toHaveText("Signals (1)");
  await columns.click();
  const picker = page.getByRole("dialog", { name: "Signals to show in grid" });
  const toggle = picker.getByRole("checkbox", { name: "SE image" });
  await expect(toggle).not.toBeChecked();
  const tiles = page.getByRole("group", { name: /^SE image, frames/ });
  await expect(tiles).toHaveCount(0);
  await toggle.check();
  await expect(columns).toHaveText("Signals (2)");
  await page.keyboard.press("Escape");
  const raster = tiles.locator("canvas.grid-projection-raster");
  await expect(raster).toBeVisible();
  expect(await raster.evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    return data.every((value, index) =>
      index % 4 !== 0 || (value === data[index + 1] && value === data[index + 2]),
    );
  })).toBe(true);

  await page.getByRole("button", { name: "Depth", exact: true }).click();
  const width = page.getByLabel("Frames per window");
  const projections = page.waitForResponse(async (response) => {
    if (!response.url().endsWith("/grid/projections") || !response.ok()) return false;
    const { tiles } = await response.json();
    return tiles.some((tile: { signal_id: string; frame_range: number[] }) =>
      tile.signal_id === "@se" && tile.frame_range.join(",") === "1,1",
    );
  });
  await width.fill("1");
  await width.press("Tab");
  const { tiles: panels } = await (await projections).json();
  const se = panels.filter((tile: { signal_id: string }) => tile.signal_id === "@se");
  expect(se.find((tile: { frame_range: number[] }) => tile.frame_range[0] === 1).values)
    .toEqual([[6, 8]]);
  await expect(page.getByRole("group", { name: "SE image, frames 2–2" }))
    .toContainText("No SE data");
  await expect(page.locator(".grid-heading", { hasText: "SE image" })).toHaveCount(1);

  const roiResponse = await page.evaluate(async () => {
    const session = await (await fetch("/api/v1/auth/session")).json();
    const [analysis] = await (await fetch("/api/v1/analyses")).json();
    const response = await fetch(`/api/v1/analyses/${analysis.id}/commands`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": session.csrf,
      },
      body: JSON.stringify({
        request_id: crypto.randomUUID(),
        expected_revision: analysis.revision,
        dataset_generation: analysis.dataset.generation,
        command: { type: "set_roi", roi: [0, 1, 0, 3] },
      }),
    });
    return response.status;
  });
  expect(roiResponse).toBe(200);
  const toolbar = page.locator(".grid-controls");
  await expect(toolbar.getByRole("group", { name: "XY region" })).toBeVisible();
  const modes = toolbar.getByRole("group", { name: "Projection" });
  const modeBox = (await modes.boundingBox())!;
  const regionBox = (await region.boundingBox())!;
  expect(regionBox.x).toBeGreaterThan(modeBox.x + modeBox.width);
  expect(regionBox.y + regionBox.height / 2).toBeCloseTo(modeBox.y + modeBox.height / 2);
  const regionHelp = region.getByRole("button", { name: "XY region help" });
  await expect(region).toHaveCSS("border-inline-start-width", "1px");
  const helpBox = (await regionHelp.boundingBox())!;
  const fullField = region.getByRole("button", { name: "Full field" });
  const fullFieldBox = (await fullField.boundingBox())!;
  expect(helpBox.x).toBeGreaterThan(fullFieldBox.x + fullFieldBox.width);
  await regionHelp.focus();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toHaveText(
    "To change the active ROI, use the controls in the Explore view",
  );
  await page.keyboard.press("Escape");
  await expect(tooltip).toBeHidden();
  const roi = region.getByRole("button", { name: "ROI", exact: true });
  await expect(roi).toHaveAttribute("aria-pressed", "true");

  const firstSeRaster = page.getByRole("group", { name: "SE image, frames 0–0" })
    .locator("canvas.grid-projection-raster");
  await expect(firstSeRaster).toHaveAttribute("width", "1");
  await fullField.click();
  await expect(fullField).toHaveAttribute("aria-pressed", "true");
  await expect(firstSeRaster).toHaveAttribute("width", "2");
  await expect(width).toHaveValue("1");
  await roi.click();
  await expect(firstSeRaster).toHaveAttribute("width", "1");

  await page.getByRole("button", { name: "Display options" }).click();
  const display = page.getByRole("dialog", { name: "Grid display" });
  const levelsToggle = display.getByRole("button", { name: "Intensity levels" });
  const histogram = display.getByLabel("Preview intensity histogram");
  await expect(levelsToggle).toHaveAttribute("aria-expanded", "false");
  await expect(histogram).toBeHidden();
  await expect(levelsToggle).toHaveCSS("border-top-width", "0px");
  const closedHeader = await levelsToggle.boundingBox();
  await levelsToggle.click();
  await expect(levelsToggle).toHaveAttribute("aria-expanded", "true");
  expect(await levelsToggle.boundingBox()).toEqual(closedHeader);
  const signal = display.getByRole("combobox", { name: "Signal" });
  await signal.selectOption({ label: "SE image" });
  await expect(histogram).toBeVisible();
  const lower = display.getByLabel("Lower level value");
  const upper = display.getByLabel("Upper level value");
  await expect(lower).toHaveValue("0");
  await expect(upper).toHaveValue("8");
  const levelsSection = display.locator(".grid-levels-section");
  const autoContrast = levelsSection.getByRole("button", { name: "Auto contrast" });
  const reset = levelsSection.getByRole("button", { name: "Reset", exact: true });
  await expect(levelsSection).toHaveCSS("border-top-width", "1px");
  await expect(levelsSection).toHaveCSS("background-color", "rgb(247, 250, 251)");
  const resetBox = (await reset.boundingBox())!;
  const autoContrastBox = (await autoContrast.boundingBox())!;
  expect(autoContrastBox.height).toBeCloseTo(resetBox.height);
  await autoContrast.click();
  await expect(lower).toHaveValue("2");
  await expect(upper).toHaveValue("6");
  await expect.poll(() => firstSeRaster.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data[0],
  )).toBe(0);
  await page.keyboard.press("Escape");
  await fullField.click();
  const exportTrigger = page.getByRole("button", { name: "Export…" });
  await expect(exportTrigger).toBeEnabled();
  await exportTrigger.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Export grid" })).toBeHidden();
  await exportTrigger.click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "PPTX", exact: true }).click();
  const deck = await JSZip.loadAsync(await readFile((await (await download).path())!));
  const slide = await deck.file("ppt/slides/slide1.xml")!.async("string");
  expect(slide).toContain("Full field (pixels)");
  expect(slide).toContain("Selected intensity levels");
  await roi.click();
  await expect(exportTrigger).toBeEnabled();
  await page.getByRole("button", { name: "Display options" }).click();
  await display.getByRole("button", { name: "Individual", exact: true }).click();
  const fixedScale = display.getByRole("button", { name: "Fixed per signal" });
  await fixedScale.click();
  await expect(fixedScale).toHaveAttribute("aria-pressed", "true");
  await signal.selectOption({ index: 1 });
  await expect(lower).toHaveValue("0");
  await signal.selectOption({ label: "SE image" });
  await expect(lower).toHaveValue("2");
  await display.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(lower).toHaveValue("0");
  await expect(upper).toHaveValue("8");
  await levelsToggle.click();
  await expect(histogram).toBeHidden();
  await expect(levelsToggle).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");

  await columns.click();
  await toggle.uncheck();
  await expect(columns).toHaveText("Signals (1)");
  await expect(tiles).toHaveCount(0);

  await page.keyboard.press("Escape");
  const actions = toolbar.getByRole("group", { name: "Grid actions" });
  const displayAction = actions.getByRole("button", { name: "Display options" });
  const exportAction = actions.getByRole("button", { name: "Export…" });
  const frameControls = toolbar.getByRole("group", { name: "Grid frame range" });
  for (const windowWidth of [1440, 950, 768, 640, 480, 360, 320]) {
    await page.setViewportSize({ width: windowWidth, height: 900 });
    await expect(frameControls).toHaveCSS("border-inline-end-width", "0px");
    const displayBox = (await displayAction.boundingBox())!;
    const exportBox = (await exportAction.boundingBox())!;
    if (windowWidth >= 480) {
      expect(exportBox.y).toBeCloseTo(displayBox.y);
    } else if (exportBox.y > displayBox.y) {
      // Native font metrics can change the exact width at which Export wraps.
      expect(exportBox.x).toBeCloseTo(displayBox.x);
    }
    const bounds = await toolbar.evaluate((el) => ({
      visible: el.clientWidth,
      used: el.scrollWidth,
    }));
    expect(bounds.used).toBeLessThanOrEqual(bounds.visible);
  }
  await expect(region).toHaveCSS("border-inline-start-width", "0px");
  await expect(frameControls).toHaveCSS("border-inline-start-width", "0px");
  const narrowRange = (await frameControls.boundingBox())!;
  const narrowActions = (await actions.boundingBox())!;
  expect(narrowActions.y).toBeGreaterThanOrEqual(narrowRange.y + narrowRange.height);

  await page.setViewportSize({ width: 950, height: 900 });
  await modes.getByRole("button", { name: "Top (XY)", exact: true }).click();
  await expect(exportAction).toBeEnabled();
  expect((await exportAction.boundingBox())!.y).toBeCloseTo(
    (await displayAction.boundingBox())!.y,
  );

  for (const windowWidth of [1440, 1133, 1132, 1100]) {
    await page.setViewportSize({ width: windowWidth, height: 900 });
    await expect(async () => {
      const bar = (await toolbar.boundingBox())!;
      const frames = (await frameControls.boundingBox())!;
      const actionsBox = (await actions.boundingBox())!;
      const exportBox = (await exportAction.boundingBox())!;
      expect(exportBox.y).toBeCloseTo(actionsBox.y);
      if (windowWidth === 1440 || Math.abs(actionsBox.y - frames.y) < 1) {
        expect(actionsBox.y).toBeCloseTo(frames.y);
        expect(bar.x + bar.width - exportBox.x - exportBox.width).toBeCloseTo(9);
      } else {
        // Font metrics can move the whole action group onto the next row.
        expect(actionsBox.y).toBeGreaterThanOrEqual(frames.y + frames.height);
        expect(actionsBox.x - bar.x).toBeCloseTo(9);
      }
    }).toPass({ timeout: 3000 });
  }
  await page.setViewportSize({ width: 850, height: 900 });
  const bar = (await toolbar.boundingBox())!;
  const frames = (await frameControls.boundingBox())!;
  const wrapped = (await actions.boundingBox())!;
  expect(wrapped.y).toBeGreaterThan(frames.y);
  expect(wrapped.x - bar.x).toBeCloseTo(9);

});

test("Grid Viewer reports a signal with no finite projected intensities", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-tofscope-user": `grid-empty-levels-${Date.now()}` });
  await page.goto("/");
  await page.getByRole("button", { name: /Open TOFexplorer/ }).first().click();
  await page.getByRole("button", { name: "◫ a.h5", exact: true }).dblclick();
  await page.route("**/grid/projections", async (route) => {
    const response = await route.fetch();
    const { tiles } = await response.json();
    await route.fulfill({
      json: {
        tiles: tiles.map((tile: { values: unknown[][] }) => ({
          ...tile,
          intensity_range: [0, 0],
          values: tile.values.map((row) => row.map(() => null)),
          coverage: tile.values.map((row) => row.map(() => false)),
        })),
      },
    });
  });
  await page.getByRole("tab", { name: "Grid Viewer" }).click();
  await expect(page.getByText("No signal data", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Display options" }).click();
  const display = page.getByRole("dialog", { name: "Grid display" });
  await display.getByRole("button", { name: "Intensity levels" }).click();
  await expect(display.getByText("No intensity data for this signal.")).toBeVisible();
});

test("Grid Viewer counts cached tiles toward its pixel budget after a display change", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-tofscope-user": `grid-pixel-budget-${Date.now()}` });
  await page.goto("/");
  await page.getByRole("button", { name: /Open TOFexplorer/ }).first().click();
  await page.getByRole("button", { name: "◫ spatial.h5", exact: true }).dblclick();
  await page.getByRole("tab", { name: "Grid Viewer" }).click();
  await page.getByRole("button", { name: "Depth", exact: true }).click();
  const width = page.getByLabel("Frames per window");
  await width.fill("1");
  await width.press("Tab");
  const exportAction = page.getByRole("button", { name: "Export…", exact: true });
  await expect(exportAction).toBeEnabled();

  let originalRevision: number | undefined;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/grid/projections", async (route) => {
    const { revision } = route.request().postDataJSON();
    if (originalRevision === undefined) {
      originalRevision = revision;
      await route.continue();
    } else if (revision === originalRevision) {
      await held;
      await route.abort().catch(() => {});
    } else {
      const values = Array.from({ length: 4000 }, (_, index) => index);
      const axis = { name: "pixel", unit: "pixel", values, boundaries: [] };
      // Exactly the browser limit on its own. The eight cached tiles put it over.
      await route.fulfill({ json: { tiles: [{ axes: [axis, axis] }] } });
    }
  });
  try {
    await page.getByRole("button", { name: "Signals (1)" }).click();
    await page.getByRole("checkbox", { name: "SE image" }).check();
    await page.keyboard.press("Escape");
    await expect(page.locator(".grid-loading")).toHaveText("8/14");
    await page.getByRole("button", { name: "Display options" }).click();
    await page.getByRole("checkbox", { name: "Axes and ticks" }).click();
    await expect(page.getByRole("alert")).toContainText("This grid exceeds 16 million pixels");
    await expect(page.getByText("Unavailable", { exact: true }).first()).toBeVisible();
    await expect(exportAction).toBeDisabled();
  } finally {
    release();
  }
});
