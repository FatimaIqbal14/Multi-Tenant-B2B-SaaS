import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

const SIZES = { phone: { width: 360, height: 740 }, tablet: { width: 768, height: 1024 }, laptop: { width: 1024, height: 700 }, desktop: { width: 1440, height: 900 } };
const PUBLIC = ['/login', '/register', '/onboarding', '/forgot-password', '/reset-password', '/nothing-here', '/500'];
const PRIVATE = ['/app/calendar', '/app/bookings', '/app/billing', '/app/billing/plans', '/app/settings', '/app/nothing-here'];

/** The page must never scroll sideways, and nothing may stick out past the right edge. */
async function audit(page, path, size) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  const problem = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scroll = document.documentElement.scrollWidth - width;
    const sticking = [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > width + 1 && el.getBoundingClientRect().width > 0)
      .slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`);
    return scroll > 0 || sticking.length ? { scroll, sticking } : null;
  });
  if (process.env.E2E_SCREENSHOTS) {
    await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/${size}${path.replace(/\//g, '_')}.png`, fullPage: true });
  }
  expect.soft(problem, `${path} at ${size}`).toBeNull();
}

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`no page overflows at ${size} width (${viewport.width}px)`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    for (const path of PUBLIC) await audit(page, path, size);
    await signIn(page);
    for (const path of PRIVATE) await audit(page, path, size);
    // the dialogs too
    await page.goto('/app/calendar');
    await page.getByRole('button', { name: /^new( booking)?$/i }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const box = await page.getByRole('dialog').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
  });
}
