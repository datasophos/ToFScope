import { test, expect } from "./coverageFixture";

test("spectrum clicks and tiny pointer jitter preserve zoom; dragging still zooms", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({
    "x-tofscope-user": `spectrum-click-${Date.now()}`,
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: /Open TOFexplorer/ })
    .first()
    .click();
  await page.getByRole("button", { name: "◫ a.h5", exact: true }).dblclick();
  const panel = page.getByTestId("panel-spectrum");
  const overlay = panel.getByLabel("Mass spectrum selection");
  await overlay.hover();
  const original = (await overlay.getAttribute("data-x-range"))!;
  const b = (await overlay.boundingBox())!;
  await overlay.click({ position: { x: b.width * 0.9, y: b.height * 0.5 } });
  await expect(overlay).toHaveAttribute("data-x-range", original);
  await page.mouse.move(b.x + b.width * 0.9, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.9 + 2, b.y + b.height * 0.5 + 1);
  await page.mouse.up();
  await expect(overlay).toHaveAttribute("data-x-range", original);
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.8, b.y + b.height * 0.5, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(overlay).not.toHaveAttribute("data-x-range", original);
  const zoom = (await overlay.getAttribute("data-x-range"))!
    .split(",")
    .map(Number);
  expect(zoom[1]).toBeGreaterThan(zoom[0]);
  await panel.getByRole("button", { name: "Reset zoom", exact: true }).click();
  await expect(overlay).toHaveAttribute("data-x-range", original);
  await panel.getByRole("button", { name: "Use linear y scale" }).click();
  // The fixture's strongest peaks are at the right edge. Zoom toward the left.
  for (let i = 0; i < 4; i++) {
    const beforeScroll = (await overlay.getAttribute("data-x-range"))!;
    await overlay.dispatchEvent("wheel", {
      ctrlKey: true,
      deltaY: -100,
      clientX: b.x + b.width * 0.1,
    });
    await expect(overlay).not.toHaveAttribute("data-x-range", beforeScroll);
  }
  const scrollRange = (await overlay.getAttribute("data-x-range"))!;
  const fitY = panel.getByRole("button", { name: "Fit Y to visible peaks" });
  await fitY.hover();
  const canvas = panel.locator(".chart canvas");
  const renderedSpectrum = () =>
    canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
  const beforeFit = await renderedSpectrum();
  await fitY.click();
  await expect
    .poll(async () => (await renderedSpectrum()) !== beforeFit)
    .toBe(true);
  await expect(overlay).toHaveAttribute("data-x-range", scrollRange);
  const profilePanel = page.getByTestId("panel-profile");
  const profile = profilePanel.getByLabel("Depth profile selection");
  await profile.hover();
  const profileBox = (await profile.boundingBox())!;
  await profile.click({
    position: { x: profileBox.width / 2, y: profileBox.height / 2 },
  });
  await expect(page.getByLabel("Frame", { exact: true })).toHaveValue("1");
  for (let i = 0; i < 4; i++) {
    const beforeScroll = (await profile.getAttribute("data-x-range"))!;
    await profile.dispatchEvent("wheel", {
      ctrlKey: true,
      deltaY: -100,
      clientX: profileBox.x + profileBox.width * 0.1,
    });
    await expect(profile).not.toHaveAttribute("data-x-range", beforeScroll);
  }
  const zoomedDepthRange = (await profile.getAttribute("data-x-range"))!;
  const fitProfile = profilePanel.getByRole("button", {
    name: "Fit Y to visible traces",
  });
  await fitProfile.hover();
  const profileCanvas = profilePanel.locator(".chart canvas");
  const renderProfile = () =>
    profileCanvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
  const beforeProfileFit = await renderProfile();
  await fitProfile.click();
  await expect
    .poll(async () => (await renderProfile()) !== beforeProfileFit)
    .toBe(true);
  await expect(profile).toHaveAttribute("data-x-range", zoomedDepthRange);
});
