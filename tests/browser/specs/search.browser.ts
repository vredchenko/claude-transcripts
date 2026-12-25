/**
 * Search results: showing what matched, and taking you to it.
 *
 * The two failures this guards against are the ones that made search results hard to
 * use in the first place. A result that doesn't mark the matched term makes you re-read
 * the snippet to find your own query in it. And a result that drops the query on the
 * way to the session drops you at entry #0 of a five-thousand-entry transcript, with
 * the thing you searched for somewhere below.
 */
import { expect, test } from "@playwright/test";
import {
  FIRST_PROMPTS,
  MULTI_DAY_SESSION,
  SEARCH_FOLDED_QUERY,
  SEARCH_METADATA_QUERY,
  SEARCH_QUERY,
} from "../fixtures/corpus";
import { LIVE, SearchResultsPage, SessionDetailPage, setupPage } from "../helpers/app";

/** `<mark>` elements, whatever wraps them. */
const marks = (page: import("@playwright/test").Page) => page.locator("mark");

test.describe("results page", () => {
  test("marks the matched term in a conversation snippet", async ({ page }) => {
    await setupPage(page);
    const search = new SearchResultsPage(page);
    await search.goto(SEARCH_QUERY);

    const firstResult = search.turnResults.first();
    await expect(firstResult).toBeVisible();
    const marked = firstResult.locator("mark").first();
    await expect(marked).toBeVisible();
    await expect(marked).toHaveText(new RegExp(SEARCH_QUERY, "i"));
  });

  test("says which session each result is from", async ({ page }) => {
    test.skip(LIVE, "asserts fixture metadata");
    await setupPage(page);
    const search = new SearchResultsPage(page);
    await search.goto(SEARCH_QUERY);

    // One card for the session, with both of its matches inside. A project's sessions
    // look alike, so the card has to say when it ran and what it was opened with.
    await expect(search.sessionResults).toHaveCount(1);
    const card = search.sessionResults.first();
    await expect(card).toContainText("beacon-service");
    await expect(card).toContainText(/\w+ 1[34] \w+ \d{2}:\d{2}/);
    await expect(card).toContainText("4d ago");
    await expect(card).toContainText(FIRST_PROMPTS[MULTI_DAY_SESSION.sessionId]!);
    await expect(card).toContainText("24 prompts");
    await expect(card).toContainText("claude-opus-5[1m]");
    await expect(card).toContainText("@ build-agent-01");
    await expect(search.turnResults).toHaveCount(2);
    await expect(search.turnResults.first()).toContainText(/\d{2}:\d{2}/);
  });

  test("says which field a metadata hit matched on", async ({ page }) => {
    test.skip(LIVE, "depends on what the corpus matches");
    await setupPage(page);
    const search = new SearchResultsPage(page);
    await search.goto(SEARCH_METADATA_QUERY);

    // A session hit is a row of metadata; without this the reader can't tell why it
    // is in the results at all.
    await expect(search.sessionResults.first().getByText(/matched project/)).toBeVisible();
  });

  test("does not render markup in a snippet as markup", async ({ page }) => {
    test.skip(LIVE, "needs the fixture's markup-bearing turn");
    await setupPage(page);
    const search = new SearchResultsPage(page);
    // The corpus turn containing "<local-command-caveat>" — transcripts carry
    // arbitrary markup, and a snippet must show it, not run it.
    await search.goto("local-command-caveat");
    const result = search.turnResults.first();
    await expect(result).toContainText("<local-command-caveat>");
    // If the tag had been parsed there would be an element, not text.
    expect(await page.locator("local-command-caveat").count()).toBe(0);
  });
});

