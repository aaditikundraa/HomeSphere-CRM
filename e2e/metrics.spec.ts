import { test, expect } from "@playwright/test";

test("metrics shows the Part 2 section", async ({ page }) => {
  await page.goto("/login");
  await page.fill("#email", "professor@homesphere.demo");
  await page.fill("#password", process.env.DEMO_PASSWORD ?? "HomeSphere@2026");
  await page.press("#password", "Enter");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto("/metrics");
  const m = page.getByTestId("partb-metrics");
  await expect(m).toContainText("Duplicate rate before → after merge");
  await expect(m).toContainText("Health-gate pass rate");
  await expect(page.getByText("Messages blocked, by reason")).toBeVisible();
  await page.goto("/coverage");
  await expect(page.getByText("Part 2 brief").first()).toBeVisible();
});
