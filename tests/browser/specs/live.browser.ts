/**
 * Does an open page follow a recording without being reloaded?
 */
import { expect, test } from "@playwright/test";
import { SESSIONS } from "../fixtures/corpus";
import { LIVE, SessionsListPage, setupPage } from "../helpers/app";
import { announceChange } from "../helpers/mock-api";

test("a session recorded while the list is open appears in it", async ({ page }) => {
  test.skip(LIVE, "needs a controlled corpus");
  const sessions = [...SESSIONS];
  await setupPage(page, { sessions });
  const list = new SessionsListPage(page);
  await list.goto();
  await expect(list.rows).toHaveCount(SESSIONS.length);

  const added = { ...SESSIONS[0]!, sessionId: "feedface-0000-4000-8000-000000000000" };
  sessions.unshift(added);
  await announceChange(page, added.sessionId);

  await expect(list.rows).toHaveCount(SESSIONS.length + 1);
  await expect(page.getByText(`${SESSIONS.length + 1} sessions`)).toBeVisible();
});

test("a failed refresh leaves the list on screen", async ({ page }) => {
  test.skip(LIVE, "needs a controlled failure");
  await setupPage(page);
  const list = new SessionsListPage(page);
  await list.goto();
  await expect(list.rows).toHaveCount(SESSIONS.length);

  let failures = 0;
  await page.route(
    (url) => url.pathname === "/api/sessions",
    (route) => {
      failures++;
      return route.fulfill({ status: 500, body: "{}" });
    },
  );
  await announceChange(page, SESSIONS[0]!.sessionId);

  // The first try and its one retry.
  await expect.poll(() => failures).toBeGreaterThanOrEqual(2);
  await expect(list.rows).toHaveCount(SESSIONS.length);
});
