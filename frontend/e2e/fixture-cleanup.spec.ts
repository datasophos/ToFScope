import { test, expect } from "./coverageFixture";

test.describe.serial("browser fixture isolation", () => {
  test.skip(Boolean(process.env.TOFSCOPE_TEST_URL), "Requires the disposable test server");
  test.use({ extraHTTPHeaders: { "x-tofscope-user": "fixture-cleanup" } });

  test("leaves analyses open for two owners", async ({ page, browser }) => {
    const other = await browser.newContext({ extraHTTPHeaders: { "x-tofscope-user": "fixture-cleanup-other" } });
    const otherPage = await other.newPage();
    for (const current of [page, otherPage]) {
      await current.goto("/");
      await current.getByRole("button", { name: "Open TOFexplorer file" }).click();
      await current.getByRole("button", { name: "◫ a.h5" }).dblclick();
      await expect(current.getByTestId("analysis")).toBeVisible();
    }
    await other.close();
  });

  test("starts the next test without the previous analyses", async ({ request }) => {
    for (const owner of ["fixture-cleanup", "fixture-cleanup-other"]) {
      const response = await request.get("/api/v1/analyses", { headers: { "x-tofscope-user": owner } });
      expect(response.ok()).toBeTruthy();
      expect(await response.json()).toEqual([]);
    }
  });
});
