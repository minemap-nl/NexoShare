import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp, waitForUploadSurface } from './helpers';

test.describe('Outbound share (live-by-default)', () => {
    test('outbound flow has no live-folder UI', async ({ page }) => {
        await mockAuthenticatedApp(page);
        await page.goto('/');
        await waitForUploadSurface(page);

        await expect(page.getByRole('radio', { name: 'Live folder' })).toHaveCount(0);
        await expect(page.getByText('Live folder')).toHaveCount(0);

        await page.getByRole('radio', { name: 'Quick share' }).click();
        const fileInput = page.locator('input[type="file"]').first();
        await fileInput.setInputFiles({
            name: 'outbound.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('hello outbound share'),
        });

        await page.getByRole('button', { name: 'Share', exact: true }).click();
        await expect(page.getByText('Collaboration & display')).toBeVisible();
        await expect(page.getByText(/Live folder/i)).toHaveCount(0);
    });
});
