import { test, expect, type Page } from "@playwright/test";

const PASSWORD = process.env.DEMO_PASSWORD ?? "HomeSphere@2026";

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.press("#password", "Enter");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("professor runs Scenario A end to end", async ({ page }) => {
  await login(page, "professor@homesphere.demo");
  await page.goto("/part-b/scenarios?s=A");
  await page.getByRole("button", { name: "Run Scenario A" }).click();
  await expect(page.getByTestId("progress")).toHaveText(/Step 0 of 11/);
  await page.getByRole("button", { name: "Next step" }).click();
  await expect(page.getByTestId("progress")).toHaveText(/Step 1 of 11/);
  await page.getByRole("button", { name: "Run all" }).click();
  await expect(page.getByTestId("progress")).toHaveText(/Step 11 of 11/, { timeout: 60_000 });
  const tl = page.getByTestId("timeline");
  await expect(tl).toContainText("85");
  await expect(tl).toContainText("Arjun");
  await expect(tl).toContainText("84");
  await expect(tl).toContainText("Hot");
  await expect(tl).toContainText("merged");
  const blocked = page.getByTestId("blocked");
  await expect(blocked.first()).toContainText("Why not sent");
  await expect(page.getByTestId("final")).toBeVisible();
  // Every step appears exactly once.
  await expect(tl.locator(":scope > li")).toHaveCount(11);
  await expect(tl.getByText(/M1 re-score/)).toHaveCount(1);
});

test("professor runs Scenario B: hold ON, renewal and campaign blocked for the hold, one ticket id", async ({ page }) => {
  await login(page, "professor@homesphere.demo");
  await page.goto("/part-b/scenarios?s=B");
  await page.getByRole("button", { name: "Run all" }).click();
  await expect(page.getByTestId("progress")).toHaveText(/Step 8 of 8/, { timeout: 60_000 });
  const tl = page.getByTestId("timeline");
  await expect(tl).toContainText("P1");
  await expect(tl).toContainText("V4 escalation · service hold ON");
  await expect(tl).toContainText("Service hold ON + senior service manager alerted");
  await expect(tl).toContainText("health 22/100");
  await expect(tl).not.toContainText("undefined");
  const step3 = tl.locator(":scope > li").nth(2).getByTestId("blocked");
  await expect(step3.locator("div", { hasText: /smart lighting/i }).first()).toContainText("Why not sent: Service hold");
  await expect(step3.locator("div", { hasText: /renews/i }).first()).toContainText("Why not sent: Service hold");
  const ids = new Set((await tl.innerText()).match(/#\d+/g));
  expect(ids.size).toBe(1);
  await expect(page.getByTestId("resume")).toContainText("blocked");
  await page.selectOption("select#csat", "4");
  await page.getByRole("button", { name: /fast-forward/i }).click();
  const resume = page.getByTestId("resume");
  await expect(resume.locator("tr", { hasText: "Smart-lighting" })).toContainText("resumed", { timeout: 60_000 });
  await expect(resume.locator("tr", { hasText: "Cross-sell" })).toContainText("resumed");
});

test("Marketing sees case notes masked", async ({ page }) => {
  await login(page, "ashna@homesphere.demo");
  await page.goto("/service/tickets/1");
  await expect(page.getByText("Service case restricted")).toBeVisible();
  await page.goto("/part-b/customer-360");
  await expect(page.getByText("🔒 restricted").first()).toBeVisible();
});
