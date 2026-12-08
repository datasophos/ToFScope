import { manageSignals, addSignal } from "./signal-controls";
import { test, expect } from "./coverageFixture";
test("old image stays visible during a delayed signal switch", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({
    "x-tofscope-user": `signal-race-${Date.now()}`,
  });
  await page.route("**/api/v1/auth/session", async (route) => {
    const response = await route.fetch();
    const session = await response.json();
    delete session.image_cache_bytes;
    await route.fulfill({ response, json: session });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open TOFexplorer (.h5) file" })
    .click();
  await page.getByRole("button", { name: "◫ a.h5" }).dblclick();
  const ion = page.getByTestId("panel-ion");
  await expect(ion.locator("canvas").first()).toBeVisible();
  const before = (await ion.getAttribute("data-content-version"))!;
  const loading = ion.getByRole("status", { name: "Loading image plot" });
  await expect(ion.locator(".plot-status")).toContainText("frames");
  await expect(
    page.getByTestId("panel-front").locator(".plot-status"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add signal", exact: true }).click();
  await page
    .getByRole("listbox", { name: "Stored signals" })
    .getByRole("option")
    .first()
    .click();
  await manageSignals(page);
  await expect(page.getByTestId("signal-row")).toHaveCount(2);
  const row = page.getByTestId("signal-row").last();
  let entered!: () => void, release!: () => void;
  const waiting = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r));
  let hold = true;
  await page.route("**/analyses/*/data?*", async (route) => {
    if (
      hold &&
      new URL(route.request().url()).searchParams.get("panels")?.includes("ion")
    ) {
      hold = false;
      entered();
      await gate;
    }
    await route.continue();
  });
  await row.getByRole("radio").click();
  await waiting;
  await expect(ion).toHaveAttribute("data-content-version", before);
  await expect(loading).toBeVisible();
  release();
  await expect(loading).toBeHidden();
  await expect(row.getByRole("radio")).toBeChecked();
  await expect(ion).not.toHaveAttribute("data-content-version", before);

  const firstSignal = page.getByTestId("signal-row").first().getByRole("radio");
  const profileResponse = () =>
    page.waitForResponse((response) =>
      (new URL(response.url()).searchParams.get("panels") ?? "")
        .split(",")
        .includes("profile"),
    );
  const returning = profileResponse();
  await firstSignal.click();
  expect(
    new URL((await returning).url()).searchParams.get("panels"),
  ).not.toContain("ion");
  expect(
    new URL((await returning).url()).searchParams.get("panels"),
  ).not.toContain("front");
  await expect(ion).toHaveAttribute("data-content-version", before);

  await page.getByRole("button", { name: "Close Manage signals" }).click();
  await page
    .getByRole("group", { name: "Image source" })
    .getByRole("button", { name: "SE", exact: true })
    .click();
  await expect(
    ion.getByRole("heading", { name: "SE Image", exact: true }),
  ).toBeVisible();
  await expect(ion.locator(".plot-status")).toContainText("SE · native pixels");
  await manageSignals(page);
  const switching = profileResponse();
  await row.getByRole("radio").click();
  expect(
    new URL((await switching).url()).searchParams.get("panels"),
  ).not.toContain("ion");
  await expect(loading).toBeHidden();
});

test("a stale open draft cannot overwrite a newer completed edit from another view", async ({
  page,
}) => {
  const owner = `draft-conflict-${Date.now()}`;
  await page.setExtraHTTPHeaders({ "x-tofscope-user": owner });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open TOFexplorer (.h5) file" })
    .click();
  await page.getByRole("button", { name: "◫ a.h5" }).dblclick();
  await addSignal(page);
  await page
    .getByRole("button", { name: "Create from spectrum", exact: true })
    .click();
  await page.getByLabel("Signal name", { exact: true }).fill("Ti");
  await page.getByLabel("Mass lower 1", { exact: true }).fill("1");
  await page.getByLabel("Mass upper 1", { exact: true }).fill("2");
  await page
    .getByRole("button", { name: "Calculate signal", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Signal editor" }),
  ).toBeHidden();
  await manageSignals(page);
  const row = page.getByTestId("signal-row").filter({ hasText: "Ti" });
  const signalId = await row.getAttribute("data-signal-id");
  await row.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByRole("button", { name: "Edit signal", exact: true }).click();
  await page.getByLabel("Mass lower 1", { exact: true }).fill("1.1");
  const headers = {
    "x-tofscope-user": owner,
    Origin: new URL(page.url()).origin,
  };
  const analyses = await (
    await page.request.get("/api/v1/analyses", { headers })
  ).json();
  const id = analyses[0].id;
  const state = await (
    await page.request.get(`/api/v1/analyses/${id}`, { headers })
  ).json();
  const response = await page.request.post(`/api/v1/analyses/${id}/jobs`, {
    headers,
    data: {
      request_id: crypto.randomUUID(),
      expected_revision: state.revision,
      dataset_generation: state.dataset.generation,
      spec: {
        name: "Ti external",
        intervals: [[3, 4]],
        frames: [0, 2],
        signal_id: signalId,
        expected_recipe_version: 1,
      },
    },
  });
  expect(response.status()).toBe(202);
  const job = await response.json();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/v1/jobs/${job.id}`, { headers })
          ).json()
        ).status,
    )
    .toBe("succeeded");
  await expect(row).toContainText("Ti external");
  await page
    .getByRole("button", { name: "Update signal", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Signal editor" }).getByRole("alert"),
  ).toBeVisible();
  const after = await (
    await page.request.get(`/api/v1/analyses/${id}`, { headers })
  ).json();
  expect(
    after.signals.find((s: { id: string }) => s.id === signalId).recipe
      .intervals,
  ).toEqual([[3, 4]]);
  await expect(page.getByLabel("Mass lower 1", { exact: true })).toHaveValue(
    "1.1",
  );
});
