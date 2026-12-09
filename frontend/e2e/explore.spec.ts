import { manageSignals, addSignal } from "./signal-controls";
import { test, expect } from "./coverageFixture";
test.use({ extraHTTPHeaders: { "x-tofscope-user": "browser-a" } });
test.setTimeout(60000);
test("image loading indicator is centered on the image while switching to SE", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setExtraHTTPHeaders({
    "x-tofscope-user": `image-loader-${Date.now()}`,
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open TOFexplorer (.h5) file" })
    .click();
  await page.getByRole("button", { name: "◫ a.h5" }).dblclick();
  const panel = page.getByTestId("panel-ion");
  const image = panel.getByTestId("selection-overlay");
  await expect(image).toBeVisible();
  await page.route("**/analyses/*/data?*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page
    .getByRole("group", { name: "Image source" })
    .getByRole("button", { name: "SE", exact: true })
    .click();
  const loader = panel.getByRole("status", { name: "Loading image plot" });
  await expect(loader).toBeVisible();
  await expect(loader.locator(".plot-loading-message")).toHaveCSS(
    "background-color",
    "rgba(16, 31, 46, 0.9)",
  );
  await expect(loader.locator(".plot-loading-message")).toHaveCSS(
    "color",
    "rgb(255, 255, 255)",
  );
  const spinner = (await loader.locator(".plot-spinner").boundingBox())!;
  const label = (await loader.getByText("Loading image…").boundingBox())!;
  const box = (await image.boundingBox())!;
  expect(
    Math.abs(spinner.x + spinner.width / 2 - (box.x + box.width / 2)),
  ).toBeLessThan(2);
  expect(
    Math.abs(
      (spinner.y + label.y + label.height) / 2 - (box.y + box.height / 2),
    ),
  ).toBeLessThan(2);
});
test("independent files, exact Explore state, union calculation and offline downloads", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({
    "x-tofscope-user": `explore-${Date.now()}`,
  });
  const external: string[] = [];
  page.on("request", (r) => {
    if (
      /^https?:/.test(r.url()) &&
      !r.url().startsWith("http://127.0.0.1:18763")
    )
      external.push(r.url());
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open TOFexplorer (.h5) file" })
    .click();
  await page.getByRole("button", { name: "◫ a.h5" }).dblclick();
  await page
    .getByRole("button", { name: "Image display settings", exact: true })
    .click();
  await expect(page.getByLabel("Log colors", { exact: true })).toBeChecked();
  await page
    .getByRole("button", { name: "Close Image display", exact: true })
    .click();
  await expect(
    page
      .getByTestId("panel-profile")
      .locator("header")
      .getByLabel("Relative profiles", { exact: true }),
  ).toBeChecked();
  await expect(
    page
      .getByTestId("panel-spectrum")
      .locator("header")
      .locator("summary")
      .filter({ hasText: "Analyze" }),
  ).toBeVisible();
  await expect(
    page.getByTestId("panel-spectrum").locator("header"),
  ).toContainText("Total sum");
  await expect(
    page
      .locator(".masthead")
      .getByRole("button", { name: "Open TOFexplorer file", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator(".masthead")
      .getByRole("tab", { name: "1 · a.h5", exact: true }),
  ).toBeVisible();
  const ion = page.getByTestId("panel-ion").getByTestId("selection-overlay");
  await expect(ion).toBeVisible();
  const b = (await ion.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.9, b.y + b.height * 0.8, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(page.getByTestId("analysis")).toHaveAttribute(
    "data-revision",
    "1",
  );
  for (const name of ["b.h5", "a.h5"]) {
    await page.getByRole("button", { name: "Open TOFexplorer file" }).click();
    await page.getByRole("button", { name: `◫ ${name}` }).dblclick();
  }
  await expect(
    page.getByRole("tablist", { name: "Open analyses" }).getByRole("tab"),
  ).toHaveCount(3);
  await page.getByRole("tab", { name: "1 · a.h5" }).click();
  await expect(
    page.getByRole("button", { name: /^ROI:/ }).filter({ visible: true }),
  ).toHaveAttribute("aria-label", /x 1–1/);
  const screen = page.locator(".explore-screen").filter({ visible: true });
  await addSignal(page);
  await screen
    .getByRole("button", { name: "Create from spectrum", exact: true })
    .click();
  await screen.getByLabel("Mass lower 1", { exact: true }).fill("1");
  await screen.getByLabel("Mass upper 1", { exact: true }).fill("2");
  await screen
    .getByRole("button", { name: "Add interval", exact: true })
    .click();
  await screen.getByLabel("Mass lower 2", { exact: true }).fill("4");
  await screen.getByLabel("Mass upper 2", { exact: true }).fill("5");
  await screen
    .getByRole("button", { name: "Calculate signal", exact: true })
    .click();
  await expect(
    screen.getByRole("region", { name: "Signal editor" }),
  ).toBeHidden();
  await manageSignals(page);
  await expect(
    page
      .getByRole("dialog", { name: "Manage signals", exact: true })
      .getByTestId("signal-row")
      .last(),
  ).toContainText("Raw integration");
  await screen
    .getByRole("button", { name: "Maximize Mass spectrum", exact: true })
    .click();
  await expect(screen.locator(".spectrum-workbench.maximized")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(screen.locator(".spectrum-workbench.maximized")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await screen
    .getByRole("button", { name: "Profile CSV", exact: true })
    .click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  expect(external).toEqual([]);
});

test("Explore layout, signal picker and chart wheel behavior", async ({
  page,
}) => {
  await page.route("**/analyses/*/data?*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.addInitScript(() => {
    const state = window as Window & { imageStageFlash?: boolean };
    state.imageStageFlash = false;
    const check = () => {
      if (
        Array.from(
          document.querySelectorAll<HTMLElement>(".plot-stage.image"),
        ).some(
          (stage) =>
            stage.dataset.stageReady !== "true" &&
            stage.querySelector("canvas"),
        )
      )
        state.imageStageFlash = true;
    };
    new MutationObserver(check).observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-stage-ready"],
    });
  });
  await page.setExtraHTTPHeaders({ "x-tofscope-user": "browser-b" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open TOFexplorer (.h5) file" })
    .click();
  await page.getByRole("button", { name: "◫ a.h5" }).dblclick();
  const ionLoader = page
    .getByTestId("panel-ion")
    .getByRole("status", { name: "Loading image plot" });
  await expect(ionLoader).toBeVisible();
  await expect(ionLoader).toBeHidden();
  const spectrum = page.getByTestId("panel-spectrum");
  await expect(spectrum).toHaveAttribute("data-y-scale", "log");
  const logSpectrum = await spectrum
    .locator("canvas")
    .first()
    .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await spectrum.getByRole("button", { name: "Use linear y scale" }).click();
  await expect(spectrum).toHaveAttribute("data-y-scale", "linear");
  await expect
    .poll(
      async () =>
        (await spectrum
          .locator("canvas")
          .first()
          .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())) !==
        logSpectrum,
    )
    .toBe(true);
  await spectrum
    .getByRole("button", { name: "Use logarithmic y scale" })
    .click();
  await expect(spectrum).toHaveAttribute("data-y-scale", "log");
  await expect
    .poll(
      async () =>
        (await spectrum
          .locator("canvas")
          .first()
          .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())) ===
        logSpectrum,
    )
    .toBe(true);
  const panels = ["ion", "spectrum", "front", "profile"].map((name) =>
    page.getByTestId(`panel-${name}`),
  );
  const boxes = await Promise.all(panels.map((panel) => panel.boundingBox()));
  expect(boxes[0]!.y).toBeLessThan(boxes[2]!.y);
  expect(boxes[1]!.y).toBeLessThan(boxes[3]!.y);
  expect(Math.abs(boxes[0]!.x - boxes[2]!.x)).toBeLessThan(2);
  expect(Math.abs(boxes[1]!.x - boxes[3]!.x)).toBeLessThan(2);
  expect(boxes[0]!.width).toBeLessThan(boxes[1]!.width * 0.8);
  const imageStage = page.getByTestId("plot-stage-ion");
  await expect(imageStage).toBeVisible();
  await expect(imageStage).toHaveAttribute("data-stage-ready", "true");
  expect(
    await page.evaluate(
      () => (window as Window & { imageStageFlash?: boolean }).imageStageFlash,
    ),
  ).toBe(false);
  const imageBox = (await imageStage.boundingBox())!;
  expect(Math.abs(imageBox.width - imageBox.height)).toBeLessThan(2);
  const picker = page.getByRole("button", { name: "Add signal" });
  await expect(picker).toBeVisible();
  await expect(page.getByLabel("Search stored signals")).toBeHidden();
  await picker.click();
  await expect(page.getByLabel("Search stored signals")).toBeFocused();
  await expect(
    page.locator(".signal-picker-popover").getByLabel("Search stored signals"),
  ).toBeVisible();
  await expect(
    page.getByRole("listbox", { name: "Stored signals" }),
  ).toBeVisible();
  expect(
    await page
      .getByRole("listbox", { name: "Stored signals" })
      .evaluate((element) => element.getBoundingClientRect().height),
  ).toBeLessThanOrEqual(200);
  await page.getByLabel("Search stored signals").fill("2");
  await expect(
    page.getByRole("listbox", { name: "Stored signals" }).getByRole("option"),
  ).toHaveCount(1);
  await expect(page.locator("select[aria-label='Stored signal']")).toHaveCount(
    0,
  );
  await page.getByLabel("Search stored signals").fill("no such signal");
  await expect(page.getByText("No matching signals")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();
  await picker.click();
  await expect(page.getByLabel("Search stored signals")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("listbox", { name: "Stored signals" }),
  ).toBeHidden();

  const overlay = page
    .getByTestId("panel-spectrum")
    .getByTestId("selection-overlay");
  await overlay.scrollIntoViewIfNeeded();
  let range = await overlay.getAttribute("data-x-range");
  const bounds = (await overlay.boundingBox())!;
  const beforeScroll = await page.evaluate(() => window.scrollY);
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.wheel(0, 140);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(beforeScroll);
  await expect(overlay).toHaveAttribute("data-x-range", range!);
  range = await overlay.getAttribute("data-x-range");
  const afterPageScroll = (await overlay.boundingBox())!;
  await page.keyboard.down("Control");
  await page.mouse.move(
    afterPageScroll.x + afterPageScroll.width / 2,
    afterPageScroll.y + afterPageScroll.height / 2,
  );
  await page.mouse.wheel(0, -140);
  await page.keyboard.up("Control");
  await expect(overlay).not.toHaveAttribute("data-x-range", range!);
});

test("full-size image maximize and restore stay responsive without fetching data", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-tofscope-user": `resize-${Date.now()}` });
  let dataRequests = 0;
  await page.route("**/analyses/*/data?*", async (route) => {
    dataRequests++;
    const response = await route.fetch();
    const data = await response.json();
    for (const name of ["ion", "front"]) {
      const panel = data.panels[name];
      if (!panel) continue;
      const rows = name === "ion" ? 128 : 1301;
      for (const [index, count] of [
        [0, 128],
        [1, rows],
      ]) {
        const axis = panel.axes[index];
        const low = axis.boundaries[0],
          high = axis.boundaries.at(-1);
        axis.values = Array.from(
          { length: count },
          (_, i) => low + ((i + 0.5) * (high - low)) / count,
        );
      }
      panel.values = Array.from({ length: rows }, (_, y) =>
        Array.from({ length: 128 }, (_, x) => x + y),
      );
      panel.intensity_range = [0, rows + 126];
    }
    await route.fulfill({ response, json: data });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open TOFexplorer (.h5) file" })
    .click();
  await page.getByRole("button", { name: "◫ a.h5" }).dblclick();
  await expect(
    page.getByTestId("panel-front").locator("canvas").first(),
  ).toBeVisible();
  const requestsBefore = dataRequests;
  for (const name of ["ion", "front"]) {
    const panel = page.getByTestId(`panel-${name}`);
    const times: number[] = [];
    for (let i = 0; i < 6; i++) {
      times.push(
        await panel.evaluate(async (el) => {
          const start = performance.now();
          el.querySelector<HTMLButtonElement>(
            'button[aria-label^="Maximize"],button[aria-label^="Restore"]',
          )!.click();
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          return performance.now() - start;
        }),
      );
      const canvas = await panel.locator("canvas").first().boundingBox();
      const stage = await panel.locator(".plot-stage").boundingBox();
      expect(Math.abs(canvas!.width - stage!.width)).toBeLessThan(2);
      expect(Math.abs(canvas!.height - stage!.height)).toBeLessThan(2);
    }
    console.log(JSON.stringify({ image: name, resize_ms: times }));
    // A single delayed browser frame on a shared runner does not measure resize speed.
    expect(
      times.filter((elapsed) => elapsed < 200).length,
      `At least five of six ${name} resizes must paint within 200 ms`,
    ).toBeGreaterThanOrEqual(5);
  }
  expect(dataRequests).toBe(requestsBefore);
});

test("plot toolbar actions are compact icons with tooltips in every pane", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({
    "x-tofscope-user": `toolbar-${Date.now()}`,
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open TOFexplorer (.h5) file" })
    .click();
  await page.getByRole("button", { name: "◫ a.h5", exact: true }).dblclick();
  for (const name of ["ion", "front", "spectrum", "profile"]) {
    const pane = page.getByTestId(`panel-${name}`);
    const pan = pane.getByRole("button", { name: "Pan", exact: true });
    const reset = pane.getByRole("button", { name: "Reset zoom", exact: true });
    if (name === "ion" || name === "front") {
      await expect(pan).toHaveCount(0);
      await expect(reset).toHaveCount(0);
    } else {
      await expect(pan.locator("svg")).toBeVisible();
      await expect(pan).toHaveText("");
      await expect(pan).toHaveAttribute("title", /Pan horizontally/);
      await pan.click();
      await expect(pan).toHaveAttribute("aria-pressed", "true");
      await pan.click();
      await expect(reset).toHaveAttribute("title", "Reset zoom");
      await expect(reset.locator("svg")).toBeVisible();
      await expect(reset).toHaveText("");
      await reset.click();
    }
    const save = pane.getByRole("button", { name: /^Export .* PNG$/ });
    await expect(save).toHaveAttribute("title", "Save plot/image as PNG");
    await expect(save.locator("svg")).toBeVisible();
    await expect(save).toHaveText("");
    const maximize = pane.getByRole("button", { name: /^Maximize / });
    await expect(maximize).toHaveAttribute(
      "title",
      (await maximize.getAttribute("aria-label"))!,
    );
    const heights = await Promise.all(
      (name === "ion" || name === "front"
        ? [save, maximize]
        : [reset, save, maximize]
      ).map(async (button) => (await button.boundingBox())!.height),
    );
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.5);
    await maximize.click();
    const restore = pane.getByRole("button", { name: /^Restore / });
    await expect(restore).toHaveAttribute(
      "title",
      (await restore.getAttribute("aria-label"))!,
    );
    await restore.click();
  }
});
