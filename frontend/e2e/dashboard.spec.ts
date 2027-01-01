import { expect, test, type Page } from '@playwright/test';

async function newUser(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('Browser Tester');
  await page.getByLabel('Email').fill('browser-' + Date.now() + '@example.com');
  await page.getByLabel('Password').fill('Password123!');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Currency Exchange' })).toBeVisible();
}

test('demo user can sign in and convert currencies', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email').fill('demo@example.com');
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Invalid email or password');
  await page.getByRole('button', { name: 'Use demo account' }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('data-source')).toContainText('Offline demo data');
  await expect(page.getByRole('img', { name: 'USD / EUR history' })).toBeVisible();

  await page.getByLabel('Amount').fill('100');
  await page.getByLabel('To', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Convert' }).click();
  await expect(page.getByTestId('conversion-result')).toContainText('100.00 USD');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('new user can manage watchlists, switch modules and save AI insights', async ({ page }) => {
  await newUser(page);
  await page.getByRole('button', { name: 'Watch CAD' }).click();
  await expect(page.getByRole('button', { name: 'Watch CAD' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Watchlist only').check();
  await expect(page.getByTestId('asset-CAD')).toBeVisible();
  await page.getByRole('button', { name: '90D' }).click();
  await expect(page.getByRole('button', { name: '90D' })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('link', { name: 'Crypto Markets' }).click();
  await expect(page.getByRole('heading', { name: 'Crypto Markets' })).toBeVisible();
  await page.getByTestId('asset-ETH').getByRole('button', { name: /ETH Ethereum/ }).click();
  await expect(page.getByRole('img', { name: 'Ethereum history' })).toBeVisible();
  await page.getByLabel('Your question').fill('What is happening with Ethereum?');
  await page.getByRole('button', { name: 'Ask analyst' }).click();
  await expect(page.getByTestId('latest-answer')).toContainText('ETH');

  await page.reload();
  await expect(page.getByTestId('latest-answer')).toContainText('What is happening with Ethereum?');
  await page.getByRole('link', { name: 'Currency Exchange' }).click();
  await expect(page.getByRole('button', { name: 'Watch CAD' })).toHaveAttribute('aria-pressed', 'true');
});

test('unauthenticated API requests are rejected', async ({ request }) => {
  const health = await request.get('/api/health');
  expect(health.ok()).toBeTruthy();
  expect((await health.json()).dataMode).toBe('mock');
  expect((await request.get('/api/modules/crypto/overview')).status()).toBe(401);
});
