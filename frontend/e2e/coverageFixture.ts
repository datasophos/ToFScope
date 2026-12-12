import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test as base, expect, type BrowserContext } from "@playwright/test";

export { expect };
export type { Page } from "@playwright/test";

export async function attachCoverage(context: BrowserContext) {
  if (process.env.TOFSCOPE_COVERAGE !== "1") return;
  const output = join(process.cwd(), ".nyc_output");
  mkdirSync(output, { recursive: true });
  await context.exposeFunction("saveCoverage", (coverage: string | undefined) => {
    if (coverage) writeFileSync(join(output, `${randomUUID()}.json`), coverage);
  });
  await context.addInitScript(() => {
    window.addEventListener("beforeunload", () => {
      const instrumented = window as unknown as { __coverage__?: unknown; saveCoverage: (value: string | undefined) => void };
      instrumented.saveCoverage(JSON.stringify(instrumented.__coverage__));
    });
  });
}

export async function saveCoverage(context: BrowserContext) {
  if (process.env.TOFSCOPE_COVERAGE !== "1") return;
  for (const page of context.pages()) {
    await page.evaluate(() => {
      const instrumented = window as unknown as { __coverage__?: unknown; saveCoverage: (value: string | undefined) => void };
      instrumented.saveCoverage(JSON.stringify(instrumented.__coverage__));
    });
  }
}

export const test = base.extend<{ cleanupAnalyses: void }>({
  cleanupAnalyses: [async ({ request }, runFixture) => {
    await runFixture();
    // This closes every owner's analyses, so the shared test server requires one worker.
    // Only the disposable local test server provides this endpoint.
    if (!process.env.TOFSCOPE_TEST_URL) {
      const response = await request.post("http://127.0.0.1:18764/test/close-analyses");
      if (!response.ok()) throw new Error(`Test analysis cleanup failed: ${response.status()}`);
    }
  }, { auto: true }],
  context: async ({ context }, runFixture) => {
    await attachCoverage(context);
    await runFixture(context);
    await saveCoverage(context);
  },
});
