/**
 * Playwright config for the UI library's stories (`bun run test:stories`).
 *
 * Runs against the built Storybook (`bun run build:storybook` first), served
 * statically, so it tests what the project site publishes. One browser and one width:
 * the stories check that each component renders in each state; layout across engines
 * and widths is the webui suite's job (playwright.config.ts).
 */
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.STORYBOOK_TEST_PORT || 7660);

export default defineConfig({
  testDir: "./tests/browser/stories",
  testMatch: /.*\.browser\.ts$/,
  outputDir: "./tests/browser/.results-stories",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    contextOptions: { reducedMotion: "reduce" },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `bun run tests/browser/stories/serve.ts ${port}`,
    url: `http://127.0.0.1:${port}/index.json`,
    reuseExistingServer: !process.env.CI,
  },
});
