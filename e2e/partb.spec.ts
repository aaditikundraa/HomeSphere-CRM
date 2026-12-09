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
});

test("professor runs Scenario B and fast-forwards with CSAT 5", async ({ page }) => {
  await login(page, "professor@homesphere.demo");
  await page.goto("/part-b/scenarios?s=B");
  await page.getByRole("button", { name: "Run all" }).click();
  await expect(page.getByTestId("progress")).toHaveText(/Step 8 of 8/, { timeout: 60_000 });
  const tl = page.getByTestId("timeline");
  await expect(tl).toContainText("P1");
  await expect(tl).toContainText(/Service hold/i);
  await expect(page.getByTestId("blocked").first()).toContainText(/Service hold/i);
  await expect(page.getByTestId("resume")).toContainText("blocked");
  await page.selectOption("select#csat", "5");
  await page.getByRole("button", { name: /fast-forward/i }).click();
  await expect(page.getByTestId("resume")).toContainText("resumes", { timeout: 60_000 });
});

test("Marketing sees case notes masked", async ({ page }) => {
  await login(page, "ashna@homesphere.demo");
  await page.goto("/service/tickets/1");
  await expect(page.getByText("Service case restricted")).toBeVisible();
  await page.goto("/part-b/customer-360");
  await expect(page.getByText("🔒 restricted").first()).toBeVisible();
});
