import { expect, test } from "@playwright/test";

test("the configured pixel budget evicts ion maps and front projections", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({
    "x-tofscope-user": `image-cache-${Date.now()}`,
  });
  await page.route("**/api/v1/auth/session", async (route) => {
    const response = await route.fetch();
    const session = await response.json();
    await route.fulfill({
      response,
      json: {
        ...session,
        image_cache_pixels: 1,
      },
    });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Open TOFexplorer (.h5) file" })
    .click();
  await page.getByRole("button", { name: "◫ a.h5" }).dblclick();
  const ion = page.getByTestId("panel-ion");
  const front = page.getByTestId("panel-front");
  await expect(ion).toHaveAttribute("data-content-version", /.+/);
  await expect(front).toHaveAttribute("data-content-version", /.+/);
  const ionVersion = await ion.getAttribute("data-content-version");
  const frontVersion = await front.getAttribute("data-content-version");
  await ion.getByRole("button", { name: "Image display settings" }).click();
  const log = page.getByRole("checkbox", { name: "Log colors" });
  await log.click();
  await expect(ion).not.toHaveAttribute("data-content-version", ionVersion!);
  await expect(front).not.toHaveAttribute(
    "data-content-version",
    frontVersion!,
  );

  const requested = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/data"),
  );
  await log.click();
  const panels = new URL((await requested).url()).searchParams.get("panels");
  expect(panels?.split(",")).toEqual(expect.arrayContaining(["ion", "front"]));
  await expect(ion).toHaveAttribute("data-content-version", ionVersion!);
  await expect(front).toHaveAttribute("data-content-version", frontVersion!);
});
