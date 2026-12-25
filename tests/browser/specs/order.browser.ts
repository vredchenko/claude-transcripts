/**
 * Getting to either end of a session, and reading it latest first — on a session too
 * long to load whole, which is where both are worth having and easy to get wrong.
 */
import { expect, type Page, test } from "@playwright/test";
import { SESSIONS, type TranscriptEntry } from "../fixtures/corpus";
import { LIVE, SessionDetailPage, setupPage } from "../helpers/app";
import { announceChange } from "../helpers/mock-api";

/** Where loading stops by itself. */
const CEILING = 300;
/** Well past it, and not a multiple of the page size (100). */
const LONG = 1_050;
const SESSION = SESSIONS[0]!;

const turn = (i: number): TranscriptEntry => ({
  role: i % 2 ? "assistant" : "user",
  text: i === 110 ? `message ${i}. Mentions a heron.` : `message ${i}.`,
  timestamp: new Date(Date.parse("2026-03-01T00:00:00Z") + i * 90_000).toISOString(),
});

async function open(page: Page, length: number, search = "") {
  const transcript = Array.from({ length }, (_, i) => turn(i));
  await setupPage(page, { transcript, transcriptAutoLoadMax: CEILING });
  const detail = new SessionDetailPage(page);
  await detail.goto(SESSION.sessionId, search);
  await expect(detail.turnCards.first()).toBeVisible();
  const record = async (count = 1) => {
    for (let n = 0; n < count; n++) transcript.push(turn(transcript.length));
    await announceChange(page, SESSION.sessionId);
  };
  return { detail, record };
}

/** The transcript has stopped loading: at the ceiling, or with nothing left. */
const loaded = (detail: SessionDetailPage, count: number) =>
  expect(detail.turnCards).toHaveCount(count, { timeout: 15_000 });

const text = (i: number) => `message ${i}.`;

test.beforeEach(() => {
  test.skip(LIVE, "needs a controlled transcript");
});

test("opens at the top; the arrow goes to the latest entry of a long session", async ({ page }) => {
  const { detail } = await open(page, LONG);
  await expect(detail.turnCards.first()).toContainText(text(0));
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(detail.jumpTo("earliest")).toBeDisabled();

  await detail.jumpTo("latest").click();
  await expect(detail.turnCards.last()).toContainText(text(LONG - 1));
  await expect(detail.turnCards.last()).toBeInViewport();

  // Earlier entries load above without moving the reader off the end.
  await loaded(detail, 350);
  await expect(detail.turnCards.last()).toBeInViewport();
  await expect(detail.jumpTo("latest")).toBeDisabled();
  await expect(detail.loadRest).toHaveText("Load the remaining 700 entries");

  await detail.jumpTo("earliest").click();
  await expect(detail.turnCards.first()).toContainText(text(0));
  await expect(detail.turnCards.first()).toBeInViewport();
});

test("after the jump the page follows a running session, until scrolled up", async ({ page }) => {
  const { detail, record } = await open(page, 150);
  await loaded(detail, 150);
  await detail.jumpTo("latest").click();
  await record();
  await expect(detail.turnCards.last()).toContainText(text(150));
  await expect(detail.turnCards.last()).toBeInViewport();

  await page.evaluate(() => window.scrollBy(0, -1_500));
  await expect(detail.jumpTo("latest")).toBeEnabled();
  await record(5);
  await loaded(detail, 156);
  await expect(detail.turnCards.last()).not.toBeInViewport();
});

test("latest first starts from the newest entry and keeps up past the ceiling", async ({
  page,
}) => {
  const { detail, record } = await open(page, LONG);
  await detail.selectOrder("Latest first");
  await expect(page).toHaveURL(/order=newest/);
  await expect(detail.turnCards.first()).toContainText(text(LONG - 1));
  await expect(detail.turnCards.nth(1)).toContainText(text(LONG - 2));
  await expect(detail.turnCards.first()).toContainText("1m 30s earlier");
  await loaded(detail, 350);

  // More than a page at once, so the last page fills up and another follows it.
  await record(120);
  await expect(detail.turnCards.first()).toContainText(text(LONG + 119));

  await detail.selectReader("Raw");
  await expect(detail.transcriptRows.first()).toContainText(`#${LONG + 119}`);

  await detail.selectOrder("Earliest first");
  await expect(detail.transcriptRows.first()).toContainText("#0");
  await expect(page).not.toHaveURL(/order=/);
});

test("new entries above don't move what is being read", async ({ page }) => {
  const { detail, record } = await open(page, 150, "?order=newest");
  await expect(detail.turnCards.first()).toContainText(text(149));
  await loaded(detail, 150);
  const reading = detail.turnCards.filter({ hasText: text(120) });
  await reading.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(100);
  const before = (await reading.boundingBox())!.y;
  await record(5);
  await expect(detail.turnCards.first()).toContainText(text(154));
  expect(Math.abs((await reading.boundingBox())!.y - before)).toBeLessThan(3);
});

test("nor in a browser without scroll anchoring", async ({ page }) => {
  // Safari, as far as this page can tell.
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = ((...args: [string, string]) =>
      args[0] !== "overflow-anchor" && supports(...args)) as typeof CSS.supports;
  });
  const { detail, record } = await open(page, 150, "?order=newest");
  await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
  await loaded(detail, 150);
  const reading = detail.turnCards.filter({ hasText: text(120) });
  await reading.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(100);
  const before = (await reading.boundingBox())!.y;
  await record(5);
  await expect(detail.turnCards.first()).toContainText(text(154));
  expect(Math.abs((await reading.boundingBox())!.y - before)).toBeLessThan(3);
});

test("arriving from a search goes to the match in either order", async ({ page }) => {
  const { detail } = await open(page, 250, "?q=heron&order=newest");
  await expect(detail.turnCards.first()).toContainText(text(249));
  await expect(detail.turnCards.filter({ hasText: text(110) })).toBeInViewport();
});

test("one speaker's turns reverse too, from the latest when not all fit", async ({ page }) => {
  const { detail } = await open(page, 1_300);
  await detail.selectSpeaker("User");
  await expect(page.getByText("500 turns by you (truncated)")).toBeVisible();
  await detail.selectOrder("Latest first");
  await expect(
    page.getByText("500 turns by you (the latest; earlier ones left out)"),
  ).toBeVisible();
  await expect(page.getByText(text(1_298))).toBeInViewport();
});
