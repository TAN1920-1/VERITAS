import { test, expect, type Page } from "@playwright/test";
import { DEMO, signIn } from "./helpers";

/**
 * Viewports mandated by the responsiveness spec: phones from 320px up, a
 * tablet, and laptop/desktop widths.
 */
const VIEWPORTS = [
  { name: "mobile-320", width: 320, height: 640 },
  { name: "mobile-375", width: 375, height: 812 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "mobile-430", width: 430, height: 932 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "laptop-1280", width: 1280, height: 800 },
  { name: "desktop-1440", width: 1440, height: 900 },
];

/** The shell's hamburger is only rendered below the `lg` breakpoint. */
const DRAWER_BREAKPOINT = 1024;
/** The desktop search field is only rendered from the `md` breakpoint up. */
const SEARCH_BREAKPOINT = 768;

const MENU_BUTTON = /open navigation menu/i;

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
}

for (const vp of VIEWPORTS) {
  test.describe(`Responsive layout @ ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("sign-in page renders without horizontal overflow", async ({ page }) => {
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: "Sign in to your workspace" })
      ).toBeVisible();
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    });

    test("workspace navigation adapts between sidebar and drawer", async ({ page }) => {
      await signIn(page, DEMO.student.email, DEMO.student.password);
      await expect(page).toHaveURL(/\/student$/);

      if (vp.width >= DRAWER_BREAKPOINT) {
        await expect(
          page.getByRole("navigation", { name: "Student navigation" }).first()
        ).toBeVisible();
        await expect(page.getByRole("button", { name: MENU_BUTTON })).toBeHidden();
      } else {
        const menu = page.getByRole("button", { name: MENU_BUTTON });
        await expect(menu).toBeVisible();
        await menu.click();
        await expect(
          page.getByRole("navigation", { name: "Student navigation" }).last()
        ).toBeVisible();
      }
    });

    test("authenticated pages do not overflow horizontally", async ({ page }) => {
      await signIn(page, DEMO.student.email, DEMO.student.password);
      await expect(page).toHaveURL(/\/student$/);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    });

    test("search stays reachable in the top bar", async ({ page }) => {
      await signIn(page, DEMO.student.email, DEMO.student.password);
      await expect(page).toHaveURL(/\/student$/);

      if (vp.width >= SEARCH_BREAKPOINT) {
        await expect(
          page.getByRole("searchbox", { name: "Search the workspace" })
        ).toBeVisible();
      } else {
        await expect(page.getByRole("button", { name: /Open search/i })).toBeVisible();
      }
    });

    test("dark theme applies, persists across reload, and does not overflow", async ({
      page,
    }) => {
      await signIn(page, DEMO.student.email, DEMO.student.password);
      await expect(page).toHaveURL(/\/student$/);

      const toggle = page.getByRole("button", { name: /Switch to dark mode/i }).first();
      await expect(toggle).toBeVisible();
      await toggle.click();

      await expect
        .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
        .toBe(true);

      // Theme survives a full page reload (and paints before hydration).
      await page.reload();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
        .toBe(true);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

      // Restore the light theme so subsequent specs start from a known state.
      await page.getByRole("button", { name: /Switch to light mode/i }).first().click();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
        .toBe(false);
    });
  });
}

test.describe("mobile drawer behaviour", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("drawer opens, closes on Escape, and locks background scroll", async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    await expect(page).toHaveURL(/\/student$/);

    await page.getByRole("button", { name: MENU_BUTTON }).click();
    const dialog = page.getByRole("dialog", { name: "Navigation" });
    await expect(dialog).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.body.style.overflow))
      .toBe("hidden");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => document.body.style.overflow))
      .not.toBe("hidden");
  });

  test("drawer closes after tapping a navigation link", async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    await page.getByRole("button", { name: MENU_BUTTON }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer).toBeVisible();

    await drawer.getByRole("link", { name: "Performance" }).click();
    await expect(page).toHaveURL(/\/student\/performance$/);
    await expect(drawer).toBeHidden();
  });
});

test.describe("mobile search access", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("search is reachable from the compact top bar", async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    await expect(page).toHaveURL(/\/student$/);

    const openSearch = page.getByRole("button", { name: /Open search/i });
    await expect(openSearch).toBeVisible();
    await openSearch.click();
    await expect(page.getByRole("searchbox", { name: "Search the workspace" })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
  });
});

test.describe("desktop search placement", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("search field is inline on desktop, no mobile search toggle", async ({ page }) => {
    await signIn(page, DEMO.student.email, DEMO.student.password);
    await expect(page).toHaveURL(/\/student$/);

    await expect(page.getByRole("searchbox", { name: "Search the workspace" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Open search/i })).toBeHidden();
  });
});
