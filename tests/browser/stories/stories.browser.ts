/**
 * Every story renders, without an error.
 *
 * One test per story in the built Storybook's index, so adding a story adds its test.
 * Each opens the story on its own (`iframe.html`, the canvas without Storybook's UI)
 * and fails on an uncaught exception, a console error, or a story that rendered
 * nothing. Storybook's own test runner is built on Vitest; the repo already runs
 * Playwright, so the stories run here instead (ADR 0039).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { watchConsole } from "../helpers/audit";

interface IndexEntry {
  id: string;
  title: string;
  name: string;
  type: "story" | "docs";
}

const index = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../../packages/ui/storybook-static/index.json"),
    "utf8",
  ),
) as { entries: Record<string, IndexEntry> };

const stories = Object.values(index.entries).filter((e) => e.type === "story");

test("the Storybook has stories", () => {
  expect(stories.length).toBeGreaterThan(0);
});

for (const story of stories) {
  test(`${story.title} › ${story.name}`, async ({ page }) => {
    const consoleLog = watchConsole(page);
    await page.goto(`/iframe.html?id=${story.id}&viewMode=story`);
    const root = page.locator("#storybook-root");
    // Storybook marks the page once the story has rendered (or failed to).
    await page.waitForFunction(
      () =>
        document.body.classList.contains("sb-show-main") ||
        document.body.classList.contains("sb-show-errordisplay"),
    );
    await expect(page.locator("#error-message")).toBeHidden();
    // Something visible, not just text: a strip or a glyph has none.
    await expect(root.locator(":scope > *").first()).toBeVisible();
    expect(consoleLog.errors()).toEqual([]);
  });
}
