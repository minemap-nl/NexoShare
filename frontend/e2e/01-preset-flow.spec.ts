import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp, waitForUploadSurface } from './helpers';

test.describe('Preset upload flow', () => {
    test('system presets apply settings and open progressive disclosure', async ({ page }) => {
        await mockAuthenticatedApp(page);
        await page.goto('/');
        await waitForUploadSurface(page);

        await expect(page.getByRole('radio', { name: 'Quick share' })).toBeVisible();
        await expect(page.getByRole('radio', { name: 'Business' })).toBeVisible();
        await expect(page.getByRole('radio', { name: 'File request' })).toBeVisible();
        await expect(page.getByRole('radio', { name: 'Live folder' })).toHaveCount(0);

        await page.getByRole('radio', { name: 'Business' }).click();
        await expect(page.getByText(/Expires in 7/i)).toBeVisible();

        await page.getByRole('radio', { name: 'File request' }).click();
        await expect(page.getByRole('heading', { name: 'File request' })).toBeVisible();
        await page.getByRole('button', { name: 'Set up link' }).click();
        await expect(page.getByText('Collaboration & display')).toBeVisible();
        await expect(page.getByText('Privacy & notifications')).toBeVisible();
        const recipientUpload = page.locator('label').filter({ hasText: /Recipients can upload/i });
        await expect(recipientUpload).toBeVisible();
        await expect(recipientUpload.locator('input[type="checkbox"]')).toBeChecked();
    });
});
