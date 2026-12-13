import { test, expect } from '@playwright/test';

// ── Homepage ──────────────────────────────────────────────────────────────────
// The live homepage is the Astro build in frontend/ (header, #main, #newsletter).

test.describe('Homepage', () => {
  test('loads with correct title', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveTitle(/BlogsPro/i);
  });

  test('header and main content render', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('header').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#main')).toBeVisible({ timeout: 15_000 });
  });

  test('page loads without script errors', async ({ page }) => {
    const jsErrors = [];
    page.on('pageerror', err => jsErrors.push(err.message));
    await page.goto('/', { waitUntil: 'load' });
    expect(jsErrors).toHaveLength(0);
  });

  test('newsletter signup renders with email input', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#newsletter')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#subEmail')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#subBtn')).toBeVisible({ timeout: 20_000 });
  });
});

// ── Auth pages ────────────────────────────────────────────────────────────────

test.describe('Auth pages', () => {
  test('login page returns 200', async ({ page }) => {
    const response = await page.goto('/login.html', { waitUntil: 'domcontentloaded' });
    expect(response?.status()).toBeLessThan(400);
    await expect(page).toHaveTitle(/Login|BlogsPro/i);
  });

  test('register page returns 200', async ({ page }) => {
    const response = await page.goto('/register.html', { waitUntil: 'domcontentloaded' });
    expect(response?.status()).toBeLessThan(400);
  });
});

// ── Mobile viewport ───────────────────────────────────────────────────────────

test.describe('Mobile viewport', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('header is visible on a phone-sized screen', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('header').first()).toBeVisible({ timeout: 15_000 });
  });
});
