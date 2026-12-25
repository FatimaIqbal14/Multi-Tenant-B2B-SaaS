import { expect } from '@playwright/test';

export async function signIn(page, email = 'owner@brightside.test', org = 'brightside-dental') {
  await page.goto('/login');
  await page.getByLabel(/organization address/i).fill(org);
  await page.getByLabel(/^email/i).fill(email);
  await page.getByLabel(/^password/i).first().fill('Password123!');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/app\/calendar/);
}
