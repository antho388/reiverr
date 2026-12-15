import { expect, test } from '@playwright/test';

test('the app boots without a session and shows the login form', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));

	await page.goto('/');

	await expect(page.getByRole('heading', { name: 'Login to Reiverr' })).toBeVisible();
	expect(errors).toEqual([]);
});