test.describe("following a result into its session", () => {
  test("opens the session at the turn that was clicked, not at its first match", async ({
    page,
  }) => {
    test.skip(LIVE, "fixture-specific transcript");
    await setupPage(page);
    const search = new SearchResultsPage(page);
    await search.goto(SEARCH_QUERY);
    await search.turnResults.filter({ hasText: "Backoff caps at 30s" }).getByRole("link").click();

    await expect(page).toHaveURL(new RegExp(`\\?q=${SEARCH_QUERY}&entry=8$`));
    const detail = new SessionDetailPage(page);
    const match = detail.turnCards.filter({ hasText: "Backoff caps at 30s" });
    await expect(match.locator("mark").first()).toBeInViewport();
    // The raw reader numbers its rows, so it shows exactly which entry was opened.
    await detail.selectReader("Raw");
    const expanded = page.locator(".MuiAccordionSummary-root[aria-expanded='true']");
    await expect(expanded).toHaveCount(1);
    await expect(expanded).toContainText("#8");
  });

  test("goes to the match in a session that was already read", async ({ page }) => {
    test.skip(LIVE, "fixture-specific transcript");
    await setupPage(page);
    // Short enough that the match is off screen from the top.
    await page.setViewportSize({ width: 1000, height: 300 });
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId);
    await expect(detail.turnCards.first()).toBeVisible();

    // The transcript is cached now, so its rows are drawn, and the jump made, before the
    // router is done navigating. It must not then scroll back to the top. Once from the
    // results page, once from the omnibox's preview.
    const search = new SearchResultsPage(page);
    const match = detail.turnCards.filter({ hasText: "Backoff caps at 30s" }).locator("mark");
    await search.searchFromHeader(SEARCH_QUERY);
    await search.turnResults.filter({ hasText: "Backoff caps at 30s" }).getByRole("link").click();
    await expect(page).toHaveURL(/entry=8$/);
    await page.waitForTimeout(300);
    await expect(match.first()).toBeInViewport();

    await page.getByRole("link", { name: "← All sessions" }).click();
    await page.getByRole("textbox", { name: "Omnibox" }).fill(SEARCH_QUERY);
    await page.getByRole("button", { name: /Backoff caps at 30s/ }).click();
    await expect(page).toHaveURL(/entry=8$/);
    await page.waitForTimeout(300);
    await expect(match.first()).toBeInViewport();
  });

  test("a session that only matched on a field opens at the top", async ({ page }) => {
    test.skip(LIVE, "depends on what the corpus matches");
    await setupPage(page);
    const search = new SearchResultsPage(page);
    await search.goto("Grep");
    await search.sessionResults.first().getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${MULTI_DAY_SESSION.sessionId}$`));
  });

  test("carries the query, and marks it in the transcript", async ({ page }) => {
    await setupPage(page);
    const search = new SearchResultsPage(page);
    await search.goto(SEARCH_QUERY);

    // The card's own link, above its matches, goes to the best of them.
    await search.sessionResults.first().getByRole("link").first().click();
    await expect(page).toHaveURL(new RegExp(`/app/sessions/[^?]+\\?q=${SEARCH_QUERY}`));
    await expect(page.getByRole("heading", { name: "Transcript", exact: true })).toBeVisible();
    await expect(marks(page).first()).toBeVisible();
  });

  test("opens the matching entry rather than leaving it collapsed", async ({ page }) => {
    test.skip(LIVE, "fixture-specific transcript");
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId, `?q=${SEARCH_QUERY}`);
    await detail.selectReader("Raw");

    // The row the search led to is expanded on arrival: landing on a collapsed row
    // means the reader still has to hunt for the thing they searched for.
    const expanded = page.locator(".MuiAccordionSummary-root[aria-expanded='true']");
    await expect(expanded).toHaveCount(1);
    await expect(expanded).toContainText(new RegExp(SEARCH_QUERY, "i"));
  });

  test("marks the match in the turn it was said in", async ({ page }) => {
    test.skip(LIVE, "fixture-specific transcript");
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId, `?q=${SEARCH_QUERY}`);

    // The timeline is the default reader, so the match has to be findable there —
    // marked, inside a dialogue turn, without the reader opening anything.
    const marked = detail.turnCards.locator("mark").first();
    await expect(marked).toBeVisible();
    await expect(marked).toHaveText(new RegExp(SEARCH_QUERY, "i"));
  });

  test("opens the fold a match is hiding in", async ({ page }) => {
    test.skip(LIVE, "fixture-specific transcript");
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    // A term that only occurs in a tool result — which the timeline folds away. A fold
    // that stayed shut here would hide the very thing the reader searched for.
    await detail.goto(MULTI_DAY_SESSION.sessionId, `?q=${SEARCH_FOLDED_QUERY}`);

    // Exactly the one fold holding it, opened; the others stay shut.
    await expect(detail.folds.and(page.locator("[aria-expanded='true']"))).toHaveCount(1);
    // And the row inside it: a tool call, since the term is in a tool's result.
    const expanded = detail.toolCallRows.filter({
      has: page.locator("button[aria-expanded='true']"),
    });
    await expect(expanded).toHaveCount(1);
    await expect(expanded).toContainText(new RegExp(SEARCH_FOLDED_QUERY, "i"));
  });

  test("states why the transcript is highlighted, and can clear it", async ({ page }) => {
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId, `?q=${SEARCH_QUERY}`);

    const banner = page.getByText(`matches for "${SEARCH_QUERY}"`);
    await expect(banner).toBeVisible();

    await page.getByTestId("CancelIcon").click();
    await expect(page).not.toHaveURL(/\?/);
    await expect(marks(page)).toHaveCount(0);
  });

  test("highlights the speaker-split view too", async ({ page }) => {
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId, `?q=${SEARCH_QUERY}`);
    await detail.selectSpeaker("User");
    await expect(page.getByText(/turns? by you/)).toBeVisible();
    await expect(marks(page).first()).toBeVisible();
  });

  test("a session opened from the list has nothing highlighted", async ({ page }) => {
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId);
    await expect(marks(page)).toHaveCount(0);
  });
});

test.describe("searching from a session's page", () => {
  const box = (page: import("@playwright/test").Page) =>
    page.getByRole("textbox", { name: "Omnibox" });

  test("Enter finds in this session", async ({ page }) => {
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId);
    await box(page).fill(SEARCH_QUERY);
    await expect(page.getByText(`Find "${SEARCH_QUERY}" in this session`)).toBeVisible();
    await box(page).press("Enter");

    await expect(page).toHaveURL(
      new RegExp(`/app/sessions/${MULTI_DAY_SESSION.sessionId}\\?q=${SEARCH_QUERY}&entry=\\d+$`),
    );
    await expect(marks(page).first()).toBeVisible();
  });

  test("finding something else opens the fold it is hiding in", async ({ page }) => {
    test.skip(LIVE, "fixture-specific transcript");
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    // Already reading a find, so the transcript is on screen when the next one is asked.
    await detail.goto(MULTI_DAY_SESSION.sessionId, `?q=${SEARCH_QUERY}`);
    await expect(marks(page).first()).toBeVisible();
    await box(page).fill(SEARCH_FOLDED_QUERY);
    await box(page).press("Enter");
    await expect(detail.folds.and(page.locator("[aria-expanded='true']"))).toHaveCount(1);
  });

  test("goes to the match in a transcript already on screen", async ({ page }) => {
    test.skip(LIVE, "fixture-specific transcript");
    await setupPage(page);
    // Short enough that the match is below the fold: the router scrolls to the top on
    // navigating, which must not undo the jump to the match.
    await page.setViewportSize({ width: 1000, height: 300 });
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId);
    await expect(detail.turnCards.first()).toBeVisible();
    await box(page).fill(SEARCH_QUERY);
    await box(page).press("Enter");
    await expect(page).toHaveURL(/entry=\d+$/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await expect(marks(page).first()).toBeInViewport();
  });

  test("picking one of this session's matches opens it there", async ({ page }) => {
    test.skip(LIVE, "fixture-specific transcript");
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId);
    await box(page).fill(SEARCH_QUERY);
    await expect(page.getByText("In this session", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Claude.*Backoff caps/ }).click();
    await expect(page).toHaveURL(
      new RegExp(`/app/sessions/${MULTI_DAY_SESSION.sessionId}\\?q=${SEARCH_QUERY}&entry=\\d+$`),
    );
    await expect(marks(page).first()).toBeVisible();
  });

  test("Shift+Enter searches all sessions", async ({ page }) => {
    await setupPage(page);
    const detail = new SessionDetailPage(page);
    await detail.goto(MULTI_DAY_SESSION.sessionId);
    await box(page).fill(SEARCH_QUERY);
    await box(page).press("Shift+Enter");
    await expect(page).toHaveURL(new RegExp(`/app/search\\?q=${SEARCH_QUERY}$`));
  });

  test("results for one session can be widened to all of them", async ({ page }) => {
    await setupPage(page);
    await page.goto(`/app/search?q=${SEARCH_QUERY}&session=${MULTI_DAY_SESSION.sessionId}`);
    const chip = page.getByText(`in session ${MULTI_DAY_SESSION.sessionId.slice(0, 8)}`);
    await expect(chip).toBeVisible();
    await expect(page.getByText(/match(es)? in this session/)).toBeVisible();
    await expect(new SearchResultsPage(page).sessionResults).toHaveCount(1);
    await page.getByTestId("CancelIcon").click();
    await expect(page).toHaveURL(new RegExp(`/app/search\\?q=${SEARCH_QUERY}$`));
    await expect(chip).toHaveCount(0);
  });

  test("elsewhere, Enter still searches all sessions", async ({ page }) => {
    await setupPage(page);
    await page.goto("/app/");
    await box(page).fill(SEARCH_QUERY);
    await expect(page.getByText(/in this session/i)).toHaveCount(0);
    await box(page).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/app/search\\?q=${SEARCH_QUERY}$`));
  });
});
