import { test, expect } from '@playwright/test';
import { mockAuthenticatedApp, waitForUploadSurface } from './helpers';

test.describe('Preset upload flow', () => {
    test('system presets apply settings and open progressive disclosure', async ({ page }) => {
        await mockAuthenticatedApp(page);
        await page.goto('/');
        await waitForUploadSurface(page);

        await expect(page.getByRole('radio', { name: 'Snel delen' })).toBeVisible();
        await expect(page.getByRole('radio', { name: 'Zakelijk' })).toBeVisible();
        await expect(page.getByRole('radio', { name: 'Levende map' })).toBeVisible();
        await expect(page.getByRole('radio', { name: 'Bestanden opvragen' })).toBeVisible();

        await page.getByRole('radio', { name: 'Zakelijk' }).click();
        await expect(page.getByText(/Verloopt over 7/i)).toBeVisible();

        await page.getByRole('radio', { name: 'Bestanden opvragen' }).click();
        await expect(page.getByRole('heading', { name: 'Bestanden opvragen' })).toBeVisible();
        await page.getByRole('button', { name: 'Link klaarzetten' }).click();
        await expect(page.getByText('Samenwerken & weergave')).toBeVisible();
        await expect(page.getByText('Privacy & meldingen')).toBeVisible();
        const recipientUpload = page.locator('label').filter({ hasText: /Ontvangers mogen uploaden/i });
        await expect(recipientUpload).toBeVisible();
        await expect(recipientUpload.locator('input[type="checkbox"]')).toBeChecked();
    });
});

