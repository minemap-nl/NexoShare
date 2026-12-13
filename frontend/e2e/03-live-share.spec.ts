import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp, waitForUploadSurface } from './helpers';

test.describe('Live share cycle', () => {
    test('living-folder preset enables live capability in settings', async ({ page }) => {
        await mockAuthenticatedApp(page);
        await page.goto('/');
        await waitForUploadSurface(page);

        await page.getByRole('radio', { name: 'Levende map' }).click();
        await expect(page.getByText(/Verloopt nooit|Levende map/i).first()).toBeVisible();

        const fileInput = page.locator('input[type="file"]').first();
        await fileInput.setInputFiles({
            name: 'live.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('hello live share'),
        });

        await page.getByRole('button', { name: 'Share', exact: true }).click();
        await expect(page.getByText('Samenwerken & weergave')).toBeVisible();
        const living = page.locator('label').filter({ hasText: /Levende map \(later bijwerken/i });
        await expect(living).toBeVisible();
        await expect(living.locator('input[type="checkbox"]')).toBeChecked();
    });
});
