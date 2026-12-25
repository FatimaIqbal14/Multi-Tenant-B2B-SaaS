import { expect, test } from '@playwright/test';
import { signIn } from './helpers.js';

const title = `E2E ${Date.now()}`;

test('sign in, create a booking, edit its notes in two browsers, then delete it', async ({ page, browser, baseURL }) => {
  await signIn(page);
  await page.getByRole('button', { name: /new booking/i }).first().click();
  const form = page.getByRole('dialog');
  await form.getByLabel(/^title/i).fill(title);
  await form.getByLabel(/client name/i).fill('Browser Test');
  await form.getByRole('button', { name: /create booking/i }).click();
  await expect(page.getByText('Booking created')).toBeVisible();

  await page.goto('/app/bookings');
  await page.getByLabel('Time range').selectOption('all');
  await page.getByRole('searchbox').fill(title);
  await page.getByRole('button', { name: new RegExp(title) }).or(page.getByText(title)).first().click();
  const mine = page.getByRole('dialog');
  await expect(mine.getByText('All changes saved')).toBeVisible();
  const bookingUrl = page.url();

  const secondContext = await browser.newContext({ baseURL });
  const second = await secondContext.newPage();
  await signIn(second, 'frontdesk@brightside.test');
  await second.goto(new URL(bookingUrl).pathname + new URL(bookingUrl).search);
  const theirs = second.getByRole('dialog');
  await expect(theirs.getByText('All changes saved')).toBeVisible();

  await mine.locator('textarea').pressSequentially('Hello from Maya. ');
  await expect(theirs.locator('textarea')).toHaveValue('Hello from Maya. ');
  await theirs.locator('textarea').press('End');
  await theirs.locator('textarea').pressSequentially('Hi from Priya.');
  await expect(mine.locator('textarea')).toHaveValue('Hello from Maya. Hi from Priya.');
  await expect(mine.getByText('All changes saved')).toBeVisible();
  await secondContext.close();

  await mine.getByRole('button', { name: /^delete$/i }).click();
  await mine.getByRole('button', { name: /^delete booking$/i }).click();
  await expect(page.getByText('Booking deleted')).toBeVisible();
});

test('an owner changes a setting and it is saved', async ({ page }) => {
  await signIn(page);
  await page.goto('/app/settings');
  const length = page.getByLabel(/default booking length/i);
  const before = await length.inputValue();
  const next = before === '45' ? '50' : '45';
  for (const value of [next, before]) {              // change it, then put it back
    await length.fill(value);
    await page.getByRole('button', { name: /save changes/i }).click();
    await expect(page.getByRole('button', { name: /save changes/i })).toBeHidden().catch(async () => {
      await expect(page.getByRole('button', { name: /save changes/i })).toBeDisabled();
    });
    await page.reload();
    await expect(length).toHaveValue(value);
  }
});

test('unknown pages show the 404 screen, signed out and signed in', async ({ page }) => {
  await page.goto('/nothing-here');
  await expect(page.getByRole('heading', { name: /can’t find that page/i })).toBeVisible();
  await signIn(page);
  await page.goto('/app/nothing-here');
  await expect(page.getByRole('heading', { name: /can’t find that page/i })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
});

test('when the API is failing, people see the 500 screen and can retry', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"message":"down"}}' }));
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: /something went wrong/i })).toBeVisible();
  await page.unroute('**/api/auth/me');
  await page.getByRole('button', { name: /try again/i }).click();
  await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible();
});
