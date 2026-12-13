import { test, expect } from '@playwright/test';
import { createPreviewEgressMonitor } from './previewNoEgress';

/**
 * Production Word path regression against spike fixtures (DEV or spike preview).
 */
async function openSpike(page: import('@playwright/test').Page) {
    await page.route('**/api/users/me', (route) => route.fulfill({ status: 401, body: '{}' }));
    await page.route('**/api/config', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ appName: 'Nexo Share E2E' }),
        })
    );
    await page.goto('/dev/preview-spike');
    await expect(page.getByRole('heading', { name: 'DOCX preview spike' })).toBeVisible({
        timeout: 20_000,
    });
}

test.describe('DOCX Silurus regression fixtures', () => {
    test('layout + images mount without egress; download button from t=0', async ({ page }) => {
        await openSpike(page);
        const monitor = createPreviewEgressMonitor(page);

        await page.getByRole('radio', { name: 'silurus', exact: true }).check();
        await page.getByRole('radio', { name: /main \+ fitWidth/ }).check();
        await page.getByRole('radio', { name: /Layout/ }).check();
        monitor.start();
        await page.getByRole('button', { name: 'Run mount' }).click();
        await expect(page.getByTestId('spike-loading-bar')).toBeVisible({ timeout: 10_000 });
        await expect(page.getByTestId('spike-download-now')).toBeVisible();
        await expect(page.getByTestId('spike-status')).toContainText(/OK in/i, { timeout: 60_000 });
        monitor.stop();
        monitor.assertClean();

        await page.getByRole('radio', { name: /Images/ }).check();
        monitor.start();
        await page.getByRole('button', { name: 'Run mount' }).click();
        await expect(page.getByTestId('spike-status')).toContainText(/OK in|Error/i, {
            timeout: 180_000,
        });
        monitor.stop();
        monitor.assertClean();
    });

    test('docx-preview altChunk probe reports iframe markers; visible mount uses renderAltChunks false', async ({
        page,
    }) => {
        await openSpike(page);
        await page.getByRole('radio', { name: 'docx-preview', exact: true }).check();
        await page.getByRole('radio', { name: /altChunk/ }).check();
        await page.getByRole('button', { name: 'Run mount' }).click();
        await expect(page.getByTestId('spike-status')).toContainText(/iframes=/i, {
            timeout: 30_000,
        });
        // Visible host must not keep unsandboxed altChunk iframes after safe mount
        const unsafeIframes = await page.locator('[data-testid=spike-host] iframe').count();
        expect(unsafeIframes).toBe(0);
    });

    test('CFB encrypted shared path', async ({ page }) => {
        await openSpike(page);
        await page.getByRole('radio', { name: /Encrypted/ }).check();
        await page.getByRole('button', { name: 'Run mount' }).click();
        await expect(page.getByTestId('spike-encrypted')).toBeVisible({ timeout: 15_000 });
    });

    test('tracked changes + .docm mount without egress', async ({ page }) => {
        await openSpike(page);
        const monitor = createPreviewEgressMonitor(page);
        await page.getByRole('radio', { name: 'silurus', exact: true }).check();
        await page.getByRole('radio', { name: /Tracked changes/ }).check();
        monitor.start();
        await page.getByRole('button', { name: 'Run mount' }).click();
        await expect(page.getByTestId('spike-status')).toContainText(/OK in/i, { timeout: 60_000 });
        monitor.stop();
        monitor.assertClean();

        await page.getByRole('radio', { name: /Macro \(\.docm\)/ }).check();
        monitor.start();
        await page.getByRole('button', { name: 'Run mount' }).click();
        await expect(page.getByTestId('spike-status')).toContainText(/OK in/i, { timeout: 60_000 });
        monitor.stop();
        monitor.assertClean();
    });
});
